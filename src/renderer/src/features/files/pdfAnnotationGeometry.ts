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
  polygon?: number[][];
}

/** PDF editors serialize the same quadrilateral in different vertex orders. */
export const pdfQuadPointsEqual = (left: readonly number[], right: readonly number[]): boolean => {
  if (
    !left.length ||
    !right.length ||
    left.length % 8 ||
    right.length % 8 ||
    !left.every(Number.isFinite) ||
    !right.every(Number.isFinite)
  )
    return false;
  if (left.length !== right.length) {
    // Older highlights can split one horizontal run into several native quads.
    const runs = (points: readonly number[]) => {
      const boxes: PdfAnnotationRect[] = [];
      for (let i = 0; i < points.length; i += 8) {
        const xs = new Set([points[i], points[i + 2], points[i + 4], points[i + 6]]);
        const ys = new Set([points[i + 1], points[i + 3], points[i + 5], points[i + 7]]);
        if (xs.size !== 2 || ys.size !== 2) return [];
        const left = Math.min(...xs),
          top = Math.min(...ys);
        boxes.push({ left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top });
      }
      return pdfHighlightLines(boxes);
    };
    const a = runs(left),
      b = runs(right);
    return (
      a.length > 0 &&
      a.length === b.length &&
      a.every((r, i) => (["left", "top", "width", "height"] as const).every((k) => Math.abs(r[k] - b[i][k]) <= 0.25))
    );
  }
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

export const textBoundary = (host: HTMLElement, offset: number) => {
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

/** Chromium can return multiple touching boxes for one visual run (font subsets, kerning or ligatures). */
export function joinPdfTextRects(
  a: PdfAnnotationRect,
  b: PdfAnnotationRect,
  vertical = false,
): PdfAnnotationRect | null {
  const [along, across, length, thickness] = vertical
    ? (["top", "left", "height", "width"] as const)
    : (["left", "top", "width", "height"] as const);
  const em = Math.min(a[thickness], b[thickness]);
  const gap = Math.max(a[along], b[along]) - Math.min(a[along] + a[length], b[along] + b[length]);
  if (
    em <= 0 ||
    gap > em * 0.12 ||
    Math.abs(a[across] - b[across]) > em * 0.14 ||
    Math.abs(a[across] + a[thickness] - b[across] - b[thickness]) > em * 0.14
  )
    return null;
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return {
    left,
    top,
    width: Math.max(a.left + a.width, b.left + b.width) - left,
    height: Math.max(a.top + a.height, b.top + b.height) - top,
  };
}

/** One highlight can have separate quads around inline symbols, even on a continuous line. */
export function pdfHighlightLines(rects: readonly PdfAnnotationRect[]): PdfAnnotationRect[] {
  const lines: PdfAnnotationRect[] = [];
  for (const rect of rects) {
    const previous = lines.at(-1);
    const joined = previous && !previous.polygon && !rect.polygon && joinPdfTextRects(previous, rect);
    if (joined) lines[lines.length - 1] = joined;
    else lines.push(rect);
  }
  return lines;
}

// A rotated DOMRect encloses unselected space. The two caret edges locate the ink along its actual baseline.
function rotatedRangeCorners(range: Range, angle: number) {
  const edge = (start: boolean) => {
    const caret = range.cloneRange();
    caret.collapse(start);
    const box = Array.from(caret.getClientRects())[0];
    return (
      box && { x: box.left + box.width / 2, y: box.top + box.height / 2, height: Math.hypot(box.width, box.height) }
    );
  };
  const a = edge(true),
    b = edge(false);
  if (!a || !b || !a.height || !b.height) return undefined;
  const radians = (angle * Math.PI) / 180,
    nx = -Math.sin(radians) / 2,
    ny = Math.cos(radians) / 2;
  return [
    [a.x - nx * a.height, a.y - ny * a.height],
    [b.x - nx * b.height, b.y - ny * b.height],
    [a.x + nx * a.height, a.y + ny * a.height],
    [b.x + nx * b.height, b.y + ny * b.height],
  ];
}

/** Measure text in screen space, then undo the page's zoom and rotation. */
export const pdfSelectionQuadPoints = (
  pageElement: HTMLElement,
  selection: PdfTextSelection,
  viewport: PdfPointViewport,
  pageTextDivs?: readonly HTMLElement[],
): number[] => {
  const textHost = pageElement.querySelector<HTMLElement>(".pdf-page-text");
  if (!textHost || selection.startItem > selection.endItem) return [];
  const spans = pageTextDivs
    ? pageTextDivs.slice(selection.startItem, selection.endItem + 1)
    : Array.from(textHost.querySelectorAll<HTMLElement>("[data-pdf-text-item-index]"));
  const startSpan = spans.find((span) => Number(span.dataset.pdfTextItemIndex) === selection.startItem);
  const endSpan = spans.find((span) => Number(span.dataset.pdfTextItemIndex) === selection.endItem);
  if (!startSpan || !endSpan) return [];
  if (!textBoundary(startSpan, selection.startOffset) || !textBoundary(endSpan, selection.endOffset)) return [];
  const origin = (pageElement.querySelector<HTMLElement>(".pdf-page-canvas") ?? textHost).getBoundingClientRect();
  const boxes: { rect: PdfAnnotationRect; direction: string; vertical: boolean; corners?: number[][] }[] = [];
  const rotation = Number(textHost.dataset.mainRotation || 0);
  for (const span of spans) {
    const item = Number(span.dataset.pdfTextItemIndex);
    if (item < selection.startItem || item > selection.endItem) continue;
    const start = textBoundary(span, item === selection.startItem ? selection.startOffset : 0);
    const end = textBoundary(span, item === selection.endItem ? selection.endOffset : (span.textContent?.length ?? 0));
    if (!start || !end) {
      if (span.textContent?.trim()) return [];
      continue;
    }
    const range = document.createRange();
    try {
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      if (range.collapsed) continue;
      if (typeof range.getClientRects !== "function") return [];
      const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
      if (!rects.length && range.toString().trim()) return [];
      for (const rect of rects) {
        const direction = span.dir;
        const angle = rotation + (parseFloat(span.style.getPropertyValue("--rotate")) || 0);
        const vertical = Math.abs(angle % 180) === 90;
        const corners = angle % 90 === 0 ? undefined : rotatedRangeCorners(range, angle);
        if (angle % 90 && !corners) return [];
        const previous = boxes.at(-1);
        const joined =
          previous &&
          previous.direction === direction &&
          previous.vertical === vertical &&
          !previous.corners &&
          angle % 90 === 0
            ? joinPdfTextRects(previous.rect, rect, vertical)
            : null;
        if (joined) previous!.rect = joined;
        else boxes.push({ rect, direction, vertical, corners });
      }
    } finally {
      range.detach();
    }
  }
  const quadPoints: number[] = [];
  for (const { rect, corners } of boxes) {
    // PDF text markup uses the top-left, top-right, bottom-left, bottom-right order.
    const points = (
      corners ?? [
        [rect.left, rect.top],
        [rect.left + rect.width, rect.top],
        [rect.left, rect.top + rect.height],
        [rect.left + rect.width, rect.top + rect.height],
      ]
    ).flatMap(([x, y]) => viewport.convertToPdfPoint(x - origin.left, y - origin.top));
    if (points.length !== 8 || !points.every(Number.isFinite)) return [];
    quadPoints.push(...points);
  }
  return quadPoints;
};

function orderCorners(points: number[][]) {
  const cx = points.reduce((n, p) => n + p[0], 0) / 4,
    cy = points.reduce((n, p) => n + p[1], 0) / 4;
  return points.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
}
const insideQuad = (polygon: number[][], x: number, y: number) =>
  polygon.every(([ax, ay], i) => {
    const [bx, by] = polygon[(i + 1) % 4];
    return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= -1e-8;
  });

// Count the whole mark, including lines away from the click. Quad vertex order varies by PDF producer.
export function pdfHighlightAreaAt(quads: readonly number[], x: number, y: number) {
  let hit = false;
  let area = 0;
  for (let i = 0; i + 7 < quads.length; i += 8) {
    const corners = orderCorners(Array.from({ length: 4 }, (_, j) => [quads[i + j * 2], quads[i + j * 2 + 1]]));
    const [[ax, ay], [bx, by], [cx, cy], [dx, dy]] = corners;
    const size = Math.abs((cx - ax) * (dy - by) - (cy - ay) * (dx - bx)) / 2;
    if (!size) continue;
    area += size;
    if (insideQuad(corners, x, y)) hit = true;
  }
  return hit ? area : null;
}

const hitPolygons = new WeakMap<HTMLElement, number[][]>();
export function applyPdfHitPolygon(element: HTMLElement | null, polygon?: number[][]) {
  if (!element) return;
  if (polygon) {
    element.style.clipPath = "polygon(" + polygon.map(([x, y]) => `${x * 100}% ${y * 100}%`).join(",") + ")";
    hitPolygons.set(element, polygon);
  } else if (hitPolygons.delete(element)) element.style.clipPath = "";
}
export function pdfHighlightContains(element: HTMLElement, x: number, y: number) {
  const r = element.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0 || x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
  const polygon = hitPolygons.get(element);
  return !polygon || insideQuad(polygon, (x - r.left) / r.width, (y - r.top) / r.height);
}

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
    const right = Math.max(...points.map(([x]) => x));
    const bottom = Math.max(...points.map(([, y]) => y));
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0) continue;
    const rect: PdfAnnotationRect = { left, top, width, height };
    if (points.some(([x, y]) => (x !== left && x !== right) || (y !== top && y !== bottom)))
      rect.polygon = orderCorners(points).map(([x, y]) => [(x - left) / width, (y - top) / height]);
    rects.push(rect);
  }
  return rects;
};

/** Recover source text under a native highlight. PDF /Contents may be somebody's comment. */
function pdfAnnotationTextRanges(page: HTMLElement, quads: readonly number[], viewport: ViewportPointViewport) {
  const origin = page.querySelector(".pdf-page-canvas")?.getBoundingClientRect();
  if (!origin) return [];
  const polygons: number[][][] = [];
  for (let i = 0; i + 7 < quads.length; i += 8) {
    const points = Array.from({ length: 4 }, (_, j) =>
      viewport.convertToViewportPoint(quads[i + j * 2], quads[i + j * 2 + 1]),
    );
    polygons.push(orderCorners(points));
  }
  const bounds = pdfQuadPointRects(quads, viewport);
  const selected: { itemIndex: number; start: number; end: number }[] = [];
  for (const span of page.querySelectorAll<HTMLElement>(".pdf-page-text [data-pdf-text-item-index]")) {
    const rect = span.getBoundingClientRect();
    if (
      !bounds.some(
        (b) =>
          rect.right > origin.left + b.left &&
          rect.left < origin.left + b.left + b.width &&
          rect.bottom > origin.top + b.top &&
          rect.top < origin.top + b.top + b.height,
      )
    )
      continue;
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let node: Node | null;
    const itemIndex = Number(span.dataset.pdfTextItemIndex);
    while ((node = walker.nextNode())) {
      const range = document.createRange();
      let index = 0;
      for (const character of (node as Text).data) {
        range.setStart(node, index);
        range.setEnd(node, index + character.length);
        const r = range.getClientRects()[0];
        if (!r) continue;
        const x = r.left + r.width / 2 - origin.left,
          y = r.top + r.height / 2 - origin.top;
        if (r.width && r.height && polygons.some((poly) => insideQuad(poly, x, y))) {
          const previous = selected.at(-1);
          if (previous?.itemIndex === itemIndex && previous.end === offset + index) previous.end += character.length;
          else selected.push({ itemIndex, start: offset + index, end: offset + index + character.length });
        }
        index += character.length;
      }
      offset += index;
    }
  }
  return selected;
}

// A first-to-last range can silently include a column or a formula between disjoint quads.
export function pdfAnnotationSelection(
  page: HTMLElement,
  quads: readonly number[],
  viewport: PdfPointViewport & ViewportPointViewport,
  purpose: "link" | "resize" = "link",
): PdfTextSelection | undefined {
  const ranges = pdfAnnotationTextRanges(page, quads, viewport);
  const first = ranges[0],
    last = ranges.at(-1);
  if (!first || !last) return;
  const selection = {
    startItem: first.itemIndex,
    startOffset: first.start,
    endItem: last.itemIndex,
    endOffset: last.end,
  };
  const measured = pdfSelectionQuadPoints(page, selection, viewport);
  if (pdfQuadPointsEqual(quads, measured)) return selection;
  if (purpose === "link") return;

  // Other readers split and pad glyphs differently. Compare the same uninterrupted runs.
  const source = pdfHighlightLines(pdfQuadPointRects(quads, viewport));
  const runs = pdfHighlightLines(pdfQuadPointRects(measured, viewport));
  if (!runs.length || runs.length !== source.length) return;
  const aligned = runs.every((run, i) => {
    const rect = source[i];
    const tolerance = Math.min(run.width, run.height) * 0.35;
    return (
      Math.abs(run.left - rect.left) <= tolerance &&
      Math.abs(run.top - rect.top) <= tolerance &&
      Math.abs(run.left + run.width - rect.left - rect.width) <= tolerance &&
      Math.abs(run.top + run.height - rect.top - rect.height) <= tolerance
    );
  });
  return aligned ? selection : undefined;
}
