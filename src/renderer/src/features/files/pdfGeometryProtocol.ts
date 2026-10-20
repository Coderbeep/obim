import type { PdfTextItemAdvanceMap } from "./pdfSearch";
import type { PdfCompactTextRun, PdfGeometryItem, PdfGeometryTaskOptions, PdfPreparedGeometry } from "./pdfGeometry";
import {
  PDF_GEOMETRY_MAX_BYTES,
  PDF_GEOMETRY_MAX_PAGES,
  mapPdfGeometryItems,
  preparePdfGeometry,
  runPdfGeometrySteps,
} from "./pdfGeometry";

export type PdfGeometryMessage =
  | { type: "prepare"; id: number; pageId: number; runs: PdfCompactTextRun[] }
  | { type: "maps"; id: number; pageId: number; items: PdfGeometryItem[] }
  | { type: "cancel"; id: number }
  | { type: "release"; pageId: number };

export type PdfGeometryReply =
  | { type: "prepared"; id: number; bytes: number; available: boolean }
  | { type: "maps"; id: number; maps: Array<{ index: number; map: PdfTextItemAdvanceMap | null }> }
  | { type: "error"; id: number; message: string; aborted: boolean };

export interface PdfGeometryWorker {
  postMessage(message: PdfGeometryMessage, transfer?: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent<PdfGeometryReply>) => void): void;
  addEventListener(type: "error", listener: (event: ErrorEvent) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent<PdfGeometryReply>) => void): void;
  removeEventListener(type: "error", listener: (event: ErrorEvent) => void): void;
  terminate(): void;
}

/** Shared with the deterministic in-process adapter; the production instance lives in a real Worker. */
export const createPdfGeometryProcessor = (
  reply: (message: PdfGeometryReply, transfer?: Transferable[]) => void,
  taskOptions: Omit<PdfGeometryTaskOptions, "signal"> = {},
) => {
  const pages = new Map<number, PdfPreparedGeometry>();
  const jobs = new Map<number, { pageId: number; controller: AbortController }>();
  let disposed = false;
  const release = (pageId: number) => {
    pages.delete(pageId);
    for (const job of jobs.values()) if (job.pageId === pageId) job.controller.abort();
  };
  const receive = (message: PdfGeometryMessage) => {
    if (disposed) return;
    if (message.type === "cancel") {
      jobs.get(message.id)?.controller.abort();
      return;
    }
    if (message.type === "release") {
      release(message.pageId);
      return;
    }
    const controller = new AbortController();
    jobs.set(message.id, { pageId: message.pageId, controller });
    const options = { ...taskOptions, signal: controller.signal };
    void (async () => {
      if (message.type === "prepare") {
        const prepared = await runPdfGeometrySteps(preparePdfGeometry(message.runs), options);
        if (prepared) {
          pages.set(message.pageId, prepared);
          let bytes = [...pages.values()].reduce((total, page) => total + page.retainedBytes, 0);
          while (pages.size > PDF_GEOMETRY_MAX_PAGES || bytes > PDF_GEOMETRY_MAX_BYTES) {
            const oldest = pages.keys().next().value;
            if (oldest === undefined) break;
            bytes -= pages.get(oldest)!.retainedBytes;
            release(oldest);
          }
        }
        if (!disposed && !controller.signal.aborted)
          reply({
            type: "prepared",
            id: message.id,
            available: pages.has(message.pageId),
            bytes: prepared?.retainedBytes ?? 0,
          });
      } else {
        const prepared = pages.get(message.pageId);
        if (!prepared) throw new Error("PDF geometry page was evicted");
        pages.delete(message.pageId);
        pages.set(message.pageId, prepared);
        const maps = await runPdfGeometrySteps(mapPdfGeometryItems(prepared, message.items), options);
        const transfer = new Set<Transferable>();
        for (const { map } of maps)
          if (map) {
            transfer.add(map.starts.buffer as ArrayBuffer);
            transfer.add(map.ends.buffer as ArrayBuffer);
          }
        if (!disposed && !controller.signal.aborted) reply({ type: "maps", id: message.id, maps }, [...transfer]);
      }
    })()
      .catch((error: unknown) => {
        if (!disposed)
          reply({
            type: "error",
            id: message.id,
            message: error instanceof Error ? error.message : String(error),
            aborted: controller.signal.aborted,
          });
      })
      .finally(() => jobs.delete(message.id));
  };
  return {
    receive,
    dispose() {
      disposed = true;
      for (const job of jobs.values()) job.controller.abort();
      jobs.clear();
      pages.clear();
    },
  };
};

/** Task-sliced adapter for unsupported Worker environments and controlled tests. */
export const createLocalPdfGeometryWorker = (
  options: Omit<PdfGeometryTaskOptions, "signal"> = {},
): PdfGeometryWorker => {
  const listeners = new Set<(event: MessageEvent<PdfGeometryReply>) => void>();
  const processor = createPdfGeometryProcessor((data) => {
    for (const listener of listeners) listener({ data } as MessageEvent<PdfGeometryReply>);
  }, options);
  return {
    postMessage: (message) => processor.receive(message),
    addEventListener(
      type: "message" | "error",
      listener: ((event: MessageEvent<PdfGeometryReply>) => void) | ((event: ErrorEvent) => void),
    ) {
      if (type === "message") listeners.add(listener as (event: MessageEvent<PdfGeometryReply>) => void);
    },
    removeEventListener(
      type: "message" | "error",
      listener: ((event: MessageEvent<PdfGeometryReply>) => void) | ((event: ErrorEvent) => void),
    ) {
      if (type === "message") listeners.delete(listener as (event: MessageEvent<PdfGeometryReply>) => void);
    },
    terminate() {
      processor.dispose();
      listeners.clear();
    },
  };
};
