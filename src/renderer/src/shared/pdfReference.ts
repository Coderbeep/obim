import {
  serializePdfTextSelection,
  parsePdfTextSelection,
  encodeWorkspaceUriPath,
  pdfWikiDestination,
  type PdfTextSelection,
} from "@shared/pdf-reference";
export {
  serializePdfTextSelection,
  parsePdfTextSelection,
  type PdfTextSelection,
  type PdfReferenceColor,
} from "@shared/pdf-reference";

export const pdfTextSelectionRanges = (range: PdfTextSelection, items: readonly { str: string }[]) => {
  if (
    range.endItem >= items.length ||
    range.startOffset > items[range.startItem].str.length ||
    range.endOffset > items[range.endItem].str.length
  )
    return null;
  const ranges: Array<{ itemIndex: number; start: number; end: number }> = [];
  for (let itemIndex = range.startItem; itemIndex <= range.endItem; itemIndex += 1) {
    const start = itemIndex === range.startItem ? range.startOffset : 0;
    const end = itemIndex === range.endItem ? range.endOffset : items[itemIndex].str.length;
    if (start < end) ranges.push({ itemIndex, start, end });
  }
  return ranges.length ? ranges : null;
};

export const resolvePdfTextSelectionRanges = (range: PdfTextSelection, items: readonly { str: string }[]) => {
  const ranges = pdfTextSelectionRanges(range, items);
  return ranges ? { ranges } : null;
};

const boundaryInTextLayer = (node: Node, offset: number, textDivs: readonly HTMLElement[]) => {
  const textDiv = textDivs.find((div) => div === node || div.contains(node));
  if (!textDiv) return null;
  const itemIndex = Number(textDiv.dataset.pdfTextItemIndex);
  if (!Number.isSafeInteger(itemIndex) || itemIndex < 0) return null;
  const before = document.createRange();
  before.selectNodeContents(textDiv);
  try {
    before.setEnd(node, offset);
  } catch {
    return null;
  }
  return { itemIndex, offset: before.toString().length };
};

/** Maps a real DOM selection to PDF.js text item coordinates on one page. */
export const pdfSelectionFromDom = (selection: Selection | null, page: HTMLElement): PdfTextSelection | null => {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const textHost = page.querySelector<HTMLElement>(".pdf-page-text");
  if (!textHost) return null;
  const range = selection.getRangeAt(0);
  if (!textHost.contains(range.startContainer) || !textHost.contains(range.endContainer)) return null;
  const textDivs = Array.from(textHost.querySelectorAll<HTMLElement>("[data-pdf-text-item-index]"));
  const start = boundaryInTextLayer(range.startContainer, range.startOffset, textDivs);
  const end = boundaryInTextLayer(range.endContainer, range.endOffset, textDivs);
  if (!start || !end) return null;
  return parsePdfTextSelection(`${start.itemIndex},${start.offset},${end.itemIndex},${end.offset}`);
};

export const pdfReferenceMarkdown = (
  relativePath: string,
  page: number,
  range?: PdfTextSelection,
  annotationId?: string,
) => {
  const literalPath = relativePath.replace(/^\/+/, "");
  const path = encodeWorkspaceUriPath(literalPath);
  const label = `${
    literalPath
      .split("/")
      .at(-1)
      ?.replace(/\.pdf$/i, "") ?? "PDF"
  }, p. ${page}`;
  const target = annotationId
    ? `&annotation=${encodeURIComponent(annotationId)}`
    : range
      ? `&selection=${serializePdfTextSelection(range)}`
      : "";
  const fragment = `#page=${page}${target}`;
  if (pdfWikiDestination(`${literalPath}${fragment}`)) return `[[${literalPath}${fragment}|${label}]]`;
  return `[${label.replace(/[\\`*_{}[\]()#+\-.!<>|&$~]/g, "\\$&")}](${path}${fragment})`;
};
