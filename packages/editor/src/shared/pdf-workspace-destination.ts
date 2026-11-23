import { decodePdfWorkspaceUriPath, parsePdfDestination } from "./pdf-reference.js";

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
export const isPdfWorkspaceDestination = (destination: string) => {
  const hash = destination.lastIndexOf("#");
  const path = hash < 0 ? destination : destination.slice(0, hash);
  try {
    return /\.pdf$/i.test(decodeURIComponent(path));
  } catch {
    return /\.pdf$/i.test(path);
  }
};

const pdfReferenceParameters = new Set(["page", "selection", "annotation", "comment", "color", "obim-scope"]);
/** Explicit PDF parameters distinguish PDF references from dotted wiki-note headings. */
export const isPdfReferenceDestination = (destination: string) => {
  const hash = destination.lastIndexOf("#");
  return (
    hash >= 0 &&
    isPdfWorkspaceDestination(destination) &&
    destination
      .slice(hash + 1)
      .split("&")
      .some(
        (parameter) =>
          parameter.includes("=") &&
          pdfReferenceParameters.has(new URLSearchParams(parameter).keys().next().value ?? ""),
      )
  );
};

/** Resolve only the current encoded PDF URI scheme; filesystem inputs stay explicit. */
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
  const decoded = decodePdfWorkspaceUriPath(rawPath);
  if (decoded === null || (hash >= 0 && !parsePdfDestination(destination)))
    return { status: "invalid", reason: "Use a current PDF link with an encoded workspace path." };
  const explicitRelative = rawPath.startsWith("./") || rawPath.startsWith("../");
  if (explicitRelative && !context.sourcePath)
    return { status: "invalid", reason: "A relative PDF link needs its source note." };
  const sourceDirectory = context.sourcePath?.slice(0, Math.max(0, context.sourcePath.lastIndexOf("/"))) ?? "";
  const normalized = normalize(explicitRelative ? `${sourceDirectory}/${decoded}` : decoded);
  if (normalized === null) return { status: "invalid", reason: "The PDF link escapes the workspace." };
  return known.has(normalized) ? { status: "resolved", path: normalized } : { status: "missing" };
};
