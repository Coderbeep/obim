import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { PdfViewportAnchor, PdfViewPosition } from "@renderer/store/workspaceViewStateStore";
import { pdfFitScale, pdfPageCandidates, type PdfPageSize as PageSize } from "./pdfViewport";
import type { PdfRestoration } from "./usePdfReadingPosition";

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
const ZOOM_STEP = 1.15;
const PAGE_TRACK_INTERVAL_MS = 80;

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
const normalizePageNumber = (page: number | undefined) =>
  typeof page === "number" && Number.isInteger(page) && page > 0 ? page : 1;
const clampUnit = (value: number) => Math.min(1, Math.max(0, value));
export const almostEqual = (left: number, right: number) => Math.abs(left - right) < 0.001;
const spreadPageNumbers = (pageNumber: number, pageCount: number, spreadMode: PdfViewPosition["spreadMode"]) => {
  if (spreadMode === "none" || pageCount <= 1) return [pageNumber];
  if (spreadMode === "even" && pageNumber === 1) return [1];
  const firstPage =
    spreadMode === "odd"
      ? pageNumber % 2 === 1
        ? pageNumber
        : pageNumber - 1
      : pageNumber % 2 === 0
        ? pageNumber
        : pageNumber - 1;
  return [firstPage, firstPage + 1].filter((candidate) => candidate >= 1 && candidate <= pageCount);
};

interface Options {
  path: string;
  document: PDFDocumentProxy | null;
  getPage: (page: number) => Promise<PDFPageProxy>;
  restoration: PdfRestoration;
  scheduleCapture: () => void;
  invalidatePicker: () => void;
  hasExplicitNavigation: () => boolean;
}
export const usePdfViewport = ({
  path,
  document: pdfDocument,
  getPage,
  restoration,
  scheduleCapture: schedulePositionCapture,
  invalidatePicker: invalidate,
  hasExplicitNavigation: hasNavigation,
}: Options) => {
  const { restoredPage, restoredView, savedPosition, initialPage } = restoration;
  const callbacks = useRef({ invalidate, hasNavigation });
  useLayoutEffect(() => {
    callbacks.current = { invalidate, hasNavigation };
  });
  const invalidatePicker = useCallback(() => callbacks.current.invalidate(), []);
  const hasExplicitNavigation = useCallback(() => callbacks.current.hasNavigation(), []);
  const initialPageByFileRef = useRef({
    filePath: path,
    page: normalizePageNumber(restoredPage),
  });
  useLayoutEffect(() => {
    if (initialPageByFileRef.current.filePath !== path) {
      initialPageByFileRef.current = {
        filePath: path,
        page: normalizePageNumber(restoredPage),
      };
    }
  }, [path, restoredPage]);
  const requestedInitialPage =
    initialPageByFileRef.current.filePath === path
      ? initialPageByFileRef.current.page
      : normalizePageNumber(restoredPage);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const pageSizesRef = useRef(new Map<number, PageSize>());
  const requestedInitialScale = clampScale(restoredView?.scale ?? 1);
  const scaleRef = useRef(requestedInitialScale);
  const currentPageRef = useRef(requestedInitialPage);
  const initialPageAppliedRef = useRef(false);
  const pendingZoomAnchorRef = useRef<PdfViewportAnchor | null>(null);
  const pendingPageRef = useRef<{
    page: number;
    pages: number[];
    fit: boolean;
    behavior: ScrollBehavior;
    ready: boolean;
    scrollTop: number;
    scrollLeft: number;
  } | null>(null);
  const [pageRequestRevision, setPageRequestRevision] = useState(0);
  const pageTrackingTimerRef = useRef(0);
  const pageElementsRef = useRef(new Map<number, HTMLElement>());
  const pageObserverRef = useRef<IntersectionObserver | null>(null);
  const [restorableDocument, setRestorableDocument] = useState<PDFDocumentProxy | null>(null);
  const [firstPageSize, setFirstPageSize] = useState<PageSize>({ width: 612, height: 792 });
  const [pageSizesRevision, setPageSizesRevision] = useState(0);
  const [zoomMode, setZoomMode] = useState<PdfViewPosition["zoomMode"]>(restoredView?.zoomMode ?? "width");
  const [spreadMode, setSpreadMode] = useState<PdfViewPosition["spreadMode"]>(restoredView?.spreadMode ?? "none");
  const [scale, setScale] = useState(requestedInitialScale);
  const [currentPage, setCurrentPage] = useState(requestedInitialPage);
  const committedGeometry = useRef({ page: currentPage, scale });
  useLayoutEffect(() => {
    committedGeometry.current = { page: currentPage, scale };
  });
  const [pageField, setPageField] = useState(String(requestedInitialPage));
  const [nearPageNumbers, setNearPageNumbers] = useState<Set<number>>(() => new Set());
  const publishCurrentPage = useCallback((page: number) => {
    currentPageRef.current = page;
    setCurrentPage(page);
    setPageField(String(page));
  }, []);
  const readViewportAnchor = useCallback((localX?: number, localY?: number) => {
    const viewport = viewportRef.current;
    if (!viewport || !viewport.clientWidth || !viewport.clientHeight) return;
    const anchorX = localX ?? viewport.clientWidth / 2;
    const anchorY = localY ?? viewport.clientHeight / 2;
    const bounds = viewport.getBoundingClientRect();
    const clientX = bounds.left + anchorX;
    const clientY = bounds.top + anchorY;
    const pointedElement =
      typeof document.elementFromPoint === "function" ? document.elementFromPoint(clientX, clientY) : null;
    let anchorPage = pointedElement?.closest<HTMLElement>("[data-page-number]") ?? null;
    if (anchorPage && !pagesRef.current?.contains(anchorPage)) anchorPage = null;

    if (!anchorPage) {
      const pages = pagesRef.current?.children;
      if (pages?.length) {
        const contentY = viewport.scrollTop + anchorY;
        let nearestDistance = Number.POSITIVE_INFINITY;
        for (const candidate of pdfPageCandidates(pages, contentY)) {
          const candidateBounds = candidate.getBoundingClientRect();
          const deltaX = Math.max(candidateBounds.left - clientX, 0, clientX - candidateBounds.right);
          const deltaY = Math.max(candidateBounds.top - clientY, 0, clientY - candidateBounds.bottom);
          const distance = deltaX * deltaX + deltaY * deltaY;
          if (distance < nearestDistance) {
            nearestDistance = distance;
            anchorPage = candidate;
          }
        }
      }
    }

    anchorPage ??=
      pagesRef.current?.querySelector<HTMLElement>(`[data-page-number="${currentPageRef.current}"]`) ?? null;
    if (!anchorPage) return;
    const pageBounds = anchorPage.getBoundingClientRect();
    const pageWidth = Math.max(1, pageBounds.width || anchorPage.offsetWidth);
    const pageHeight = Math.max(1, pageBounds.height || anchorPage.offsetHeight);
    const pageLeft = pageBounds.width ? pageBounds.left : bounds.left + anchorPage.offsetLeft - viewport.scrollLeft;
    const pageTop = pageBounds.height ? pageBounds.top : bounds.top + anchorPage.offsetTop - viewport.scrollTop;
    return {
      pageNumber: Number(anchorPage.dataset.pageNumber),
      pageX: (clientX - pageLeft) / pageWidth,
      pageY: (clientY - pageTop) / pageHeight,
      localX: anchorX,
      localY: anchorY,
    };
  }, []);

  const captureZoomAnchor = useCallback(
    (localX?: number, localY?: number) => {
      if (!initialPageAppliedRef.current) return;
      const anchor = readViewportAnchor(localX, localY);
      pendingZoomAnchorRef.current = anchor
        ? { ...anchor, pageX: clampUnit(anchor.pageX), pageY: clampUnit(anchor.pageY) }
        : null;
    },
    [readViewportAnchor],
  );

  const committedPath = useRef(path);
  useLayoutEffect(() => {
    if (committedPath.current !== path) {
      initialPageAppliedRef.current = false;
      committedPath.current = path;
      pendingZoomAnchorRef.current = null;
      pendingPageRef.current = null;
      setRestorableDocument(null);
      setZoomMode(restoredView?.zoomMode ?? "width");
      setSpreadMode(restoredView?.spreadMode ?? "none");
      previousSpreadModeRef.current = restoredView?.spreadMode ?? "none";
      scaleRef.current = requestedInitialScale;
      setScale(requestedInitialScale);
    }
    currentPageRef.current = currentPage;
  }, [path, currentPage, requestedInitialScale, restoredView]);
  const readPosition = (): PdfViewPosition | undefined => {
    if (committedPath.current !== path || !initialPageAppliedRef.current) return;
    const anchor = readViewportAnchor();
    return anchor
      ? { kind: "pdf", page: currentPageRef.current, anchor, scale: scaleRef.current, zoomMode, spreadMode }
      : undefined;
  };
  useEffect(() => {
    schedulePositionCapture();
  }, [currentPage, scale, spreadMode, zoomMode, schedulePositionCapture]);
  const resetViewport = () => {
    initialPageAppliedRef.current = false;
    pendingZoomAnchorRef.current = null;
    pendingPageRef.current = null;
    setRestorableDocument(null);
    pageSizesRef.current.clear();
    setPageSizesRevision((revision) => revision + 1);
  };
  const adoptViewport = (document: PDFDocumentProxy, isRefresh: boolean) => {
    if (pendingPageRef.current) pendingZoomAnchorRef.current = null;
    pendingPageRef.current = null;
    const page = Math.min(document.numPages, isRefresh ? currentPageRef.current : requestedInitialPage);
    publishCurrentPage(page);
  };
  const getCurrentPage = useCallback(() => currentPageRef.current, []);
  const includePage = useCallback((page: number) => setNearPageNumbers((pages) => new Set([...pages, page])), []);
  useEffect(() => {
    if (!pdfDocument) return;
    let cancelled = false;
    const pageNumbers = [...new Set([1, Math.min(requestedInitialPage, pdfDocument.numPages)])];
    const rememberSize = (number: number, page: PDFPageProxy) => {
      if (cancelled) return;
      if (initialPageAppliedRef.current && !pendingZoomAnchorRef.current)
        pendingZoomAnchorRef.current = readViewportAnchor() ?? null;
      const viewport = page.getViewport({ scale: 1 });
      const size = { width: viewport.width, height: viewport.height };
      pageSizesRef.current.set(number, size);
      if (number === 1) setFirstPageSize(size);
      setPageSizesRevision((revision) => revision + 1);
    };
    const ready = () => {
      if (!cancelled) setRestorableDocument(pdfDocument);
    };
    void Promise.all(pageNumbers.map((number) => getPage(number).then((page) => rememberSize(number, page)))).then(
      ready,
      ready,
    );
    return () => {
      cancelled = true;
    };
  }, [getPage, pdfDocument, requestedInitialPage, readViewportAnchor]);

  const recordPageSize = useCallback(
    (pageNumber: number, size: PageSize) => {
      const previous = pageSizesRef.current.get(pageNumber);
      if (previous && almostEqual(previous.width, size.width) && almostEqual(previous.height, size.height)) return;
      if (initialPageAppliedRef.current && !pendingZoomAnchorRef.current)
        pendingZoomAnchorRef.current = readViewportAnchor() ?? null;
      pageSizesRef.current.set(pageNumber, size);
      setPageSizesRevision((revision) => revision + 1);
    },
    [readViewportAnchor],
  );

  const registerPageElement = useCallback((pageNumber: number, element: HTMLElement | null) => {
    const previous = pageElementsRef.current.get(pageNumber);
    if (previous && previous !== element) pageObserverRef.current?.unobserve(previous);
    if (!element) {
      pageElementsRef.current.delete(pageNumber);
      return;
    }
    pageElementsRef.current.set(pageNumber, element);
    pageObserverRef.current?.observe(element);
  }, []);

  useEffect(() => {
    if (!pdfDocument) {
      setNearPageNumbers(new Set());
      return;
    }
    if (typeof IntersectionObserver === "undefined") {
      setNearPageNumbers(new Set(Array.from({ length: pdfDocument.numPages }, (_, index) => index + 1)));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (pageObserverRef.current !== observer) return;
        setNearPageNumbers((current) => {
          if (pageObserverRef.current !== observer) return current;
          let next = current;
          for (const entry of entries) {
            const pageNumber = Number((entry.target as HTMLElement).dataset.pageNumber);
            if (
              !pageNumber ||
              pageElementsRef.current.get(pageNumber) !== entry.target ||
              next.has(pageNumber) === entry.isIntersecting
            )
              continue;
            if (next === current) next = new Set(current);
            if (entry.isIntersecting) next.add(pageNumber);
            else next.delete(pageNumber);
          }
          return next;
        });
      },
      { root: viewportRef.current, rootMargin: "900px 0px" },
    );
    pageObserverRef.current = observer;
    pageElementsRef.current.forEach((element) => observer.observe(element));
    return () => {
      if (pageObserverRef.current === observer) pageObserverRef.current = null;
      observer.disconnect();
    };
  }, [pdfDocument]);

  const recomputeFitScale = useCallback(
    (mode: Exclude<PdfViewPosition["zoomMode"], "custom">) => {
      const viewport = viewportRef.current;
      if (!viewport || (pendingPageRef.current && !pendingPageRef.current.ready)) return;
      const pageCount = pdfDocument?.numPages ?? 0;
      const pageNumbers = spreadPageNumbers(currentPage, pageCount, spreadMode);
      const pageSizes = pageNumbers.map((pageNumber) => pageSizesRef.current.get(pageNumber) ?? firstPageSize);
      const nextScale = pdfFitScale(
        mode,
        { width: viewport.clientWidth, height: viewport.clientHeight },
        pageSizes,
        firstPageSize,
      );
      const clamped = clampScale(nextScale);
      if (!almostEqual(scaleRef.current, clamped) && !pendingZoomAnchorRef.current) captureZoomAnchor();
      scaleRef.current = clamped;
      setScale((current) => (almostEqual(current, clamped) ? current : clamped));
    },
    [
      captureZoomAnchor,
      currentPage,
      firstPageSize,
      pageSizesRevision,
      pageRequestRevision,
      pdfDocument?.numPages,
      spreadMode,
    ],
  );

  useLayoutEffect(() => {
    if (!pdfDocument || !viewportRef.current) return;
    let active = true;
    const recomputeAfterResize = () => {
      if (!active || document.body.classList.contains("pane-resizing") || zoomMode === "custom") return;
      recomputeFitScale(zoomMode);
    };
    recomputeAfterResize();
    // Sidebar transitions report a new size on every frame. Keep the existing
    // canvas during that motion and rasterize once the viewport has settled.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleFitAfterResize = () => {
      if (!active) return;
      invalidatePicker();
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(recomputeAfterResize, 100);
    };
    const viewport = viewportRef.current;
    let width = viewport.clientWidth,
      height = viewport.clientHeight;
    const observer = new ResizeObserver(() => {
      if (width === viewport.clientWidth && height === viewport.clientHeight) return;
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      scheduleFitAfterResize();
    });
    observer.observe(viewportRef.current);
    window.addEventListener("resize", scheduleFitAfterResize);
    return () => {
      active = false;
      clearTimeout(resizeTimer);
      observer.disconnect();
      window.removeEventListener("resize", scheduleFitAfterResize);
    };
  }, [invalidatePicker, pdfDocument, recomputeFitScale, zoomMode]);

  const applyViewportAnchor = useCallback((anchor: NonNullable<typeof pendingZoomAnchorRef.current>) => {
    const viewport = viewportRef.current;
    if (!anchor || !viewport) return;
    const page = pagesRef.current?.querySelector<HTMLElement>(`[data-page-number="${anchor.pageNumber}"]`);
    if (!page) return;
    const viewportBounds = viewport.getBoundingClientRect();
    const pageBounds = page.getBoundingClientRect();
    if (pageBounds.width && pageBounds.height) {
      viewport.scrollLeft += pageBounds.left + pageBounds.width * anchor.pageX - viewportBounds.left - anchor.localX;
      viewport.scrollTop += pageBounds.top + pageBounds.height * anchor.pageY - viewportBounds.top - anchor.localY;
    } else {
      viewport.scrollLeft = page.offsetLeft + page.offsetWidth * anchor.pageX - anchor.localX;
      viewport.scrollTop = page.offsetTop + page.offsetHeight * anchor.pageY - anchor.localY;
    }
  }, []);

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    if (
      !anchor ||
      !almostEqual(scale, scaleRef.current) ||
      (pendingPageRef.current && (!pendingPageRef.current.ready || currentPage !== pendingPageRef.current.page))
    )
      return;
    const pageRequest = pendingPageRef.current;
    pendingPageRef.current = null;
    pendingZoomAnchorRef.current = null;
    if (!pageRequest) {
      applyViewportAnchor(anchor);
      return;
    }
    const viewport = viewportRef.current;
    const page = pageElementsRef.current.get(pageRequest.page);
    if (!viewport || !page) return;
    const top = Math.max(0, page.offsetTop - 16);
    let left = viewport.scrollLeft;
    if (pageRequest.fit) {
      const pages = pageRequest.pages
        .map((number) => pageElementsRef.current.get(number)?.getBoundingClientRect())
        .filter((bounds): bounds is DOMRect => Boolean(bounds && bounds.width > 0));
      if (pages.length) {
        const start = Math.min(...pages.map((bounds) => bounds.left));
        const end = Math.max(...pages.map((bounds) => bounds.right));
        left = Math.max(0, left + (start + end) / 2 - viewport.getBoundingClientRect().left - viewport.clientWidth / 2);
      }
    }
    if (typeof viewport.scrollTo === "function") viewport.scrollTo({ top, left, behavior: pageRequest.behavior });
    else {
      viewport.scrollTop = top;
      viewport.scrollLeft = left;
    }
  }, [applyViewportAnchor, scale, pageSizesRevision, firstPageSize, currentPage, pageRequestRevision]);

  const setCustomScale = useCallback(
    (requestedScale: number, localX?: number, localY?: number) => {
      pendingPageRef.current = null;
      pendingZoomAnchorRef.current = null;
      const oldScale = scaleRef.current;
      const nextScale = clampScale(requestedScale);
      setZoomMode("custom");
      if (almostEqual(oldScale, nextScale)) return;
      captureZoomAnchor(localX, localY);
      scaleRef.current = nextScale;
      setScale(nextScale);
    },
    [captureZoomAnchor],
  );

  const cancelRestoration = useCallback(() => {
    if (pendingPageRef.current) pendingZoomAnchorRef.current = null;
    pendingPageRef.current = null;
    if (pagesRef.current) initialPageAppliedRef.current = true;
  }, []);
  const getPageSize = useCallback(
    (page: number) => pageSizesRef.current.get(page) ?? firstPageSize,
    [firstPageSize, pageSizesRevision],
  );

  const selectPage = useCallback(
    (pageNumber: number) => {
      initialPageAppliedRef.current = true;
      pendingPageRef.current = null;
      pendingZoomAnchorRef.current = null;
      publishCurrentPage(pageNumber);
    },
    [publishCurrentPage],
  );

  const scrollToPage = useCallback(
    (pageNumber: number, behavior: ScrollBehavior = "auto", fit = zoomMode !== "custom") => {
      const viewport = viewportRef.current;
      const page = viewport?.querySelector<HTMLElement>(`[data-page-number="${pageNumber}"]`);
      if (!viewport || !page) return;
      selectPage(pageNumber);
      const numbers = spreadPageNumbers(pageNumber, pdfDocument?.numPages ?? 0, spreadMode);
      const missing = numbers.filter((number) => !pageSizesRef.current.has(number));
      // Keep explicit destinations in control until their dimensions and fit
      // scale have committed; measuring another page must not capture the old center.
      const request = {
        page: pageNumber,
        pages: numbers,
        fit,
        behavior,
        ready: missing.length === 0,
        scrollTop: viewport.scrollTop,
        scrollLeft: viewport.scrollLeft,
      };
      pendingPageRef.current = request;
      pendingZoomAnchorRef.current = {
        pageNumber,
        pageX: 0.5,
        pageY: 0,
        localX: viewport.clientWidth / 2,
        localY: 16,
      };
      setPageRequestRevision((revision) => revision + 1);
      if (missing.length)
        void Promise.allSettled(
          missing.map(async (number) => {
            const loaded = await getPage(number);
            if (pendingPageRef.current !== request) return;
            const size = loaded.getViewport({ scale: 1 });
            recordPageSize(number, { width: size.width, height: size.height });
          }),
        ).then(() => {
          if (pendingPageRef.current !== request) return;
          request.ready = true;
          setPageRequestRevision((revision) => revision + 1);
        });
    },
    [selectPage, getPage, pdfDocument?.numPages, spreadMode, recordPageSize, zoomMode],
  );

  const selectFitMode = useCallback(
    (mode: Exclude<PdfViewPosition["zoomMode"], "custom">) => {
      pendingPageRef.current = null;
      pendingZoomAnchorRef.current = null;
      setZoomMode(mode);
      if (mode === "page") {
        scrollToPage(currentPageRef.current, "auto", true);
      }
      recomputeFitScale(mode);
    },
    [recomputeFitScale, scrollToPage],
  );

  const zoom = useCallback(
    (action: "in" | "out" | "reset" | "actual") => {
      if (action === "reset") selectFitMode("width");
      else setCustomScale(action === "actual" ? 1 : scaleRef.current * (action === "in" ? ZOOM_STEP : 1 / ZOOM_STEP));
    },
    [selectFitMode, setCustomScale],
  );
  const isPagePositionReady = useCallback(
    () =>
      !pendingPageRef.current &&
      !pendingZoomAnchorRef.current &&
      committedGeometry.current.page === currentPageRef.current &&
      almostEqual(committedGeometry.current.scale, scaleRef.current),
    [],
  );

  useLayoutEffect(() => {
    if (
      !pdfDocument ||
      restorableDocument !== pdfDocument ||
      initialPageAppliedRef.current ||
      hasExplicitNavigation() ||
      !almostEqual(scale, scaleRef.current)
    )
      return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    initialPageAppliedRef.current = true;
    pendingZoomAnchorRef.current = null;
    scrollToPage(Math.min(pdfDocument.numPages, requestedInitialPage));
    if (savedPosition && initialPage === undefined) {
      pendingPageRef.current = null;
      pendingZoomAnchorRef.current = null;
      applyViewportAnchor({
        ...savedPosition.anchor,
        pageNumber: Math.min(pdfDocument.numPages, savedPosition.anchor.pageNumber),
        localX: viewport.clientWidth / 2,
        localY: viewport.clientHeight / 2,
      });
    }
  }, [
    pdfDocument,
    restorableDocument,
    requestedInitialPage,
    scrollToPage,
    scale,
    savedPosition,
    initialPage,
    applyViewportAnchor,
  ]);

  const previousSpreadModeRef = useRef(spreadMode);
  useLayoutEffect(() => {
    const changed = previousSpreadModeRef.current !== spreadMode;
    previousSpreadModeRef.current = spreadMode;
    if (pdfDocument && changed) scrollToPage(currentPageRef.current, "auto");
  }, [pdfDocument, scrollToPage, spreadMode]);

  const updateCurrentPage = useCallback(() => {
    const viewport = viewportRef.current;
    const pages = pagesRef.current?.children;
    if (!viewport || !pages?.length || !initialPageAppliedRef.current || pendingPageRef.current) return;
    const viewportCenter = viewport.scrollTop + viewport.clientHeight / 2;
    const trackedPage = currentPageRef.current;
    let nearestPage = trackedPage;
    const currentPageElement = pageElementsRef.current.get(trackedPage);
    let nearestDistance = currentPageElement
      ? Math.abs(currentPageElement.offsetTop + currentPageElement.offsetHeight / 2 - viewportCenter)
      : Number.POSITIVE_INFINITY;

    for (const page of pdfPageCandidates(pages, viewportCenter)) {
      const pageCenter = page.offsetTop + page.offsetHeight / 2;
      const distance = Math.abs(pageCenter - viewportCenter);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestPage = Number(page.dataset.pageNumber);
      }
    }
    if (nearestPage !== trackedPage) publishCurrentPage(nearestPage);
  }, [publishCurrentPage]);

  const handleViewportScroll = () => {
    const pending = pendingPageRef.current;
    const viewport = viewportRef.current;
    if (pending && viewport) {
      // A geometry commit can clamp the browser's scroll range without reader
      // input. Keep the destination through that event, but retire it on a scroll
      // to any other position. Wheel input cancels before its scroll event.
      const top = Math.min(pending.scrollTop, Math.max(0, viewport.scrollHeight - viewport.clientHeight));
      const left = Math.min(pending.scrollLeft, Math.max(0, viewport.scrollWidth - viewport.clientWidth));
      const clamped =
        (top < pending.scrollTop || left < pending.scrollLeft) &&
        Math.abs(viewport.scrollTop - top) < 1 &&
        Math.abs(viewport.scrollLeft - left) < 1;
      if (!clamped) {
        pendingPageRef.current = null;
        pendingZoomAnchorRef.current = null;
      }
    }
    invalidatePicker();
    schedulePositionCapture();
    if (pageTrackingTimerRef.current) return;
    pageTrackingTimerRef.current = window.setTimeout(() => {
      pageTrackingTimerRef.current = 0;
      updateCurrentPage();
    }, PAGE_TRACK_INTERVAL_MS);
  };

  useEffect(
    () => () => {
      if (pageTrackingTimerRef.current) window.clearTimeout(pageTrackingTimerRef.current);
      pageTrackingTimerRef.current = 0;
    },
    [path],
  );

  const submitPageField = () => {
    if (!pdfDocument) return;
    const pageNumber = Math.min(pdfDocument.numPages, Math.max(1, Number.parseInt(pageField, 10) || currentPage));
    scrollToPage(pageNumber);
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const handleWheel = (event: globalThis.WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        if (pendingPageRef.current) pendingZoomAnchorRef.current = null;
        pendingPageRef.current = null;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const bounds = viewport.getBoundingClientRect();
      const multiplier = Math.exp(-event.deltaY * 0.0025);
      setCustomScale(scaleRef.current * multiplier, event.clientX - bounds.left, event.clientY - bounds.top);
    };
    const cancelPagePlacement = () => {
      if (pendingPageRef.current) pendingZoomAnchorRef.current = null;
      pendingPageRef.current = null;
    };
    const handleScrollKey = (event: KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) cancelPagePlacement();
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    viewport.addEventListener("pointerdown", cancelPagePlacement);
    viewport.addEventListener("touchstart", cancelPagePlacement, { passive: true });
    viewport.addEventListener("keydown", handleScrollKey);
    return () => {
      viewport.removeEventListener("wheel", handleWheel);
      viewport.removeEventListener("pointerdown", cancelPagePlacement);
      viewport.removeEventListener("touchstart", cancelPagePlacement);
      viewport.removeEventListener("keydown", handleScrollKey);
    };
  }, [setCustomScale]);

  return {
    viewportRef,
    pagesRef,
    pageElementsRef,
    getPageSize,
    cancelRestoration,
    zoom,
    canZoomIn: scale < MAX_SCALE,
    canZoomOut: scale > MIN_SCALE,
    scale,
    zoomMode,
    spreadMode,
    setSpreadMode,
    currentPage,
    getCurrentPage,
    pageField,
    setPageField,
    nearPageNumbers,
    recordPageSize,
    registerPageElement,
    selectFitMode,
    selectPage,
    scrollToPage,
    handleViewportScroll,
    submitPageField,
    readPosition,
    resetViewport,
    adoptViewport,
    includePage,
    isPagePositionReady,
  };
};
