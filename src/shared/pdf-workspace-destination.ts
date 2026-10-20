import { PDF_WORKSPACE_SCOPE } from "./pdf-reference";

export type PdfWorkspaceResolution =
  | { status: "resolved"; path: string }
  | { status: "ambiguous"; candidates: string[] }
  | { status: "missing" }
  | { status: "invalid"; reason: string };
export interface PdfWorkspaceContext {
  paths: readonly string[];
  sourcePath?: string;
  workspaceRoot?: string;
  inputKind?: "markdown-destination" | "absolute-fs-path";
}
const pathSets = new WeakMap<readonly string[], Set<string>>();
const pathSet = (paths: readonly string[]) => {
  let result = pathSets.get(paths);
  if (!result) {
    result = new Set(paths);
    pathSets.set(paths, result);
  }
  return result;
};
const normalize = (path: string): string | null => {
  const segments: string[] = [];
  for (const segment of path.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (!segments.length) return null;
      segments.pop();
    } else segments.push(segment);
  }
  return segments.join("/");
};
const decodePath = (path: string) =>
  path
    .split("/")
    .map((segment) => {
      const decoded = decodeURIComponent(segment);
      if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("\0"))
        throw new Error("Invalid encoded path separator.");
      return decoded;
    })
    .join("/");
export const hasPdfWorkspaceScope = (destination: string) => {
  const hash = destination.lastIndexOf("#");
  return hash >= 0 && new URLSearchParams(destination.slice(hash + 1)).has(PDF_WORKSPACE_SCOPE);
};
export const isPdfWorkspaceDestination = (destination: string) => {
  const hash = destination.lastIndexOf("#");
  const path = hash < 0 ? destination : destination.slice(0, hash);
  try {
    return /\.pdf$/i.test(decodePath(path));
  } catch {
    return /\.pdf$/i.test(path);
  }
};

/** Resolves authored PDF destinations without guessing between different file identities. */
export const resolvePdfWorkspaceDestination = (
  destination: string,
  context: PdfWorkspaceContext,
): PdfWorkspaceResolution => {
  const known = pathSet(context.paths);
  const root = context.workspaceRoot?.replace(/\\/g, "/").replace(/\/$/, "");
  if (context.inputKind === "absolute-fs-path") {
    const path = destination.replace(/\\/g, "/");
    if (!root || !path.startsWith(`${root}/`))
      return { status: "invalid", reason: "PDF path is outside the workspace." };
    const relative = path.slice(root.length + 1);
    return known.has(relative) ? { status: "resolved", path: relative } : { status: "missing" };
  }
  const hash = destination.lastIndexOf("#");
  const rawPath = hash < 0 ? destination : destination.slice(0, hash);
  if (!rawPath || (/^[a-z][a-z\d+.-]*:/i.test(rawPath) && !/^[a-z]:[\\/]/i.test(rawPath)) || rawPath.startsWith("//"))
    return { status: "invalid", reason: "Use a workspace PDF path." };
  const scopes = hash < 0 ? [] : new URLSearchParams(destination.slice(hash + 1)).getAll(PDF_WORKSPACE_SCOPE);
  if (scopes.length && (scopes.length !== 1 || scopes[0] !== "workspace" || !rawPath.startsWith("/")))
    return { status: "invalid", reason: "The PDF workspace scope requires a rooted URI." };
  let decoded: string;
  try {
    decoded = decodePath(rawPath);
  } catch {
    if (scopes.length) return { status: "invalid", reason: "The PDF URI contains invalid escaping." };
    decoded = rawPath;
  }
  const sourceDirectory = context.sourcePath?.slice(0, Math.max(0, context.sourcePath.lastIndexOf("/"))) ?? "";
  const explicitRelative = rawPath.startsWith("./") || rawPath.startsWith("../");
  const candidates = new Set<string>();
  let contained = false;
  const add = (path: string) => {
    const normalized = normalize(path);
    if (normalized !== null) {
      contained = true;
      if (known.has(normalized)) candidates.add(normalized);
    }
  };
  for (const path of scopes.length ? [decoded] : new Set([rawPath, decoded])) {
    if (explicitRelative) {
      if (!context.sourcePath) return { status: "invalid", reason: "A relative PDF link needs its source note." };
      add(`${sourceDirectory}/${path}`);
    } else {
      add(path);
      if (!scopes.length && !path.startsWith("/") && !/^[a-z]:[\\/]/i.test(path) && context.sourcePath)
        add(`${sourceDirectory}/${path}`);
      if (!scopes.length && root && path.startsWith(`${root}/`)) add(path.slice(root.length + 1));
    }
  }
  if (!contained) return { status: "invalid", reason: "The PDF link escapes the workspace." };
  const matches = [...candidates].sort();
  return matches.length > 1
    ? { status: "ambiguous", candidates: matches }
    : matches.length
      ? { status: "resolved", path: matches[0] }
      : { status: "missing" };
};
