import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { usePdfDocument } from "./usePdfDocument";
import type { usePdfViewport } from "./usePdfViewport";
import type { usePdfAnnotations } from "./usePdfAnnotations";
import type { PdfLinkAnnotation, PdfOutlineEntry } from "./pdfViewerTypes";
import { usePdfSearch } from "./usePdfSearch";
import { normalizePdfSearchQuery, type PdfItemMatchRange } from "./pdfSearch";
import {
  PDF_DEEP_LINK_EVENT,
  claimPdfDeepLink,
  finishPdfDeepLink,
  type PdfNavigationRequest,
} from "@renderer/shared/pdfDeepLink";
import { resolvePdfTextSelectionRanges, type PdfTextSelection } from "@renderer/shared/pdfReference";
import { selectionKey } from "./pdfReferenceKeys";
import { revealPdfFragment } from "./pdfViewport";
import { pdfTextBoundary, textItemsFromContent } from "./pdfTextLayer";

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
type DocumentAccess = Pick<ReturnType<typeof usePdfDocument>, "getPage" | "getTextContent" | "evictPage">;
type ViewportAccess = Pick<
  ReturnType<typeof usePdfViewport>,
  | "viewportRef"
  | "pageElementsRef"
  | "cancelRestoration"
  | "getCurrentPage"
  | "scrollToPage"
  | "selectPage"
  | "recordPageSize"
  | "includePage"
  | "isPagePositionReady"
>;
interface Options {
  documentAccess: DocumentAccess;
  viewport: ViewportAccess;
  path: string;
  readerId?: string;
  sourceRevision: string;
  document: PDFDocumentProxy | null;
  viewerRef: RefObject<HTMLElement | null>;
  annotations: ReturnType<typeof usePdfAnnotations>["marks"];
  citedKeys: ReadonlyMap<string, unknown>;
  notifyError: (title: string, message: string) => void;
}

const pdfFragmentRect = (page: HTMLElement, ranges: readonly PdfItemMatchRange[]) => {
  for (const item of ranges) {
    const span = page.querySelector<HTMLElement>(`.pdf-page-text [data-pdf-text-item-index="${item.itemIndex}"]`);
    if (!span) continue;
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let node: Node | null;
    while ((node = walker.nextNode())) nodes.push(node as Text);
    const start = pdfTextBoundary(nodes, item.start);
    const end = pdfTextBoundary(nodes, item.end);
    if (!start || !end) continue;
    const range = document.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const rect =
      typeof range.getClientRects === "function"
        ? Array.from(range.getClientRects()).find((candidate) => candidate.width > 0 && candidate.height > 0)
        : undefined;
    range.detach();
    if (rect) return rect;
  }
  return undefined;
};

export function usePdfNavigation(options: Options) {
  const {
    path,
    readerId,
    sourceRevision,
    document: pdfDocument,
    viewerRef,
    viewport,
    documentAccess,
    annotations: embeddedAnnotations,
    notifyError,
  } = options;
  const { viewportRef, pageElementsRef, cancelRestoration, scrollToPage, selectPage, recordPageSize, includePage } =
    viewport;
  const { getPage, getTextContent, evictPage } = documentAccess;
  const committed = useRef(options);
  const currentFileRef = useRef({ path, readerId });
  const interactionOwnerRef = useRef(sourceRevision);
  const adoptedDocumentRef = useRef(pdfDocument);
  const loadedSourceRevisionRef = useRef<string | null>(null);
  const intentRef = useRef(0);
  const searchPermission = useRef(false);
  const lastScrolledResultRef = useRef("");
  const requestOwnerRef = useRef(crypto.randomUUID());
  const navigationSubscriptionRef = useRef(0);
  const [query, updateQuery] = useState("");
  const queryRef = useRef("");
  const [linkedAnnotation, setLinkedAnnotation] = useState<{ page: number; annotationId: string } | null>(null);
  const [linkedSelection, setLinkedSelection] = useState<{
    page: number;
    key: string;
    selection: PdfTextSelection;
  } | null>(null);
  const [navigationRequest, setNavigationRequest] = useState<PdfNavigationRequest | null>(null);
  const latestNavigationRef = useRef<PdfNavigationRequest | null>(null);
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [navigationAttempt, setNavigationAttempt] = useState(0);
  const [slowRequest, setSlowRequest] = useState<number>();
  const pendingFragmentRef = useRef<{
    owner: string;
    page: number;
    resultKey: string;
    ranges: readonly PdfItemMatchRange[];
    annotationId?: string;
  } | null>(null);
  const cancelPendingReveal = useCallback(() => {
    pendingFragmentRef.current = null;
  }, []);
  const retireIntent = useCallback(() => {
    intentRef.current += 1;
    searchPermission.current = false;
    pendingFragmentRef.current = null;
  }, []);
  const clearNavigation = useCallback(() => {
    latestNavigationRef.current = null;
    setNavigationRequest(null);
    setNavigationError(null);
  }, []);
  const captureIntent = useCallback((document: PDFDocumentProxy | null) => {
    const owner = currentFileRef.current;
    const intent = intentRef.current;
    return () =>
      currentFileRef.current === owner && adoptedDocumentRef.current === document && intentRef.current === intent;
  }, []);
  const cancelManualNavigation = useCallback(() => {
    retireIntent();
    committed.current.viewport.cancelRestoration();
    const request = latestNavigationRef.current;
    if (request) finishPdfDeepLink(request);
    clearNavigation();
  }, [clearNavigation, retireIntent]);
  useLayoutEffect(() => {
    committed.current = options;
    if (currentFileRef.current.path !== path || currentFileRef.current.readerId !== readerId) {
      currentFileRef.current = { path, readerId };
      retireIntent();
    }
    if (interactionOwnerRef.current !== sourceRevision) {
      interactionOwnerRef.current = sourceRevision;
      retireIntent();
      setLinkedSelection(null);
      setLinkedAnnotation(null);
    }
  });
  useLayoutEffect(
    () => () => {
      retireIntent();
    },
    [retireIntent],
  );
  const reset = useCallback(() => {
    retireIntent();
    adoptedDocumentRef.current = null;
    loadedSourceRevisionRef.current = null;
    queryRef.current = "";
    updateQuery("");
    lastScrolledResultRef.current = "";
  }, [retireIntent]);
  const adopt = useCallback(
    (document: PDFDocumentProxy, revision: string) => {
      retireIntent();
      adoptedDocumentRef.current = document;
      loadedSourceRevisionRef.current = revision;
    },
    [retireIntent],
  );
  const hasExplicitNavigation = useCallback(() => Boolean(latestNavigationRef.current), []);
  useEffect(() => {
    if (!navigationRequest) return;
    const timer = window.setTimeout(() => setSlowRequest(navigationRequest.requestId), 200);
    return () => window.clearTimeout(timer);
  }, [navigationRequest]);
  useEffect(() => {
    if (!linkedAnnotation) return;
    const timer = window.setTimeout(() => setLinkedAnnotation(null), 1800);
    return () => window.clearTimeout(timer);
  }, [linkedAnnotation]);
  useEffect(() => {
    if (!linkedSelection) return;
    if (options.citedKeys.has(linkedSelection.key)) {
      setLinkedSelection(null);
      return;
    }
    const timer = window.setTimeout(() => setLinkedSelection(null), 2400);
    return () => window.clearTimeout(timer);
  }, [linkedSelection, options.citedKeys]);
  const revealPendingFragment = useCallback((pageNumber?: number, geometryReady = false) => {
    const pending = pendingFragmentRef.current;
    const { viewportRef, pageElementsRef } = committed.current.viewport;
    const viewport = viewportRef.current;
    if (
      !pending ||
      !committed.current.viewport.isPagePositionReady() ||
      !viewport ||
      pending.owner !== interactionOwnerRef.current ||
      (pageNumber !== undefined && pageNumber !== pending.page)
    )
      return;
    const page = pageElementsRef.current.get(pending.page);
    if (!page) return;
    const marks = page.querySelectorAll<HTMLElement>(".pdf-search-highlight");
    const fragments = Array.from(marks).filter(
      (candidate) =>
        (pending.annotationId
          ? candidate.dataset.annotationId === pending.annotationId
          : candidate.dataset.searchResultKey?.split(" ").includes(pending.resultKey)) &&
        !candidate.closest("[data-pdf-highlight-staging]"),
    );
    const bounds = fragments[0]?.getBoundingClientRect();
    const rect =
      bounds && bounds.width > 0 && bounds.height > 0
        ? bounds
        : geometryReady
          ? pdfFragmentRect(page, pending.ranges)
          : undefined;
    if (!rect) return;
    pendingFragmentRef.current = null;
    revealPdfFragment(viewport, rect);
    if (pending.resultKey.startsWith("linked-reference-")) {
      const outline = "2px solid var(--color-blue-700)";
      for (const fragment of fragments) fragment.animate?.([{ outline }, { outline }], { duration: 1800 });
    }
  }, []);

  useLayoutEffect(() => {
    revealPendingFragment();
  });

  useEffect(() => {
    const subscription = ++navigationSubscriptionRef.current;
    const accept = () => {
      const request = claimPdfDeepLink(path, readerId, requestOwnerRef.current);
      if (!request || latestNavigationRef.current?.requestId === request.requestId) return;
      cancelManualNavigation();
      latestNavigationRef.current = request;
      setNavigationRequest(request);
      setNavigationError(null);
    };
    accept();
    window.addEventListener(PDF_DEEP_LINK_EVENT, accept);
    return () => {
      window.removeEventListener(PDF_DEEP_LINK_EVENT, accept);
      const current = latestNavigationRef.current;
      if (current?.path === path)
        queueMicrotask(() => {
          // React may replay setup immediately; only a real dismissal abandons its pending destination.
          if (
            navigationSubscriptionRef.current === subscription ||
            currentFileRef.current.path !== path ||
            currentFileRef.current.readerId !== readerId
          )
            finishPdfDeepLink(current);
        });
      clearNavigation();
    };
  }, [path, readerId, cancelManualNavigation, clearNavigation]);

  const followDestination = useCallback(
    async (dest: PdfLinkAnnotation["dest"], behavior: ScrollBehavior, title: string) => {
      const { document: pdfDocument, viewport, notifyError } = committed.current;
      if (!pdfDocument || !dest) return;
      const ownsIntent = captureIntent(pdfDocument);
      const current = () => viewerRef.current !== null && ownsIntent();
      try {
        const destination = typeof dest === "string" ? await pdfDocument.getDestination(dest) : dest;
        if (!current() || !Array.isArray(destination) || !destination.length) return;
        const target = destination[0];
        const pageIndex =
          typeof target === "number"
            ? target
            : await pdfDocument.getPageIndex(target as Parameters<typeof pdfDocument.getPageIndex>[0]);
        if (current()) viewport.scrollToPage(pageIndex + 1, behavior);
      } catch (error) {
        if (current()) notifyError(title, errorMessage(error));
      }
    },
    [captureIntent, viewerRef],
  );

  const activatePdfLink = useCallback(
    (annotation: PdfLinkAnnotation) => {
      cancelManualNavigation();
      const { document: pdfDocument, viewport, notifyError } = committed.current;
      const ownsIntent = captureIntent(pdfDocument);
      const current = () => viewerRef.current !== null && ownsIntent();
      const url = annotation.url ?? annotation.unsafeUrl;
      if (url) {
        void window.api
          .openExternalLink(url)
          .then((result) => {
            if (current() && !result.success)
              notifyError("Could not open PDF link", "The link was rejected or could not be opened.");
          })
          .catch((error) => {
            if (current()) notifyError("Could not open PDF link", errorMessage(error));
          });
        return;
      }
      if (!pdfDocument) return;
      if (annotation.action) {
        const actionPage =
          annotation.action === "FirstPage"
            ? 1
            : annotation.action === "LastPage"
              ? pdfDocument.numPages
              : annotation.action === "NextPage"
                ? Math.min(pdfDocument.numPages, viewport.getCurrentPage() + 1)
                : annotation.action === "PrevPage"
                  ? Math.max(1, viewport.getCurrentPage() - 1)
                  : null;
        if (actionPage) viewport.scrollToPage(actionPage);
        return;
      }
      void followDestination(annotation.dest, "auto", "Could not follow PDF link");
    },
    [cancelManualNavigation, captureIntent, followDestination, viewerRef],
  );

  const activateOutlineEntry = useCallback(
    (entry: PdfOutlineEntry) => {
      cancelManualNavigation();
      void followDestination(entry.dest, "smooth", "Could not open outline item");
    },
    [cancelManualNavigation, followDestination],
  );

  useEffect(() => {
    const request = navigationRequest;
    if (!request || request.path !== path || !pdfDocument || loadedSourceRevisionRef.current !== sourceRevision) return;
    const ownsIntent = captureIntent(pdfDocument);
    let cancelled = false;
    let frame = 0;
    const current = () =>
      !cancelled &&
      ownsIntent() &&
      interactionOwnerRef.current === sourceRevision &&
      latestNavigationRef.current?.requestId === request.requestId;
    const complete = () => {
      if (!current()) return;
      finishPdfDeepLink(request);
      clearNavigation();
    };
    const annotationMatches = request.annotationId
      ? embeddedAnnotations.filter(
          (candidate) => candidate.annotationId === request.annotationId && candidate.page === request.page,
        )
      : [];
    const annotation = annotationMatches.length === 1 ? annotationMatches[0] : undefined;
    const targetPage = Math.min(pdfDocument.numPages, Math.max(1, request.page));
    if (targetPage !== request.page)
      notifyError("PDF page unavailable", `Page ${request.page} does not exist. Opened page ${targetPage}.`);
    // Explicit destinations supersede restoration, even when loading finishes later.
    cancelRestoration();
    const rangeKey =
      request.selection && targetPage === request.page ? selectionKey(targetPage, request.selection) : undefined;
    setLinkedSelection((previous) => (previous?.key === rangeKey ? previous : null));
    if (!annotation) setLinkedAnnotation(null);
    if (targetPage === request.page && ((request.annotationId && !annotation) || request.invalidAnnotation))
      notifyError("PDF highlight unavailable", `Opened page ${targetPage}. The saved highlight is missing or invalid.`);
    void getPage(targetPage)
      .then(async (page) => {
        if (!current()) return;
        const size = page.getViewport({ scale: 1 });
        recordPageSize(targetPage, { width: size.width, height: size.height });
        includePage(targetPage);
        let selectionRanges: PdfItemMatchRange[] | null = null;
        if (request.invalidSelection)
          notifyError("PDF selection unavailable", "The link contains an invalid text range.");
        if (request.selection && targetPage === request.page) {
          try {
            const content = await getTextContent(targetPage);
            if (!current()) return;
            const resolved = resolvePdfTextSelectionRanges(request.selection, textItemsFromContent(content));
            if (resolved) selectionRanges = resolved.ranges;
            else notifyError("PDF selection unavailable", "The linked text range no longer exists on this page.");
          } catch (error) {
            if (!current()) return;
            notifyError("PDF selection unavailable", errorMessage(error));
          }
        }
        const navigate = () => {
          if (!current()) return;
          const viewport = viewportRef.current;
          const target = pageElementsRef.current.get(targetPage);
          if (!viewport || !target) return;
          if (annotation || (selectionRanges && rangeKey)) {
            selectPage(targetPage);
            if (annotation) setLinkedAnnotation({ page: targetPage, annotationId: annotation.annotationId });
            else if (rangeKey && request.selection && !committed.current.citedKeys.has(rangeKey))
              setLinkedSelection({ page: targetPage, key: rangeKey, selection: request.selection });
            pendingFragmentRef.current = {
              owner: sourceRevision,
              page: targetPage,
              resultKey: rangeKey ?? "",
              ranges: selectionRanges ?? [],
              annotationId: annotation?.annotationId,
            };
            revealPendingFragment();
            // An unrendered page may need to enter the viewport before its text layer is available.
            if (pendingFragmentRef.current) {
              const bounds = viewport.getBoundingClientRect();
              const pageBounds = target.getBoundingClientRect();
              if (pageBounds.bottom <= bounds.top || pageBounds.top >= bounds.bottom)
                scrollToPage(targetPage, "auto", false);
            }
          } else scrollToPage(targetPage);
          complete();
        };
        frame = window.requestAnimationFrame(navigate);
      })
      .catch((error) => {
        if (current()) setNavigationError(`The linked page could not be opened: ${errorMessage(error)}`);
      });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
    };
  }, [
    captureIntent,
    clearNavigation,
    path,
    embeddedAnnotations,
    getPage,
    getTextContent,
    navigationAttempt,
    navigationRequest,
    notifyError,
    pdfDocument,
    recordPageSize,
    includePage,
    revealPendingFragment,
    scrollToPage,
    selectPage,
    sourceRevision,
  ]);

  const search = usePdfSearch({ path, document: pdfDocument, getTextContent, query });
  const { indexedPages, searchResults, activeResultKey, setActiveResultKey, activeResultIndex, pageHighlights } =
    search;
  const setQuery = useCallback(
    (value: string) => {
      const normalized = normalizePdfSearchQuery(value);
      if (normalized !== normalizePdfSearchQuery(queryRef.current)) {
        if (normalized) cancelManualNavigation();
        else {
          searchPermission.current = false;
          const pending = pendingFragmentRef.current;
          if (pending && !pending.annotationId && !pending.resultKey.startsWith("linked-reference-"))
            pendingFragmentRef.current = null;
        }
        searchPermission.current = Boolean(normalized);
        lastScrolledResultRef.current = "";
      }
      queryRef.current = value;
      updateQuery(value);
    },
    [cancelManualNavigation],
  );
  const revealResult = useCallback(
    (result: (typeof searchResults)[number]) => {
      const { viewport, sourceRevision } = committed.current;
      lastScrolledResultRef.current = result.key;
      viewport.scrollToPage(result.pageNumber, "auto", false);
      pendingFragmentRef.current = {
        owner: sourceRevision,
        page: result.pageNumber,
        resultKey: result.key,
        ranges: result.itemRanges,
      };
      revealPendingFragment();
    },
    [revealPendingFragment],
  );
  useEffect(() => {
    const result = searchResults.find((result) => result.key === activeResultKey);
    if (!searchPermission.current || !result || lastScrolledResultRef.current === result.key) return;
    revealResult(result);
  }, [activeResultKey, searchResults, revealResult]);
  const moveSearchResult = (direction: 1 | -1) => {
    if (!searchResults.length) return;
    cancelManualNavigation();
    const nextIndex = (activeResultIndex + direction + searchResults.length) % searchResults.length;
    const result = searchResults[nextIndex];
    setActiveResultKey(result.key);
    revealResult(result);
  };
  const dismissNavigation = cancelManualNavigation;
  const retryNavigation = () => {
    const request = latestNavigationRef.current;
    const document = committed.current.document;
    if (!request || !document) return;
    retireIntent();
    evictPage(Math.min(document.numPages, request.page));
    setNavigationError(null);
    setNavigationAttempt((attempt) => attempt + 1);
  };
  return {
    query,
    setQuery,
    linkedAnnotation,
    linkedSelection,
    indexedPages,
    searchResults,
    activeResultIndex,
    pageHighlights,
    activeResult: searchResults[activeResultIndex],
    navigationRequest,
    navigationError,
    navigationAttempt,
    slowRequest,
    cancelPendingReveal,
    cancelManualNavigation,
    revealPendingFragment,
    activatePdfLink,
    activateOutlineEntry,
    moveSearchResult,
    dismissNavigation,
    retryNavigation,
    reset,
    adopt,
    hasExplicitNavigation,
  };
}
