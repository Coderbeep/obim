import type { PdfTextItem } from "./pdfSearch";
import type { PDFPageProxy } from "pdfjs-dist";
import { yieldPdfGeometryTask } from "./pdfGeometry";

export type PdfTextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
const TEXT_ITEMS_PER_TASK = 8;

export const createPdfTextLayerSource = (content: PdfTextContent, onBatchRendered?: () => void) => {
  if (content.items.length <= TEXT_ITEMS_PER_TASK) return content;

  let index = 0;
  let cancelled = false;
  // PDF.js measures each chunk synchronously. A background task lets input run between chunks.
  return new ReadableStream<PdfTextContent>(
    {
      pull(controller) {
        if (index > 0) onBatchRendered?.();
        const enqueue = () => {
          if (cancelled) return;
          const end = Math.min(index + TEXT_ITEMS_PER_TASK, content.items.length);
          controller.enqueue({
            ...content,
            styles: index === 0 ? content.styles : {},
            items: content.items.slice(index, end),
          });
          index = end;
          if (index === content.items.length) controller.close();
        };
        return typeof scheduler === "undefined"
          ? yieldPdfGeometryTask().then(enqueue)
          : scheduler.postTask(enqueue, { priority: "background" });
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
};

export const textItemsFromContent = (content: PdfTextContent): PdfTextItem[] =>
  content.items.filter((item): item is PdfTextItem & (typeof content.items)[number] => "str" in item);

export const pdfTextBoundary = (nodes: readonly Text[], requested: number) => {
  let offset = Math.max(0, requested);
  for (const node of nodes) {
    if (offset <= node.data.length) return { node, offset };
    offset -= node.data.length;
  }
  const node = nodes.at(-1);
  return node ? { node, offset: node.data.length } : null;
};
