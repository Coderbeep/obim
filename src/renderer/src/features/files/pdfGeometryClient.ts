import type { PdfTextItem, PdfTextItemAdvanceMap, PdfTextOperatorList } from "./pdfSearch";
import {
  PDF_GEOMETRY_MAX_BYTES,
  PDF_GEOMETRY_MAX_PAGES,
  checkPdfGeometrySignal,
  compactPdfGeometryItem,
  extractPdfGeometryRuns,
  pdfGeometryAbortError,
  runPdfGeometrySteps,
} from "./pdfGeometry";
import type { PdfGeometryTaskOptions } from "./pdfGeometry";
import { createLocalPdfGeometryWorker } from "./pdfGeometryProtocol";
import type { PdfGeometryMessage, PdfGeometryReply, PdfGeometryWorker } from "./pdfGeometryProtocol";

export interface PdfGeometryRequest {
  page: object;
  revision?: unknown;
  items: readonly PdfTextItem[];
  itemIndexes: readonly number[];
  getOperatorList: () => Promise<PdfTextOperatorList>;
  showTextOperatorCodes: readonly number[];
  setFontOperatorCode?: number;
  signal?: AbortSignal;
  /** Lower numbers run first; callers may deprioritize near-viewport prefetch. */
  priority?: number;
}

export interface PdfGeometryClientOptions extends Omit<PdfGeometryTaskOptions, "signal"> {
  workerFactory?: () => PdfGeometryWorker;
  maxPages?: number;
  maxBytes?: number;
}

interface GeometryPage {
  id: number;
  revision: unknown;
  maps: Map<number, PdfTextItemAdvanceMap | null>;
  bytes: number;
  ready: boolean;
  available: boolean;
  failed: boolean;
  users: number;
  controller: AbortController;
  promise: Promise<void>;
  mapping: Promise<void>;
}

const defaultWorkerFactory = (): PdfGeometryWorker =>
  typeof Worker === "undefined"
    ? createLocalPdfGeometryWorker()
    : new Worker(new URL("./pdfGeometry.worker.ts", import.meta.url), { type: "module" });

/** One instance per viewer/document lifetime. Page proxy identity separates document generations. */
export const createPdfGeometryClient = (options: PdfGeometryClientOptions = {}) => {
  const pages = new Map<object, GeometryPage>();
  const pending = new Map<number, { resolve: (reply: PdfGeometryReply) => void; reject: (error: unknown) => void }>();
  const maxPages = options.maxPages ?? PDF_GEOMETRY_MAX_PAGES;
  const maxBytes = options.maxBytes ?? PDF_GEOMETRY_MAX_BYTES;
  let worker: PdfGeometryWorker | null = null;
  let nextId = 0;
  let disposed = false;
  let evictions = 0;
  let activePreparations = 0;
  const preparationQueue: Array<{
    start: () => void;
    reject: (error: unknown) => void;
    signal: AbortSignal;
    priority: number;
  }> = [];
  const pumpPreparations = () => {
    preparationQueue.sort((left, right) => left.priority - right.priority);
    while (!disposed && activePreparations < 2 && preparationQueue.length) {
      const job = preparationQueue.shift()!;
      if (job.signal.aborted) {
        job.reject(pdfGeometryAbortError());
        continue;
      }
      activePreparations += 1;
      job.start();
    }
  };
  const prepare = (run: () => Promise<void>, signal: AbortSignal, priority: number) =>
    new Promise<void>((resolve, reject) => {
      const abort = () => {
        const index = preparationQueue.indexOf(job);
        if (index >= 0) {
          preparationQueue.splice(index, 1);
          reject(pdfGeometryAbortError());
        }
      };
      const job = {
        signal,
        priority,
        reject,
        start: () => {
          signal.removeEventListener("abort", abort);
          void run()
            .then(resolve, reject)
            .finally(() => {
              activePreparations -= 1;
              pumpPreparations();
            });
        },
      };
      signal.addEventListener("abort", abort, { once: true });
      preparationQueue.push(job);
      pumpPreparations();
    });
  const onMessage = ({ data }: MessageEvent<PdfGeometryReply>) => {
    const task = pending.get(data.id);
    if (!task) return;
    pending.delete(data.id);
    if (data.type === "error") task.reject(data.aborted ? pdfGeometryAbortError() : new Error(data.message));
    else task.resolve(data);
  };
  const onError = (event: ErrorEvent) => {
    for (const task of pending.values()) task.reject(new Error(event.message || "PDF geometry worker failed"));
    pending.clear();
    for (const entry of pages.values()) {
      entry.failed = true;
      entry.controller.abort();
    }
    pages.clear();
    worker?.terminate();
    worker = null;
  };
  const getWorker = () => {
    if (!worker) {
      try {
        worker = (options.workerFactory ?? defaultWorkerFactory)();
      } catch {
        worker = createLocalPdfGeometryWorker(options);
      }
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
    }
    return worker;
  };
  const call = (message: PdfGeometryMessage & { id: number }, signal?: AbortSignal, transfer?: Transferable[]) => {
    checkPdfGeometrySignal(signal);
    return new Promise<PdfGeometryReply>((resolve, reject) => {
      const abort = () => {
        pending.delete(message.id);
        worker?.postMessage({ type: "cancel", id: message.id });
        reject(pdfGeometryAbortError());
      };
      signal?.addEventListener("abort", abort, { once: true });
      const settle = (callback: (value: never) => void) => (value: unknown) => {
        signal?.removeEventListener("abort", abort);
        callback(value as never);
      };
      pending.set(message.id, { resolve: settle(resolve), reject: settle(reject) });
      try {
        getWorker().postMessage(message, transfer);
      } catch (error) {
        pending.delete(message.id);
        signal?.removeEventListener("abort", abort);
        reject(error);
      }
    });
  };
  const remove = (page: object) => {
    const entry = pages.get(page);
    if (!entry) return;
    pages.delete(page);
    entry.controller.abort();
    worker?.postMessage({ type: "release", pageId: entry.id });
  };
  const trim = () => {
    let bytes = [...pages.values()].reduce((total, entry) => total + entry.bytes, 0);
    while (pages.size > maxPages || bytes > maxBytes) {
      const oldest = pages.keys().next().value;
      if (!oldest) break;
      bytes -= pages.get(oldest)!.bytes;
      remove(oldest);
      evictions += 1;
    }
  };
  const wait = <T>(promise: Promise<T>, signal?: AbortSignal) => {
    checkPdfGeometrySignal(signal);
    if (!signal) return promise;
    return new Promise<T>((resolve, reject) => {
      const abort = () => reject(pdfGeometryAbortError());
      signal.addEventListener("abort", abort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
  };
  const getMaps = async (request: PdfGeometryRequest): Promise<Array<PdfTextItemAdvanceMap | null>> => {
    if (disposed) throw pdfGeometryAbortError();
    checkPdfGeometrySignal(request.signal);
    const maps = () => Array.from({ length: request.items.length }, (_, index) => entry?.maps.get(index) ?? null);
    const indexes = [...new Set(request.itemIndexes)].filter(
      (index) => Number.isInteger(index) && index >= 0 && index < request.items.length,
    );
    let entry = pages.get(request.page);
    if (!indexes.length) return maps();
    if (entry && entry.revision !== request.revision) {
      remove(request.page);
      entry = undefined;
    }
    if (!entry) {
      const controller = new AbortController();
      const created: GeometryPage = {
        id: ++nextId,
        revision: request.revision,
        maps: new Map(),
        bytes: 0,
        ready: false,
        available: false,
        failed: false,
        users: 0,
        controller,
        promise: Promise.resolve(),
        mapping: Promise.resolve(),
      };
      entry = created;
      pages.set(request.page, created);
      created.promise = prepare(
        async () => {
          const operators = await wait(request.getOperatorList(), controller.signal);
          checkPdfGeometrySignal(controller.signal);
          const runs = await runPdfGeometrySteps(
            extractPdfGeometryRuns(
              operators,
              new Set(request.showTextOperatorCodes),
              request.setFontOperatorCode,
              maxBytes,
            ),
            { ...options, signal: controller.signal },
          );
          if (!runs) return;
          const reply = await call(
            { type: "prepare", id: ++nextId, pageId: created.id, runs, priority: request.priority },
            controller.signal,
            runs.map((run) => run.advances.buffer as ArrayBuffer),
          );
          if (reply.type === "prepared") {
            created.available = reply.available;
            created.bytes = reply.bytes;
          }
        },
        controller.signal,
        request.priority ?? 0,
      ).finally(() => {
        created.ready = true;
      });
      // The request awaits this below; attach an immediate rejection observer for
      // aborted extraction even when its caller leaves before operator loading.
      void created.promise.catch(() => undefined);
      trim();
    }
    pages.delete(request.page);
    pages.set(request.page, entry);
    entry.users += 1;
    const signal = request.signal
      ? AbortSignal.any([request.signal, entry.controller.signal])
      : entry.controller.signal;
    try {
      await wait(entry.promise, signal);
      checkPdfGeometrySignal(signal);
      if (pages.get(request.page) !== entry) throw pdfGeometryAbortError();
      const pageEntry = entry;
      // Serialize overlapping requests per page. Later requests reuse the maps
      // that just completed, while canceled generations never publish results.
      const mapping = pageEntry.mapping
        .catch(() => undefined)
        .then(async () => {
          checkPdfGeometrySignal(signal);
          const missing = indexes.filter((index) => !pageEntry.maps.has(index));
          if (!pageEntry.available) return;
          for (let offset = 0; offset < missing.length; offset += 128) {
            const reply = await call(
              {
                type: "maps",
                id: ++nextId,
                pageId: pageEntry.id,
                items: missing
                  .slice(offset, offset + 128)
                  .map((index) => compactPdfGeometryItem(request.items[index], index)),
                priority: request.priority,
              },
              signal,
            );
            checkPdfGeometrySignal(signal);
            if (pages.get(request.page) !== pageEntry) throw pdfGeometryAbortError();
            if (reply.type === "maps")
              for (const { index, map } of reply.maps) {
                if (pageEntry.maps.has(index)) continue;
                pageEntry.maps.set(index, map);
                pageEntry.bytes += 48 + (map ? map.starts.byteLength + map.ends.byteLength : 0);
              }
          }
        });
      pageEntry.mapping = mapping.catch(() => undefined);
      await wait(mapping, signal);
      const result = maps();
      trim();
      return result;
    } catch (error) {
      if (
        error instanceof Error &&
        error.name === "AbortError" &&
        (!entry.failed || request.signal?.aborted || disposed)
      )
        throw error;
      // Preserve exact DOM Range rendering when mapping/worker extraction fails.
      if (pages.get(request.page) === entry) remove(request.page);
      return Array.from({ length: request.items.length }, () => null);
    } finally {
      entry.users -= 1;
      if (!entry.ready && entry.users === 0 && pages.get(request.page) === entry) remove(request.page);
    }
  };
  return {
    getMaps,
    invalidate(page?: object) {
      if (page) remove(page);
      else for (const key of [...pages.keys()]) remove(key);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const page of [...pages.keys()]) remove(page);
      for (const task of pending.values()) task.reject(pdfGeometryAbortError());
      pending.clear();
      worker?.removeEventListener("message", onMessage);
      worker?.removeEventListener("error", onError);
      worker?.terminate();
      worker = null;
    },
    get stats() {
      return {
        pages: pages.size,
        bytes: [...pages.values()].reduce((total, entry) => total + entry.bytes, 0),
        pendingJobs: pending.size,
        queuedPreparations: preparationQueue.length,
        activePreparations,
        workerCreated: Boolean(worker),
        evictions,
      };
    },
  };
};

export type PdfGeometryClient = ReturnType<typeof createPdfGeometryClient>;
