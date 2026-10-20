export interface PdfTextSelection {
  startItem: number;
  startOffset: number;
  endItem: number;
  endOffset: number;
}
export type PdfReferenceColor = "yellow" | "green" | "blue" | "purple" | "red";
export const parsePdfReferenceColor = (value: string | null): PdfReferenceColor =>
  value === "green" || value === "blue" || value === "purple" || value === "red" ? value : "yellow";

const MAX_SELECTION_NUMBER = 1_000_000;

export const parsePdfTextSelection = (value: string | null): PdfTextSelection | null => {
  if (!value || !/^\d+,\d+,\d+,\d+$/.test(value)) return null;
  const [startItem, startOffset, endItem, endOffset] = value.split(",").map(Number);
  if (
    [startItem, startOffset, endItem, endOffset].some(
      (part) => !Number.isSafeInteger(part) || part > MAX_SELECTION_NUMBER,
    ) ||
    startItem > endItem ||
    (startItem === endItem && startOffset >= endOffset)
  )
    return null;
  return { startItem, startOffset, endItem, endOffset };
};

export const serializePdfTextSelection = (range: PdfTextSelection) =>
  `${range.startItem},${range.startOffset},${range.endItem},${range.endOffset}`;

export const PDF_WORKSPACE_SCOPE = "obim-scope";

export const parsePdfDestination = (value: string) => {
  const hash = value.lastIndexOf("#");
  if (hash < 0) return null;
  const path = value.slice(0, hash);
  const params = new URLSearchParams(value.slice(hash + 1));
  const pageValue = params.get("page");
  const page = pageValue && /^\d+$/.test(pageValue) ? Number(pageValue) : NaN;
  if (!path || !Number.isSafeInteger(page) || page < 1) return null;
  const scopes = params.getAll(PDF_WORKSPACE_SCOPE);
  if (
    scopes.length &&
    (scopes.length !== 1 || scopes[0] !== "workspace" || !path.startsWith("/") || path.startsWith("//"))
  )
    return null;
  const selectionValue = params.get("selection");
  const selection = parsePdfTextSelection(selectionValue);
  return {
    path,
    page,
    ...(selection ? { selection } : {}),
    color: parsePdfReferenceColor(params.get("color")),
    ...(scopes.length ? { workspaceScoped: true } : {}),
    ...(selectionValue !== null && !selection ? { invalidSelection: true } : {}),
  };
};

export const encodeWorkspaceUriPath = (path: string) =>
  path
    .split("/")
    .map((segment) =>
      encodeURIComponent(segment).replace(
        /[!'()*]/g,
        (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    )
    .join("/");

/** Explicit canonical destination used by copies and user-requested single-link repairs. */
export const scopedPdfWorkspaceDestination = (path: string, previousDestination: string) => {
  const hash = previousDestination.lastIndexOf("#");
  const fragment = hash < 0 ? "" : previousDestination.slice(hash + 1);
  const params = new URLSearchParams(fragment);
  return `/${encodeWorkspaceUriPath(path)}#${fragment}${params.has(PDF_WORKSPACE_SCOPE) ? "" : `${fragment ? "&" : ""}${PDF_WORKSPACE_SCOPE}=workspace`}`;
};
