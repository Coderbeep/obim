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
  users: number;
  controller: AbortController;
  promise: Promise<void>;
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
    for (const entry of pages.values()) entry.controller.abort();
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
        users: 0,
        controller,
        promise: Promise.resolve(),
      };
      entry = created;
      pages.set(request.page, created);
      created.promise = (async () => {
        const operators = await request.getOperatorList();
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
          { type: "prepare", id: ++nextId, pageId: created.id, runs },
          controller.signal,
          runs.map((run) => run.advances.buffer as ArrayBuffer),
        );
        if (reply.type === "prepared") {
          created.available = reply.available;
          created.bytes = reply.bytes;
        }
      })().finally(() => {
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
      const missing = indexes.filter((index) => !entry.maps.has(index));
      if (entry.available && missing.length) {
        const reply = await call(
          {
            type: "maps",
            id: ++nextId,
            pageId: entry.id,
            items: missing.map((index) => compactPdfGeometryItem(request.items[index], index)),
          },
          signal,
        );
        checkPdfGeometrySignal(signal);
        if (pages.get(request.page) !== entry) throw pdfGeometryAbortError();
        if (reply.type === "maps")
          for (const { index, map } of reply.maps) {
            if (entry.maps.has(index)) continue;
            entry.maps.set(index, map);
            entry.bytes += 48 + (map ? map.starts.byteLength + map.ends.byteLength : 0);
          }
      }
      const result = maps();
      trim();
      return result;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      // Preserve exact DOM Range rendering when mapping/worker extraction fails.
      remove(request.page);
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
        workerCreated: Boolean(worker),
        evictions,
      };
    },
  };
};

export type PdfGeometryClient = ReturnType<typeof createPdfGeometryClient>;
