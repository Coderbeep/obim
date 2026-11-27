import {
  applyPdfHitPolygon,
  pdfSelectionQuadPoints,
  pdfQuadPointRects,
  type PdfAnnotationRect,
} from "./pdfAnnotationGeometry";
import type { PdfReferenceColor } from "@renderer/shared/pdfReference";
import { checkPdfGeometrySignal, runPdfGeometrySteps, type PdfGeometryTaskOptions } from "./pdfGeometry";
import {
  pdfTextItemMatchGeometry,
  type PdfItemMatchRange,
  type PdfTextItem,
  type PdfTextItemAdvanceMap,
} from "./pdfSearch";

export interface PdfPageHighlight extends PdfItemMatchRange {
  active: boolean;
  resultKey: string;
  reference?: boolean;
  color?: PdfReferenceColor;
  referenceIndex?: number;
}

interface HighlightRect extends PdfAnnotationRect {
  highlight: PdfPageHighlight;
}

const boundary = (nodes: readonly Text[], requested: number) => {
  let offset = Math.max(0, requested);
  for (const node of nodes) {
    if (offset <= node.data.length) return { node, offset };
    offset -= node.data.length;
  }
  const node = nodes.at(-1);
  return node ? { node, offset: node.data.length } : null;
};

/** Measure first, then insert a hidden staging layer in bounded task slices. */
export const renderPdfHighlightRects = async (
  textDivs: readonly HTMLElement[],
  textItems: readonly PdfTextItem[],
  maps: readonly (PdfTextItemAdvanceMap | null)[],
  highlights: readonly PdfPageHighlight[],
  host: HTMLElement,
  options: PdfGeometryTaskOptions = {},
) => {
  const measure = function* (): Generator<void, HighlightRect[]> {
    const result: HighlightRect[] = [];
    const nodesByItem = new Map<number, Text[]>();
    const append = (
      highlight: PdfPageHighlight,
      bounds: Pick<DOMRect, "left" | "top" | "width" | "height">,
      origin: Pick<DOMRect, "left" | "top">,
    ) => {
      if (bounds.width > 0 && bounds.height > 0)
        result.push({
          highlight,
          left: bounds.left - origin.left,
          top: bounds.top - origin.top,
          width: bounds.width,
          height: bounds.height,
        });
    };
    const passages = new Map<string, PdfPageHighlight[]>();
    for (const highlight of highlights)
      if (highlight.reference) {
        const group = passages.get(highlight.resultKey);
        if (group) group.push(highlight);
        else passages.set(highlight.resultKey, [highlight]);
      }
    const page = host.closest<HTMLElement>(".pdf-page");
    for (const highlight of highlights) {
      yield;
      const textDiv = textDivs[highlight.itemIndex];
      if (!textDiv) continue;
      if (page && highlight.reference) {
        const parts = passages.get(highlight.resultKey);
        if (parts?.[0] !== highlight) continue;
        const end = parts.at(-1)!;
        const points = pdfSelectionQuadPoints(
          page,
          { startItem: highlight.itemIndex, startOffset: highlight.start, endItem: end.itemIndex, endOffset: end.end },
          { convertToPdfPoint: (x, y) => [x, y] },
          textDivs,
        );
        for (const rect of pdfQuadPointRects(points, { convertToViewportPoint: (x, y) => [x, y] }))
          result.push({ highlight, ...rect });
        continue;
      }
      const item = textItems[highlight.itemIndex];
      const transform = item?.transform;
      const pageRotation = Number(textDiv.closest<HTMLElement>(".textLayer")?.dataset.mainRotation ?? 0);
      const horizontal =
        pageRotation % 360 === 0 &&
        (item?.dir === undefined || item.dir === "ltr") &&
        (!transform ||
          ((transform[0] ?? 0) > 0 && Math.abs(transform[1] ?? 0) < 0.001 && Math.abs(transform[2] ?? 0) < 0.001));
      const map = maps[highlight.itemIndex];
      if (map && horizontal) {
        const geometry = pdfTextItemMatchGeometry(map, highlight.start, highlight.end);
        const bounds = textDiv.getBoundingClientRect();
        const origin = host.getBoundingClientRect();
        if (geometry && bounds.width > 0) {
          append(
            highlight,
            {
              left: bounds.left + bounds.width * geometry.startFraction,
              top: bounds.top,
              width: bounds.width * (geometry.endFraction - geometry.startFraction),
              height: bounds.height,
            },
            origin,
          );
          continue;
        }
      }
      let nodes = nodesByItem.get(highlight.itemIndex);
      if (!nodes) {
        nodes = [];
        const walker = document.createTreeWalker(textDiv, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = walker.nextNode())) {
          nodes.push(node as Text);
          yield;
        }
        nodesByItem.set(highlight.itemIndex, nodes);
      }
      const start = boundary(nodes, highlight.start);
      const end = boundary(nodes, highlight.end);
      if (!start || !end) continue;
      const range = document.createRange();
      try {
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        if (typeof range.getClientRects !== "function") continue;
        const bounds = Array.from(range.getClientRects());
        // Viewport motion can happen between task slices. Each rectangle set
        // and its origin must describe the same layout snapshot.
        const origin = host.getBoundingClientRect();
        for (const rect of bounds) {
          append(highlight, rect, origin);
          yield;
        }
      } finally {
        range.detach();
      }
    }
    return result;
  };
  const rects = await runPdfGeometrySteps(measure(), options);
  checkPdfGeometrySignal(options.signal);
  const staging = document.createElement("div");
  staging.className = "pdf-highlight-layer";
  staging.dataset.pdfHighlightStaging = "";
  staging.style.visibility = "hidden";
  staging.inert = true;
  host.append(staging);
  const insert = function* (): Generator<void, void> {
    const actionTargets = new Set<number>();
    for (const { highlight, left, top, width, height, polygon } of rects) {
      yield;
      const action = highlight.referenceIndex !== undefined && !actionTargets.has(highlight.referenceIndex);
      const element = document.createElement(action ? "button" : "div");
      element.className = highlight.reference
        ? "pdf-search-highlight pdf-reference-highlight"
        : highlight.active
          ? "pdf-search-highlight pdf-search-highlight-active"
          : "pdf-search-highlight";
      element.dataset.searchResultKey = highlight.resultKey;
      if (highlight.color) element.dataset.referenceColor = highlight.color;
      if (highlight.referenceIndex !== undefined) element.dataset.referenceIndex = String(highlight.referenceIndex);
      if (action && highlight.referenceIndex !== undefined) {
        actionTargets.add(highlight.referenceIndex);
        element.setAttribute("type", "button");
        element.setAttribute("aria-label", `Open PDF highlight actions, annotation ${highlight.referenceIndex + 1}`);
        element.setAttribute("title", "PDF highlight actions");
      } else element.setAttribute("aria-hidden", "true");
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
      if (polygon) applyPdfHitPolygon(element, polygon);
      staging.append(element);
    }
  };
  try {
    await runPdfGeometrySteps(insert(), options);
    checkPdfGeometrySignal(options.signal);
    for (const child of Array.from(host.children)) if (child !== staging) child.remove();
    staging.style.visibility = "";
    staging.inert = false;
    delete staging.dataset.pdfHighlightStaging;
  } catch (error) {
    staging.remove();
    throw error;
  }
};
