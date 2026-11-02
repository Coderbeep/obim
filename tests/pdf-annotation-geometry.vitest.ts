import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfQuadPointRects, pdfSelectionQuadPoints } from "../src/renderer/src/features/files/pdfAnnotationGeometry";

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
