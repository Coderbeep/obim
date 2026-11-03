export interface PdfTextSelection {
  startItem: number;
  startOffset: number;
  endItem: number;
  endOffset: number;
}
export type PdfReferenceColor = "yellow" | "green" | "blue" | "purple" | "red";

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

/** Markdown PDF paths are encoded vault-root URIs or explicit note-relative URIs. */
export const decodePdfWorkspaceUriPath = (path: string): string | null => {
  if (!path || path.startsWith("/") || /^[a-z][a-z\d+.-]*:/i.test(path) || /[\\\s#?]/.test(path)) return null;
  try {
    return path
      .split("/")
      .map((segment) => {
        const decoded = decodeURIComponent(segment);
        if (
          Array.from(decoded).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) ||
          /[/\\]/.test(decoded)
        )
          throw new Error("Invalid PDF path segment.");
        return decoded;
      })
      .join("/");
  } catch {
    return null;
  }
};

export const parsePdfDestination = (value: string) => {
  const hash = value.lastIndexOf("#");
  if (hash < 0) return null;
  const path = value.slice(0, hash);
  const params = new URLSearchParams(value.slice(hash + 1));
  const pageValue = params.get("page");
  const page = pageValue && /^\d+$/.test(pageValue) ? Number(pageValue) : NaN;
  const decodedPath = decodePdfWorkspaceUriPath(path);
  if (!decodedPath || !/\.pdf$/i.test(decodedPath) || !Number.isSafeInteger(page) || page < 1) return null;
  if (
    Array.from(params.keys()).some(
      (key) => !["page", "selection", "annotation"].includes(key) || params.getAll(key).length !== 1,
    ) ||
    (params.has("selection") && params.has("annotation"))
  )
    return null;
  const selectionValue = params.get("selection");
  const selection = parsePdfTextSelection(selectionValue);
  const annotationIds = params.getAll("annotation");
  const annotationId = annotationIds[0];
  const validAnnotationId =
    annotationIds.length === 1 && annotationId.length <= 64 && /^\d+R(?:\d+)?$/.test(annotationId);
  return {
    path,
    page,
    ...(selection ? { selection } : {}),
    ...(validAnnotationId ? { annotationId } : {}),
    ...(selectionValue !== null && !selection ? { invalidSelection: true } : {}),
    ...(annotationIds.length && !validAnnotationId ? { invalidAnnotation: true } : {}),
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

/** Wiki paths are literal filenames, including any percent sequences. */
export const pdfWikiDestination = (value: string): string | null => {
  const hash = value.indexOf("#");
  if (hash < 0) return null;
  const path = value.slice(0, hash);
  if (
    !/\.pdf$/i.test(path) ||
    path.startsWith("/") ||
    path.trim() !== path ||
    /[#|^:[\]\\]/.test(path) ||
    path.includes("%%") ||
    Array.from(path).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  )
    return null;
  const destination = `${encodeWorkspaceUriPath(path)}${value.slice(hash)}`;
  return parsePdfDestination(destination) ? destination : null;
};

/** Obsidian vault-root destination used by explicit single-link repairs. */
export const pdfWorkspaceDestination = (path: string, previousDestination: string) => {
  const hash = previousDestination.lastIndexOf("#");
  const fragment = hash < 0 ? "" : previousDestination.slice(hash + 1);
  return `${encodeWorkspaceUriPath(path.replace(/^\/+/, ""))}${fragment ? `#${fragment}` : ""}`;
};
