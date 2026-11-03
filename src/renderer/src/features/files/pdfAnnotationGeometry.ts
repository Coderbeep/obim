import type { PdfTextSelection } from "@shared/pdf-reference";

interface PdfPointViewport {
  convertToPdfPoint(x: number, y: number): number[];
}

interface ViewportPointViewport {
  convertToViewportPoint(x: number, y: number): number[];
}

export interface PdfAnnotationRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** PDF editors serialize the same quadrilateral in different vertex orders. */
export const pdfQuadPointsEqual = (left: readonly number[], right: readonly number[]): boolean => {
  if (left.length !== right.length || left.length % 8 || !left.every(Number.isFinite) || !right.every(Number.isFinite))
    return false;
  for (let quad = 0; quad < left.length; quad += 8) {
    const matched = new Set<number>();
    for (let point = 0; point < 4; point++) {
      const x = left[quad + point * 2];
      const y = left[quad + point * 2 + 1];
      const candidate = [0, 1, 2, 3].find(
        (index) =>
          !matched.has(index) &&
          Math.abs(x - right[quad + index * 2]) <= 0.25 &&
          Math.abs(y - right[quad + index * 2 + 1]) <= 0.25,
      );
      if (candidate === undefined) return false;
      matched.add(candidate);
    }
  }
  return true;
};

const textBoundary = (host: HTMLElement, offset: number) => {
  if (!Number.isSafeInteger(offset) || offset < 0) return null;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node as Text;
    if (offset <= text.length) return { node: text, offset };
    offset -= text.length;
  }
  return null;
};

/** Measure text in screen space, then undo the page's zoom and rotation. */
export const pdfSelectionQuadPoints = (
  pageElement: HTMLElement,
  selection: PdfTextSelection,
  viewport: PdfPointViewport,
): number[] => {
  const textHost = pageElement.querySelector<HTMLElement>(".pdf-page-text");
  if (!textHost || selection.startItem > selection.endItem) return [];
  const spans = Array.from(textHost.querySelectorAll<HTMLElement>("[data-pdf-text-item-index]"));
  const startSpan = spans.find((span) => Number(span.dataset.pdfTextItemIndex) === selection.startItem);
  const endSpan = spans.find((span) => Number(span.dataset.pdfTextItemIndex) === selection.endItem);
  if (!startSpan || !endSpan) return [];
  if (!textBoundary(startSpan, selection.startOffset) || !textBoundary(endSpan, selection.endOffset)) return [];
  const origin = (pageElement.querySelector<HTMLElement>(".pdf-page-canvas") ?? textHost).getBoundingClientRect();
  const quadPoints: number[] = [];
  for (const span of spans) {
    const item = Number(span.dataset.pdfTextItemIndex);
    if (item < selection.startItem || item > selection.endItem) continue;
    const start = textBoundary(span, item === selection.startItem ? selection.startOffset : 0);
    const end = textBoundary(span, item === selection.endItem ? selection.endOffset : (span.textContent?.length ?? 0));
    if (!start || !end) continue;
    const range = document.createRange();
    try {
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      if (range.collapsed || typeof range.getClientRects !== "function") continue;
      for (const rect of Array.from(range.getClientRects())) {
        if (!(rect.width > 0 && rect.height > 0)) continue;
        // PDF text markup uses the top-left, top-right, bottom-left, bottom-right order.
        const points = [
          [rect.left, rect.top],
          [rect.right, rect.top],
          [rect.left, rect.bottom],
          [rect.right, rect.bottom],
        ].flatMap(([x, y]) => viewport.convertToPdfPoint(x - origin.left, y - origin.top));
        if (points.length !== 8 || !points.every(Number.isFinite)) return [];
        quadPoints.push(...points);
      }
    } finally {
      range.detach();
    }
  }
  return quadPoints;
};

/** One viewport rectangle per native PDF quadrilateral, including rotated pages. */
export const pdfQuadPointRects = (
  quadPoints: readonly number[],
  viewport: ViewportPointViewport,
): PdfAnnotationRect[] => {
  if (quadPoints.length % 8 || !quadPoints.every(Number.isFinite)) return [];
  const rects: PdfAnnotationRect[] = [];
  for (let index = 0; index < quadPoints.length; index += 8) {
    const points = Array.from({ length: 4 }, (_, point) =>
      viewport.convertToViewportPoint(quadPoints[index + point * 2], quadPoints[index + point * 2 + 1]),
    );
    if (points.some((point) => point.length !== 2 || !point.every(Number.isFinite))) continue;
    const left = Math.min(...points.map(([x]) => x));
    const top = Math.min(...points.map(([, y]) => y));
    const width = Math.max(...points.map(([x]) => x)) - left;
    const height = Math.max(...points.map(([, y]) => y)) - top;
    if (width > 0 && height > 0) rects.push({ left, top, width, height });
  }
  return rects;
};
