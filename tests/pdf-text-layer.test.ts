import type { PDFPageProxy } from "pdfjs-dist";
import { expect, it, vi } from "vitest";
import { createPdfTextLayerSource } from "../src/renderer/src/features/files/pdfTextLayer";

type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
const content: TextContent = {
  items: [
    { type: "beginMarkedContent", id: "paragraph" },
    ...Array.from({ length: 17 }, (_, index) => ({
      str: String(index),
      dir: "ltr",
      transform: [1, 0, 0, 1, 0, index],
      width: 1,
      height: 1,
      fontName: "body",
      hasEOL: false,
    })),
    { type: "endMarkedContent", id: "paragraph" },
  ],
  styles: { body: { fontFamily: "serif", vertical: false, ascent: 0.8, descent: -0.2 } },
  lang: "en",
};

const readBatches = () => {
  const source = createPdfTextLayerSource(content);
  if (!(source instanceof ReadableStream)) throw new Error("Expected a stream for dense PDF text");
  return source.getReader();
};

it("keeps PDF text runs and marked content in order across batches", async () => {
  const reader = readBatches();
  const batches: TextContent[] = [];
  for (;;) {
    const batch = await reader.read();
    if (batch.done) break;
    batches.push(batch.value);
  }
  expect(batches.map(({ items }) => items.length)).toEqual([8, 8, 3]);
  expect(batches.flatMap(({ items }) => items)).toEqual(content.items);
  expect(batches.map(({ styles }) => styles)).toEqual([content.styles, {}, {}]);
  expect(batches.every(({ lang }) => lang === content.lang)).toBe(true);
});

it("stops a queued text batch when the page leaves the viewport", async () => {
  const queued = Promise.withResolvers<() => void>();
  const postTask = vi.fn((task: () => void) => {
    const finished = Promise.withResolvers<void>();
    queued.resolve(() => {
      task();
      finished.resolve();
    });
    return finished.promise;
  });
  vi.stubGlobal("scheduler", { postTask });
  try {
    const reader = readBatches();
    const pending = reader.read();
    const runTask = await queued.promise;
    expect(postTask).toHaveBeenCalledWith(expect.any(Function), { priority: "background" });
    await reader.cancel();
    runTask();
    await expect(pending).resolves.toEqual({ done: true, value: undefined });
  } finally {
    vi.unstubAllGlobals();
  }
});
