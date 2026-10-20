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
  | { type: "prepare"; id: number; pageId: number; runs: PdfCompactTextRun[]; priority?: number }
  | { type: "maps"; id: number; pageId: number; items: PdfGeometryItem[]; priority?: number }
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
  type Work = { message: Extract<PdfGeometryMessage, { type: "prepare" | "maps" }>; controller: AbortController };
  const jobs = new Map<number, Work>();
  const queue: Work[] = [];
  let activeJobs = 0;
  let disposed = false;
  const discardCanceled = () => {
    for (let index = queue.length - 1; index >= 0; index -= 1) {
      const work = queue[index];
      if (!work.controller.signal.aborted) continue;
      queue.splice(index, 1);
      jobs.delete(work.message.id);
      reply({ type: "error", id: work.message.id, message: "PDF geometry request was canceled", aborted: true });
    }
  };
  const release = (pageId: number) => {
    pages.delete(pageId);
    for (const job of jobs.values()) if (job.message.pageId === pageId) job.controller.abort();
    discardCanceled();
  };
  const execute = ({ message, controller }: Work) => {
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
      .finally(() => {
        jobs.delete(message.id);
        activeJobs -= 1;
        pump();
      });
  };
  const pump = () => {
    discardCanceled();
    queue.sort(
      (left, right) =>
        (left.message.priority ?? 0) - (right.message.priority ?? 0) ||
        Number(right.message.type === "maps") - Number(left.message.type === "maps"),
    );
    while (!disposed && activeJobs < 2 && queue.length) {
      const work = queue.shift()!;
      activeJobs += 1;
      execute(work);
    }
  };
  const receive = (message: PdfGeometryMessage) => {
    if (disposed) return;
    if (message.type === "cancel") {
      jobs.get(message.id)?.controller.abort();
      discardCanceled();
      return;
    }
    if (message.type === "release") {
      release(message.pageId);
      return;
    }
    const work = { message, controller: new AbortController() };
    jobs.set(message.id, work);
    queue.push(work);
    pump();
  };
  return {
    receive,
    get stats() {
      return { activeJobs, queuedJobs: queue.length, pages: pages.size };
    },
    dispose() {
      disposed = true;
      for (const job of jobs.values()) job.controller.abort();
      jobs.clear();
      queue.length = 0;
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
