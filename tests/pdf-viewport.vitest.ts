import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { act, renderHook } from "@testing-library/react";
import { usePdfViewport } from "../src/renderer/src/features/files/usePdfViewport";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfFitScale, revealPdfFragment } from "../src/renderer/src/features/files/pdfViewport";
import { renderPdfHighlightRects } from "../src/renderer/src/features/files/pdfHighlightRects";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("PDF fitting and fragment visibility", () => {
  it("fits only the known current spread and uses fallback only for unknown dimensions", () => {
    const viewport = { width: 900, height: 700 };
    const tall = { width: 600, height: 1600 };
    const short = { width: 600, height: 400 };
    expect(pdfFitScale("page", viewport, [short], tall)).toBeCloseTo(1.42);
    expect(pdfFitScale("page", viewport, [tall], short)).toBeCloseTo(0.4075);
    expect(pdfFitScale("page", viewport, [short, tall], tall)).toBeCloseTo(0.4075);
    expect(pdfFitScale("width", viewport, [short, short], tall)).toBeCloseTo(0.695);
    expect(pdfFitScale("page", viewport, [], tall)).toBeCloseTo(0.4075);
  });

  const viewport = () => {
    const element = document.createElement("div");
    Object.defineProperties(element, {
      clientWidth: { value: 900 },
      clientHeight: { value: 700 },
      scrollWidth: { value: 2400 },
      scrollHeight: { value: 3000 },
      getBoundingClientRect: {
        value: () => ({ left: 50, top: 100, right: 950, bottom: 800, width: 900, height: 700 }),
      },
    });
    element.scrollLeft = 1000;
    element.scrollTop = 1000;
    return element;
  };

  it("keeps visible axes stable and reveals offscreen transformed client rectangles", () => {
    const element = viewport();
    revealPdfFragment(element, { left: 100, right: 200, top: 200, bottom: 220, width: 100, height: 20 });
    expect([element.scrollLeft, element.scrollTop]).toEqual([1000, 1000]);
    revealPdfFragment(element, { left: -300, right: -240, top: 900, bottom: 920, width: 60, height: 20 });
    expect([element.scrollLeft, element.scrollTop]).toEqual([230, 1460]);
  });

  it("reveals the start of an oversized fragment and clamps both axes", () => {
    const element = viewport();
    revealPdfFragment(element, { left: -500, right: 1500, top: -1500, bottom: 1500, width: 2000, height: 3000 });
    expect([element.scrollLeft, element.scrollTop]).toEqual([434, 0]);
    revealPdfFragment(element, { left: 10000, right: 10100, top: 10000, bottom: 10020, width: 100, height: 20 });
    expect([element.scrollLeft, element.scrollTop]).toEqual([1500, 2300]);
  });
});

describe("bounded PDF highlight publication", () => {
  const fixture = () => {
    const host = document.createElement("div");
    const previous = document.createElement("div");
    previous.textContent = "Existing paint";
    host.append(previous);
    const span = document.createElement("span");
    span.textContent = "Example";
    document.body.append(host, span);
    Object.defineProperty(Range.prototype, "getClientRects", {
      configurable: true,
      value: () => [
        { left: 10, top: 20, right: 30, bottom: 30, width: 20, height: 10 },
        { left: 10, top: 40, right: 30, bottom: 50, width: 20, height: 10 },
      ],
    });
    return { host, previous, span };
  };

  it("yields during measurement and insertion, then discards an aborted stage without replacing valid paint", async () => {
    const { host, previous, span } = fixture();
    const controller = new AbortController();
    let duringMeasurement = false;
    let duringInsertion = false;
    const yieldControl = vi.fn(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(previous.isConnected).toBe(true);
      const stage = host.querySelector<HTMLElement>("[data-pdf-highlight-staging]");
      if (stage) {
        duringInsertion = true;
        expect(stage.style.visibility).toBe("hidden");
        expect(stage.inert).toBe(true);
        controller.abort();
      } else duringMeasurement = true;
    });
    const highlights = Array.from({ length: 200 }, (_, index) => ({
      itemIndex: 0,
      start: 0,
      end: 7,
      active: false,
      resultKey: String(index),
    }));
    await expect(
      renderPdfHighlightRects([span], [{ str: "Example" }], [null], highlights, host, {
        signal: controller.signal,
        sliceMs: 0,
        yieldControl,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(duringMeasurement).toBe(true);
    expect(duringInsertion).toBe(true);
    expect(host.children).toHaveLength(1);
    expect(host.firstChild).toBe(previous);
  });

  it.each([
    [-9, 99, "abXYfg"],
    [2, 4, "XY"],
    [1, 5, "bXYf"],
  ])("measures split text nodes with clamped offsets %s to %s", async (start, end, expected) => {
    const { host, span } = fixture();
    span.innerHTML = "ab<b>XY</b>fg";
    const measured: string[] = [];
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
      measured.push(this.toString());
      return [new DOMRect(10, 20, 20, 10)] as unknown as DOMRectList;
    });
    await renderPdfHighlightRects(
      [span],
      [{ str: "abXYfg" }],
      [null],
      [{ itemIndex: 0, start, end, active: true, resultKey: "split" }],
      host,
    );
    expect(measured).toEqual([expected]);
    expect(host.querySelectorAll(".pdf-search-highlight-active")).toHaveLength(1);
  });

  it("keeps local rectangle coordinates stable when scrolling occurs between measurement slices", async () => {
    const { host, span } = fixture();
    let scroll = 0;
    Object.defineProperty(host, "getBoundingClientRect", {
      value: () => ({ left: 10, top: 100 - scroll, width: 600, height: 800 }),
    });
    Object.defineProperty(span, "getBoundingClientRect", {
      value: () => ({ left: 30, top: 110 - scroll, width: 70, height: 10 }),
    });
    const map = {
      starts: Float64Array.from([0, 1, 2, 3, 4, 5, 6]),
      ends: Float64Array.from([1, 2, 3, 4, 5, 6, 7]),
      itemStart: 0,
      itemEnd: 7,
    };
    const highlights = Array.from({ length: 200 }, (_, index) => ({
      itemIndex: 0,
      start: 0,
      end: 7,
      active: false,
      resultKey: String(index),
    }));
    const yieldControl = vi.fn(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      scroll = 150;
    });
    await renderPdfHighlightRects([span], [{ str: "Example" }], [map], highlights, host, { sliceMs: 0, yieldControl });
    expect(yieldControl).toHaveBeenCalled();
    const rectangles = Array.from(host.querySelectorAll<HTMLElement>(".pdf-search-highlight"));
    expect(rectangles).toHaveLength(200);
    expect(rectangles.every((rect) => rect.style.top === "10px" && rect.style.left === "20px")).toBe(true);
  });

  it.each([90, 180, 270])("uses exact Range rectangles for a page rotated %i degrees", async (rotation) => {
    const { host, span } = fixture();
    const layer = document.createElement("div");
    layer.className = "textLayer";
    layer.dataset.mainRotation = String(rotation);
    span.replaceWith(layer);
    layer.append(span);
    const expected =
      rotation === 180
        ? { left: 50, top: 20, right: 80, bottom: 30, width: 30, height: 10 }
        : {
            left: 10,
            top: rotation === 90 ? 20 : 60,
            right: 20,
            bottom: rotation === 90 ? 50 : 90,
            width: 10,
            height: 30,
          };
    Object.defineProperty(span, "getBoundingClientRect", {
      value: () =>
        rotation === 180
          ? { left: 10, top: 20, right: 80, bottom: 30, width: 70, height: 10 }
          : { left: 10, top: 20, right: 20, bottom: 90, width: 10, height: 70 },
    });
    const rectangles = vi
      .spyOn(Range.prototype, "getClientRects")
      .mockReturnValue([expected] as unknown as DOMRectList);
    const map = {
      starts: Float64Array.from([0, 1, 2, 3, 4, 5, 6]),
      ends: Float64Array.from([1, 2, 3, 4, 5, 6, 7]),
      itemStart: 0,
      itemEnd: 7,
    };
    await renderPdfHighlightRects(
      [span],
      [{ str: "Example", dir: "ltr", transform: [10, 0, 0, 10, 0, 0] }],
      [map],
      [{ itemIndex: 0, start: 0, end: 3, active: true, resultKey: "rotated" }],
      host,
    );
    expect(rectangles).toHaveBeenCalled();
    const rect = host.querySelector<HTMLElement>(".pdf-search-highlight")!;
    expect([rect.style.left, rect.style.top, rect.style.width, rect.style.height]).toEqual([
      `${expected.left}px`,
      `${expected.top}px`,
      `${expected.width}px`,
      `${expected.height}px`,
    ]);
  });

  it("uses exact Range rectangles for reversed horizontal text advances", async () => {
    const { host, span } = fixture();
    Object.defineProperty(span, "getBoundingClientRect", {
      value: () => ({ left: 10, top: 20, right: 80, bottom: 30, width: 70, height: 10 }),
    });
    const rectangles = vi
      .spyOn(Range.prototype, "getClientRects")
      .mockReturnValue([{ left: 50, top: 20, right: 80, bottom: 30, width: 30, height: 10 }] as unknown as DOMRectList);
    const map = {
      starts: Float64Array.from([0, 1, 2, 3, 4, 5, 6]),
      ends: Float64Array.from([1, 2, 3, 4, 5, 6, 7]),
      itemStart: 0,
      itemEnd: 7,
    };
    await renderPdfHighlightRects(
      [span],
      [{ str: "Example", dir: "ltr", transform: [-10, 0, 0, -10, 0, 0] }],
      [map],
      [{ itemIndex: 0, start: 0, end: 3, active: true, resultKey: "reversed" }],
      host,
    );
    expect(rectangles).toHaveBeenCalled();
    expect(host.querySelector<HTMLElement>(".pdf-search-highlight")!.style.left).toBe("50px");
  });
});

describe("PDF bootstrap dimensions", () => {
  it.each([1, 2, 9])("measures each required page once for restored page %s", async (restoredPage) => {
    const getViewport = vi.fn(() => ({ width: 421, height: 600 }));
    const getPage = vi.fn<(number: number) => Promise<PDFPageProxy>>(
      async () => ({ getViewport }) as unknown as PDFPageProxy,
    );
    const pdfDocument = { numPages: 3 } as PDFDocumentProxy;
    const { result, unmount } = renderHook(() =>
      usePdfViewport({
        path: "/bootstrap.pdf",
        document: pdfDocument,
        getPage,
        restoration: { restoredPage, restoredView: undefined, savedPosition: undefined, initialPage: undefined },
        scheduleCapture: () => {},
        invalidatePicker: () => {},
        hasExplicitNavigation: () => false,
      }),
    );
    try {
      await act(async () => {});
      const expected = restoredPage === 1 ? [1] : [1, Math.min(restoredPage, 3)];
      expect(getPage.mock.calls.map(([number]) => number)).toEqual(expected);
      expect(getViewport).toHaveBeenCalledTimes(expected.length);
      expect(result.current.getPageSize(3)).toEqual({ width: 421, height: 600 });
    } finally {
      unmount();
    }
  });
});
