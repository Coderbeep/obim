import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyPdfHitPolygon,
  pdfAnnotationSelection,
  pdfHighlightContains,
  pdfHighlightAreaAt,
  pdfHighlightLines,
  pdfQuadPointRects,
  pdfQuadPointsEqual,
  pdfSelectionQuadPoints,
} from "../src/renderer/src/features/files/pdfAnnotationGeometry";

import {
  adjacentPosition,
  handlePosition,
  positionAtPoint,
  resizeTextRuns,
} from "../src/renderer/src/features/files/pdfHighlightResize";

const originalClientRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");

afterEach(() => {
  if (originalClientRects) Object.defineProperty(Range.prototype, "getClientRects", originalClientRects);
  else Reflect.deleteProperty(Range.prototype, "getClientRects");
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const fixture = () => {
  const element = document.createElement("article");
  element.innerHTML =
    '<div class="pdf-page-canvas"></div><div class="pdf-page-text"><span data-pdf-text-item-index="0">First <em>line</em></span><span data-pdf-text-item-index="2">Second line</span></div><span data-pdf-text-item-index="1">Overlay</span>';
  element.querySelector<HTMLElement>(".pdf-page-canvas")!.getBoundingClientRect = () =>
    new DOMRect(100, 200, 1200, 1600);
  document.body.append(element);
  return element;
};

describe("native PDF annotation geometry", () => {
  it("ranks a hit by all its quads, respecting rotation and vertex order", () => {
    const slanted = [10, 0, 30, 20, 0, 10, 20, 30];
    expect(pdfHighlightAreaAt(slanted, 15, 15)).toBe(400);
    expect(pdfHighlightAreaAt(slanted, 1, 1)).toBeNull();
    const multiline = [...slanted, 5, 50, 25, 50, 25, 55, 5, 55];
    expect(pdfHighlightAreaAt(multiline, 15, 15)).toBe(500);
    expect(pdfHighlightAreaAt(multiline, 15, 51)).toBe(500);
    expect(pdfHighlightAreaAt(multiline, 15, 40)).toBeNull();
  });

  it("paints and hits a slanted quad only inside its four corners", () => {
    const [rect] = pdfQuadPointRects([10, 0, 30, 20, 0, 10, 20, 30], { convertToViewportPoint: (x, y) => [x, y] });
    const el = document.createElement("button");
    el.getBoundingClientRect = () => new DOMRect(0, 0, 30, 30);
    applyPdfHitPolygon(el, rect.polygon);
    expect(el.style.clipPath).toContain("polygon");
    expect(pdfHighlightContains(el, 15, 15)).toBe(true);
    expect(pdfHighlightContains(el, 29, 1)).toBe(false);
  });
  it("recognizes an older split-word highlight but keeps separate columns distinct", () => {
    const word = [0, 10, 26, 10, 0, 0, 26, 0];
    const split = [0, 10, 10, 10, 0, 0, 10, 0, 10.1, 10, 26, 10, 10.1, 0, 26, 0];
    expect(pdfQuadPointsEqual(word, split)).toBe(true);
    expect(pdfQuadPointsEqual(word, [...split.slice(0, 8), 18, 10, 26, 10, 18, 0, 26, 0])).toBe(false);
  });

  it("outlines a split percentage range once per line without bridging columns or angled text", () => {
    const box = (x: number, y: number, right: number, bottom: number) => [x, y, right, y, x, bottom, right, bottom];
    const points = [
      ...box(0, 0, 30, 20), // 0%
      ...box(30.5, 0.5, 40, 19), // en dash in another font
      ...box(39.5, 0, 80, 20), // 40%
      ...box(0, 22, 30, 42),
      ...box(60, 22, 80, 42),
      80,
      22,
      90,
      23,
      80,
      42,
      90,
      43,
    ];
    for (const scale of [0.85, 1.55, 3]) {
      const rects = pdfQuadPointRects(points, { convertToViewportPoint: (x, y) => [x * scale, y * scale] });
      expect(pdfHighlightLines(rects)).toEqual([
        { left: 0, top: 0, width: 80 * scale, height: 20 * scale },
        ...rects.slice(3),
      ]);
      expect(rects[0].width).toBe(30 * scale);
      expect(rects.at(-1)?.polygon).toBeDefined();
    }
  });

  it("matches quadrilateral vertices independently of perimeter or Z order within a quarter point", () => {
    const zOrder = [20, 70, 100, 70, 20, 50, 100, 50];
    const perimeter = [20, 70, 100, 70, 100, 50, 20, 50];
    expect(pdfQuadPointsEqual(zOrder, perimeter)).toBe(true);
    expect(
      pdfQuadPointsEqual(
        zOrder,
        perimeter.map((value) => value + 0.25),
      ),
    ).toBe(true);
    expect(
      pdfQuadPointsEqual(
        zOrder,
        perimeter.map((value) => value + 0.251),
      ),
    ).toBe(false);
  });

  it("keeps separate quadrilaterals ordered and never reuses a matching vertex", () => {
    const first = [20, 70, 100, 70, 20, 50, 100, 50];
    const second = first.map((value, index) => value + (index % 2 ? 100 : 0));
    expect(pdfQuadPointsEqual([...first, ...second], [...first, ...second])).toBe(true);
    expect(pdfQuadPointsEqual([...first, ...second], [...second, ...first])).toBe(false);
    expect(pdfQuadPointsEqual(first, [20, 70, 100, 70, 20, 50, 20, 50])).toBe(false);
    expect(pdfQuadPointsEqual([...first, ...second], first)).toBe(false);
  });

  it("rejects malformed coordinates during quadrilateral comparison", () => {
    expect(pdfQuadPointsEqual([0, 0], [0, 0])).toBe(false);
    expect(pdfQuadPointsEqual([0, 0, 1, 0, 0, NaN, 1, 1], [0, 0, 1, 0, 0, NaN, 1, 1])).toBe(false);
  });

  it("measures selected substrings across text items and nested spans at the current zoom", () => {
    const page = fixture();
    const measured: string[] = [];
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        measured.push(this.toString());
        return measured.length === 1 ? [new DOMRect(120, 240, 40, 20)] : [new DOMRect(130, 280, 20, 20)];
      },
    });
    const viewport = { convertToPdfPoint: (x: number, y: number) => [x / 2, 800 - y / 2] };
    expect(pdfSelectionQuadPoints(page, { startItem: 0, startOffset: 6, endItem: 2, endOffset: 6 }, viewport)).toEqual([
      10, 780, 30, 780, 10, 770, 30, 770, 15, 760, 25, 760, 15, 750, 25, 750,
    ]);
    expect(measured).toEqual(["line", "Second"]);
  });

  it("keeps multiple line rectangles and round-trips geometry on a rotated page", () => {
    const page = fixture();
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [new DOMRect(120, 240, 40, 20), new DOMRect(120, 270, 60, 20)],
    });
    const viewport = {
      convertToPdfPoint: (x: number, y: number) => [y / 2, x / 2],
      convertToViewportPoint: (x: number, y: number) => [y * 2, x * 2],
    };
    const quads = pdfSelectionQuadPoints(page, { startItem: 0, startOffset: 0, endItem: 0, endOffset: 5 }, viewport);
    expect(quads.slice(0, 8)).toEqual([20, 10, 20, 30, 30, 10, 30, 30]);
    expect(pdfQuadPointRects(quads, viewport)).toEqual([
      { left: 20, top: 40, width: 40, height: 20 },
      { left: 20, top: 70, width: 60, height: 20 },
    ]);
  });

  it("joins a split word at both zoom levels and leaves the gutter clear", () => {
    for (const scale of [1, 2]) {
      const page = fixture();
      const host = page.querySelector(".pdf-page-text")!;
      host.innerHTML = ["micro", "scope", "other column"]
        .map((word, i) => `<span dir="ltr" data-pdf-text-item-index="${i}">${word}</span>`)
        .join("");
      Object.defineProperty(Range.prototype, "getClientRects", {
        configurable: true,
        value(this: Range) {
          const left = { micro: 24, scope: 63.5, "other column": 240 }[this.toString()]!;
          return [new DOMRect(100 + left * scale, 200 + 25 * scale, 40 * scale, 16 * scale)];
        },
      });
      const points = pdfSelectionQuadPoints(
        page,
        { startItem: 0, startOffset: 0, endItem: 2, endOffset: 12 },
        { convertToPdfPoint: (x, y) => [x / scale, y / scale] },
      );
      expect(points).toEqual([24, 25, 103.5, 25, 24, 41, 103.5, 41, 240, 25, 280, 25, 240, 41, 280, 41]);
    }
  });

  it("rejects an incomplete selection when a nonempty run has no measurable area", () => {
    const page = fixture();
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value(this: Range) {
        return this.toString() === "Second" ? [] : [new DOMRect(100, 200, 80, 20)];
      },
    });
    const viewport = { convertToPdfPoint: (x: number, y: number) => [x, y] };
    expect(pdfSelectionQuadPoints(page, { startItem: 0, startOffset: 6, endItem: 2, endOffset: 6 }, viewport)).toEqual(
      [],
    );
  });

  it("only recovers a link for a direct highlight when the text range reproduces its full geometry", () => {
    const page = fixture();
    const span = page.querySelector<HTMLElement>(".pdf-page-text span")!;
    span.textContent = "abc";
    span.getBoundingClientRect = () => new DOMRect(100, 200, 30, 10);
    const bounds = (range: Range) =>
      new DOMRect(100 + range.startOffset * 10, 200, (range.endOffset - range.startOffset) * 10, 10);
    const original = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
    Object.defineProperties(Range.prototype, {
      getBoundingClientRect: {
        configurable: true,
        value(this: Range) {
          return bounds(this);
        },
      },
      getClientRects: {
        configurable: true,
        value(this: Range) {
          return [bounds(this)];
        },
      },
    });
    const identity = (x: number, y: number) => [x, y];
    const viewport = { convertToPdfPoint: identity, convertToViewportPoint: identity };
    try {
      const first = [0, 0, 10, 0, 0, 10, 10, 10];
      const last = [20, 0, 30, 0, 20, 10, 30, 10];
      expect(pdfAnnotationSelection(page, last, viewport)).toEqual({
        startItem: 0,
        startOffset: 2,
        endItem: 0,
        endOffset: 3,
      });
      expect(pdfAnnotationSelection(page, [...first, ...last], viewport)).toBeUndefined();
      expect(pdfAnnotationSelection(page, [...first, ...last], viewport, "resize")).toBeUndefined();
      const padded = [0, -1, 10, -1, 0, 10, 10, 10, 10, 0, 20, 0, 10, 10, 20, 10, ...last];
      expect(pdfAnnotationSelection(page, padded, viewport)).toBeUndefined();
      expect(pdfAnnotationSelection(page, padded, viewport, "resize")).toEqual({
        startItem: 0,
        startOffset: 0,
        endItem: 0,
        endOffset: 3,
      });
    } finally {
      if (original) Object.defineProperty(Range.prototype, "getBoundingClientRect", original);
      else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
    }
  });

  it("rejects stale text boundaries instead of saving a truncated highlight", () => {
    const page = fixture();
    const viewport = { convertToPdfPoint: (x: number, y: number) => [x, y] };
    expect(
      pdfSelectionQuadPoints(page, { startItem: 0, startOffset: 0, endItem: 2, endOffset: 100 }, viewport),
    ).toEqual([]);
    expect(pdfSelectionQuadPoints(page, { startItem: 1, startOffset: 0, endItem: 2, endOffset: 3 }, viewport)).toEqual(
      [],
    );
  });

  it("ignores malformed and degenerate native quadrilaterals", () => {
    const viewport = { convertToViewportPoint: (x: number, y: number) => [x, y] };
    expect(pdfQuadPointRects([1, 2, 3], viewport)).toEqual([]);
    expect(pdfQuadPointRects([0, 0, 1, 0, 0, Number.NaN, 1, 1], viewport)).toEqual([]);
    expect(pdfQuadPointRects([0, 0, 0, 0, 0, 0, 0, 0], viewport)).toEqual([]);
  });
});

describe("PDF highlight endpoints", () => {
  it("uses grapheme boundaries and skips missing PDF text items at a line break", () => {
    const page = fixture();
    const [first, second] = page.querySelectorAll<HTMLElement>(".pdf-page-text span");
    first.textContent = "á🚀";
    first.getBoundingClientRect = () => new DOMRect(100, 200, 30, 12);
    second.getBoundingClientRect = () => new DOMRect(100, 220, 100, 12);
    const runs = resizeTextRuns(page);
    expect(adjacentPosition(runs, { item: 0, offset: 0 }, 1)).toEqual({ item: 0, offset: 2 });
    expect(adjacentPosition(runs, { item: 0, offset: 4 }, -1)).toEqual({ item: 0, offset: 2 });
    expect(adjacentPosition(runs, { item: 0, offset: 4 }, 1)).toEqual({ item: 2, offset: 1 });
    expect(adjacentPosition(runs, { item: 2, offset: 0 }, -1)).toEqual({ item: 0, offset: 2 });
    expect(positionAtPoint(runs, 2000, 1000)).toBeUndefined();
  });

  it("places the start on the right in RTL text and the end below a rotated line", () => {
    const page = fixture();
    const span = page.querySelector<HTMLElement>(".pdf-page-text span")!;
    span.dir = "rtl";
    const rect = { left: 20, top: 40, width: 80, height: 12 };
    expect(handlePosition(rect, span, "start").left).toBe(100);
    expect(handlePosition(rect, span, "end").left).toBe(20);
    span.dir = "ltr";
    span.style.setProperty("--rotate", "90deg");
    expect(handlePosition(rect, span, "end")).toMatchObject({ left: 60, top: 52, height: 80 });
  });
});
