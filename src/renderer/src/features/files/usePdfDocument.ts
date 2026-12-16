import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  GlobalWorkerOptions,
  PasswordResponses,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { PdfAnnotation } from "@shared/pdf-annotations";
import type { WorkspaceFileVersion } from "@shared/file-item";
import type { PdfOutlineEntry } from "./pdfViewerTypes";
import type { PdfTextContent } from "./pdfTextLayer";
import { createHighlightLayer } from "./pdfHighlightLayer";
import { createPdfGeometryClient } from "./pdfGeometryClient";
import { readPdfAnnotations } from "./pdfAnnotationService";
import { readBinaryFile } from "./workspaceFileService";
GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
const MAX_CACHED_PAGES = 32;
const PDF_ASSET_BASE_URL = new URL("pdfjs-assets/", document.baseURI).toString();
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
interface AdoptedDocument {
  document: PDFDocumentProxy;
  sourceRevision: string;
  isRefresh: boolean;
  annotations: PdfAnnotation[];
  version: WorkspaceFileVersion | null;
  annotationError: string | null;
}
interface PdfOutlineNode {
  dest?: string | unknown[];
  items?: PdfOutlineNode[];
  title?: string;
}

const flattenPdfOutline = (items: readonly PdfOutlineNode[], depth = 0): PdfOutlineEntry[] =>
  items.flatMap((item) => [
    ...(item.title?.trim() ? [{ depth, dest: item.dest, title: item.title.trim() }] : []),
    ...flattenPdfOutline(item.items ?? [], depth + 1),
  ]);

export function usePdfDocument({
  path,
  sourceRevision,
  onReset,
  onAdopt,
}: {
  path: string;
  sourceRevision: string;
  onReset: () => void;
  onAdopt: (adopted: AdoptedDocument) => void;
}) {
  const callbacks = useRef({ onReset, onAdopt });
  useLayoutEffect(() => {
    callbacks.current = { onReset, onAdopt };
  }, [onReset, onAdopt]);
  const passwordCallbackRef = useRef<((password: string | Error) => void) | null>(null);
  const [pdfSource, setPdfSource] = useState<ReturnType<typeof createHighlightLayer> | null>(null);
  const pdfDocument = pdfSource?.document ?? null;
  const geometryClient = useMemo(() => (pdfDocument ? createPdfGeometryClient() : null), [pdfDocument]);
  useEffect(() => () => geometryClient?.dispose(), [geometryClient]);
  // Each document owns its caches, including callbacks still finishing during a refresh.
  const pageCache = useMemo(() => new Map<number, Promise<PDFPageProxy>>(), [pdfDocument]);
  const textCache = useMemo(() => new Map<number, Promise<PdfTextContent>>(), [pdfDocument]);
  const displayedTaskRef = useRef<{ path: string; task: PDFDocumentLoadingTask } | null>(null);
  const [outline, setOutline] = useState<PdfOutlineEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [passwordRequest, setPasswordRequest] = useState<"needed" | "incorrect" | null>(null);
  const [password, setPassword] = useState("");
  useEffect(
    () => () => {
      const displayed = displayedTaskRef.current;
      displayedTaskRef.current = null;
      void displayed?.task.destroy();
    },
    [path],
  );

  useEffect(() => {
    let closed = false;
    let pendingTask: PDFDocumentLoadingTask | null = null;
    const destroyPending = () => {
      const task = pendingTask;
      pendingTask = null;
      void task?.destroy();
    };
    const finish = () => {
      closed = true;
      passwordCallbackRef.current = null;
      setIsLoading(false);
      setPasswordRequest(null);
      setPassword("");
    };
    const isRefresh = displayedTaskRef.current?.path === path;
    if (!isRefresh) {
      callbacks.current.onReset();
      setPdfSource(null);
    }
    setIsLoading(false);
    setLoadError(null);
    setLoadProgress(null);
    setPasswordRequest(null);
    setPassword("");
    passwordCallbackRef.current = null;

    const load = async () => {
      let snapshot: { version: WorkspaceFileVersion; annotations: PdfAnnotation[] } | null = null;
      let annotationError: string | null = null;
      let result: Awaited<ReturnType<typeof readBinaryFile>> | undefined;
      if (typeof window.api.readPdfAnnotations === "function") {
        try {
          const annotations = await readPdfAnnotations(path);
          if (closed) return;
          if (annotations.success) {
            snapshot = annotations;
            result = annotations;
          } else annotationError = annotations.error;
        } catch (error) {
          if (closed) return;
          annotationError = errorMessage(error);
        }
      }
      if (closed) return;
      result ??= await readBinaryFile(path);
      if (closed) return;
      if (!result.success) throw new Error(result.error);
      const data = result.content instanceof Uint8Array ? result.content : new Uint8Array(result.content);
      setLoadProgress({ loaded: data.byteLength, total: data.byteLength });
      const task = getDocument({
        data,
        cMapUrl: `${PDF_ASSET_BASE_URL}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${PDF_ASSET_BASE_URL}standard_fonts/`,
        iccUrl: `${PDF_ASSET_BASE_URL}iccs/`,
        wasmUrl: `${PDF_ASSET_BASE_URL}wasm/`,
        enableXfa: true,
      });
      pendingTask = task;
      setIsLoading(true);
      task.onProgress = (progress) => {
        if (!closed) setLoadProgress(progress);
      };
      task.onPassword = (updatePassword, reason) => {
        if (closed) return;
        passwordCallbackRef.current = updatePassword;
        setPasswordRequest(reason === PasswordResponses.INCORRECT_PASSWORD ? "incorrect" : "needed");
      };
      const document = await task.promise;
      if (closed) return;
      if (document.isPureXfa)
        throw new Error("This PDF uses a pure XFA form that the embedded viewer cannot display safely.");
      const annotations = snapshot?.annotations ?? [];
      const source = createHighlightLayer(document, annotations);
      callbacks.current.onAdopt({
        document,
        sourceRevision,
        isRefresh,
        annotations,
        version: snapshot?.version ?? null,
        annotationError,
      });
      const previous = displayedTaskRef.current;
      displayedTaskRef.current = { path, task };
      pendingTask = null;
      setPdfSource(source);
      finish();
      if (previous?.task !== task) void previous?.task.destroy();
    };
    void load().catch((error) => {
      if (closed) return;
      finish();
      setLoadError(errorMessage(error));
      destroyPending();
    });
    return () => {
      closed = true;
      passwordCallbackRef.current?.(new Error("PDF viewer closed"));
      passwordCallbackRef.current = null;
      destroyPending();
    };
  }, [path, sourceRevision]);

  const getPage = useCallback(
    (pageNumber: number) => {
      if (!pdfSource) return Promise.reject(new Error("PDF is not loaded"));
      const cached = pageCache.get(pageNumber);
      if (cached) {
        pageCache.delete(pageNumber);
        pageCache.set(pageNumber, cached);
        return cached;
      }
      const request = pdfSource.getPage(pageNumber);
      pageCache.set(pageNumber, request);
      while (pageCache.size > MAX_CACHED_PAGES) {
        const oldestPageNumber = pageCache.keys().next().value as number | undefined;
        if (oldestPageNumber === undefined) break;
        pageCache.delete(oldestPageNumber);
      }
      void request.catch(() => {
        if (pageCache.get(pageNumber) === request) pageCache.delete(pageNumber);
      });
      return request;
    },
    [pdfSource, pageCache],
  );

  const evictPage = useCallback((pageNumber: number) => pageCache.delete(pageNumber), [pageCache]);

  const getTextContent = useCallback(
    (pageNumber: number) => {
      const cached = textCache.get(pageNumber);
      if (cached) return cached;
      const request = getPage(pageNumber).then((page) => page.getTextContent({ includeMarkedContent: true }));
      textCache.set(pageNumber, request);
      void request.then(
        () => {
          if (textCache.get(pageNumber) === request) textCache.delete(pageNumber);
        },
        () => {
          if (textCache.get(pageNumber) === request) textCache.delete(pageNumber);
        },
      );
      return request;
    },
    [getPage, textCache],
  );

  useEffect(() => {
    let cancelled = false;
    if (!pdfDocument || typeof pdfDocument.getOutline !== "function") {
      setOutline([]);
      return;
    }
    void pdfDocument
      .getOutline()
      .then((items) => {
        if (!cancelled) setOutline(flattenPdfOutline((items ?? []) as PdfOutlineNode[]).slice(0, 500));
      })
      .catch(() => {
        if (!cancelled) setOutline([]);
      });
    return () => {
      cancelled = true;
    };
  }, [pdfDocument]);

  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    if (!password || !passwordCallbackRef.current) return;
    const callback = passwordCallbackRef.current;
    passwordCallbackRef.current = null;
    setPasswordRequest(null);
    callback(password);
    setPassword("");
  };

  return {
    pdfSource,
    pdfDocument,
    geometryClient,
    outline,
    isLoading,
    loadProgress,
    loadError,
    setLoadError,
    passwordRequest,
    password,
    setPassword,
    submitPassword,
    getPage,
    getTextContent,
    evictPage,
  };
}
