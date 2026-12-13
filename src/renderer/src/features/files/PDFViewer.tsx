import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@renderer/shared/ui/empty";
import { Spinner } from "@renderer/shared/ui/spinner";
import { autoHideScrollbar } from "@renderer/shared/ui/autoHideScrollbar";
import {
  IconArrowUpRight,
  IconChevron,
  IconCopy,
  IconFileText,
  IconListUnordered,
  IconMinus,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconX,
} from "@pierre/icons";
import { isShortcut } from "@renderer/shared/keyboardShortcuts";
import { DocumentFindBar } from "@renderer/features/search/DocumentFindBar";
import { useAtomValue, useSetAtom } from "jotai";
import {
  AnnotationMode,
  DrawLayer,
  GlobalWorkerOptions,
  OPS,
  PasswordResponses,
  TextLayer,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  useWorkspaceViewPosition,
  useWorkspaceViewPositionCapture,
} from "@renderer/features/workspace/useWorkspaceViewPosition";
import type { PdfViewportAnchor, PdfViewPosition } from "@renderer/store/workspaceViewStateStore";
import { createFileWorkspaceItemKey } from "@shared/workspace";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from "react";

import {
  PDF_DEEP_LINK_EVENT,
  dispatchPdfDeepLink,
  claimPdfDeepLink,
  finishPdfDeepLink,
  type PdfNavigationRequest,
} from "@renderer/shared/pdfDeepLink";
import { PDF_REFERENCE_HOVER_EVENT, type PdfReferenceHover } from "@renderer/shared/pdfReferenceHover";
import {
  pdfReferenceMarkdown,
  pdfSelectionFromDom,
  resolvePdfTextSelectionRanges,
  type PdfTextSelection,
  type PdfReferenceColor,
} from "@renderer/shared/pdfReference";
import { ColorSwatches } from "@renderer/shared/ui/color-swatches";
import { Popover, PopoverAnchor, PopoverContent } from "@renderer/shared/ui/popover";
import { Button } from "@renderer/shared/ui/button";
import { Button as PdfButton } from "@ui-sdk/react/button";
import { Input } from "@renderer/shared/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { NotificationLevel, addNotificationAtom } from "@renderer/store/NotificationsStore";
import { fileTreeAtom } from "@renderer/store/fileExplorerStore";
import { workspaceFileVersionsEqual, type FileItem, type WorkspaceFileVersion } from "@shared/file-item";
import type { PdfAnnotation } from "@shared/pdf-annotations";
import type { ZoomShortcut } from "@shared/zoom-shortcuts";

import {
  createPdfPageTextIndex,
  pdfPassageText,
  findPdfPageTextMatches,
  normalizePdfSearchQuery,
  type PdfItemMatchRange,
  type PdfPageTextIndex,
  type PdfTextItem,
} from "./pdfSearch";
import { openInDefaultApp, readBinaryFile } from "./workspaceFileService";
import { usePdfReferences } from "./usePdfReferences";
import { useOpenPdfNote } from "./useOpenPdfNote";
import { serializePdfTextSelection } from "@shared/pdf-reference";
import { findItemNode } from "./fileTreeUtils";
import { pdfFitScale, revealPdfFragment } from "./pdfViewport";
import { createPdfGeometryClient, type PdfGeometryClient } from "./pdfGeometryClient";
import { renderPdfHighlightRects, type PdfPageHighlight as PageHighlight } from "./pdfHighlightRects";
import { runPdfGeometrySteps } from "./pdfGeometry";
import { createHighlightLayer, highlightFill, type ViewerHighlight } from "./pdfHighlightLayer";
import { PdfHighlightSelection, type SelectedHighlight } from "./PdfHighlightSelection";
import { createPdfTextLayerSource } from "./pdfTextLayer";
import {
  applyPdfHitPolygon,
  pdfHighlightContains,
  pdfHighlightAreaAt,
  pdfAnnotationSelection,
  pdfSelectionQuadPoints,
  pdfQuadPointRects,
  pdfQuadPointsEqual,
} from "./pdfAnnotationGeometry";
import { readPdfAnnotations, savePdfAnnotation } from "./pdfAnnotationService";
import { activePaneIdAtom, workspacePanesAtom } from "@renderer/store/editorPaneStore";

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type PdfFile = Extract<FileItem, { isDirectory: false }>;
interface PdfViewerReference {
  page: number;
  selection?: PdfTextSelection;
  color?: PdfReferenceColor;
  annotationId?: string;
  quadPoints?: number[];
  contents?: string;
  fill?: string;
  selectionKeys?: string[];
  temporary?: boolean;
}
const selectionKey = (page: number, range: PdfTextSelection) =>
  `linked-reference-${page}-${serializePdfTextSelection(range)}`;
const referenceKey = (ref: Pick<PdfViewerReference, "page" | "annotationId" | "selection">) =>
  ref.annotationId
    ? `${ref.page}:${ref.annotationId}`
    : ref.selection
      ? selectionKey(ref.page, ref.selection)
      : undefined;
type HighlightPoint = { x: number; y: number };
function highlightsAt(references: readonly PdfViewerReference[], point?: HighlightPoint) {
  if (!point || references.length < 2) return [];
  return references
    .flatMap((reference) => {
      if (reference.temporary || !reference.quadPoints) return [];
      const area = pdfHighlightAreaAt(reference.quadPoints, point.x, point.y);
      return area === null ? [] : [{ reference, area }];
    })
    .sort((a, b) => a.area - b.area)
    .map(({ reference }) => reference);
}

type PdfReferencePopoverTarget =
  | { kind: "annotation"; reference: PdfViewerReference; bounds: DOMRect; point?: HighlightPoint }
  | { kind: "selection"; page: number; range: PdfTextSelection; bounds: DOMRect; quadPoints: number[] };
type PickerDismissal = "outside" | "escape" | "action" | "invalidated";
interface PdfReferencePopoverState {
  open: boolean;
  target: PdfReferencePopoverTarget;
  invocation: "pointer" | "keyboard";
  invoker: HTMLElement | null;
  owner: string;
}
type PdfTextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;
export type PdfViewerZoomMode = PdfViewPosition["zoomMode"];
export type PdfViewerSpreadMode = PdfViewPosition["spreadMode"];
export type PdfViewerViewState = Pick<PdfViewPosition, "scale" | "spreadMode" | "zoomMode">;
type PageSize = { width: number; height: number };

interface SearchResult {
  key: string;
  pageNumber: number;
  start: number;
  end: number;
  itemRanges: PdfItemMatchRange[];
}

export interface PdfViewerProps {
  tabId?: string;
  readerId?: string;
  file: PdfFile;
  initialPage?: number;
  initialViewState?: Partial<PdfViewerViewState>;
  onPageChange?: (page: number) => void;
  onViewStateChange?: (viewState: PdfViewerViewState) => void;
}

interface PdfLinkAnnotation {
  action?: string;
  contentsObj?: { str?: string };
  dest?: string | unknown[];
  id?: string;
  rect?: number[];
  subtype?: string;
  titleObj?: { str?: string };
  unsafeUrl?: string;
  url?: string;
}

interface PdfOutlineEntry {
  depth: number;
  dest?: string | unknown[];
  title: string;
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

const NO_HIGHLIGHTS: readonly PageHighlight[] = [];
const DEFAULT_HIGHLIGHT = "yellow";
const DEFAULT_HIGHLIGHT_FILL = highlightFill(DEFAULT_HIGHLIGHT);
const NO_REFERENCES: readonly PdfViewerReference[] = [];
const NO_HOVERED_REFERENCES: readonly number[] = [];

const applyLinkedHover = (host: HTMLElement | null, indexes: readonly number[]) => {
  if (!host) return;
  const active = new Set(indexes);
  for (const box of host.querySelectorAll<HTMLElement>(".pdf-reference-highlight[data-reference-index]"))
    box.classList.toggle("pdf-reference-highlight-linked-hover", active.has(Number(box.dataset.referenceIndex)));
};

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
const ZOOM_STEP = 1.15;
const MAX_CANVAS_PIXELS = 16_000_000;
const MAX_CANVAS_DIMENSION = 8192;
const MAX_CACHED_PAGES = 32;
const PAGE_TRACK_INTERVAL_MS = 80;
const PDF_ASSET_BASE_URL = new URL("pdfjs-assets/", document.baseURI).toString();

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
const normalizePageNumber = (page: number | undefined) =>
  typeof page === "number" && Number.isInteger(page) && page > 0 ? page : 1;
const clampUnit = (value: number) => Math.min(1, Math.max(0, value));
const almostEqual = (left: number, right: number) => Math.abs(left - right) < 0.001;
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }
  return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
};

const spreadPageNumbers = (pageNumber: number, pageCount: number, spreadMode: PdfViewerSpreadMode) => {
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

const textItemsFromContent = (content: PdfTextContent): PdfTextItem[] =>
  content.items.filter((item): item is PdfTextItem & (typeof content.items)[number] => "str" in item);

const rangeBoundary = (textNodes: readonly Text[], requestedOffset: number) => {
  let offset = Math.max(0, requestedOffset);
  for (const node of textNodes) {
    const length = node.data.length;
    if (offset <= length) return { node, offset };
    offset -= length;
  }
  const node = textNodes.at(-1);
  return node ? { node, offset: node.data.length } : null;
};

const pdfFragmentRect = (page: HTMLElement, ranges: readonly PdfItemMatchRange[]) => {
  for (const item of ranges) {
    const span = page.querySelector<HTMLElement>(`.pdf-page-text [data-pdf-text-item-index="${item.itemIndex}"]`);
    if (!span) continue;
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let node: Node | null;
    while ((node = walker.nextNode())) nodes.push(node as Text);
    const start = rangeBoundary(nodes, item.start);
    const end = rangeBoundary(nodes, item.end);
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

const outputPixelRatio = (width: number, height: number) => {
  const deviceScale = Math.max(1, window.devicePixelRatio || 1);
  const areaScale = Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height));
  const dimensionScale = Math.min(
    MAX_CANVAS_DIMENSION / Math.max(1, width),
    MAX_CANVAS_DIMENSION / Math.max(1, height),
  );
  return Math.max(0.1, Math.min(deviceScale, areaScale, dimensionScale));
};

const clearCanvasHost = (host: HTMLElement | null) => {
  if (!host) return;
  host.querySelectorAll("canvas").forEach((canvas) => {
    canvas.width = 0;
    canvas.height = 0;
  });
  host.replaceChildren();
};

interface PageRenderJob {
  priority: () => number;
  run: () => Promise<void>;
}

class PageRenderQueue {
  private active = false;
  private frame: number | null = null;
  private jobs: PageRenderJob[] = [];

  schedule(priority: () => number, run: () => Promise<void>) {
    const job: PageRenderJob = { priority, run };
    this.jobs.push(job);
    this.pump();
    return () => {
      const index = this.jobs.indexOf(job);
      if (index >= 0) this.jobs.splice(index, 1);
    };
  }

  clear() {
    if (this.frame !== null) window.cancelAnimationFrame(this.frame);
    this.frame = null;
    this.jobs = [];
  }

  private pump() {
    if (this.active || this.frame !== null || !this.jobs.length) return;
    // Let newly visible pages enter the queue before choosing the next one to paint.
    this.frame = window.requestAnimationFrame(() => {
      this.frame = null;
      this.jobs.sort((left, right) => left.priority() - right.priority());
      const job = this.jobs.shift();
      if (!job) return;
      this.active = true;
      void job.run().finally(() => {
        this.active = false;
        this.pump();
      });
    });
  }
}

const pageViewports = new WeakMap<HTMLElement, ReturnType<PDFPageProxy["getViewport"]>>();
function highlightPoint(page: HTMLElement, clientX: number, clientY: number) {
  const viewport = pageViewports.get(page);
  const origin = page.querySelector(".pdf-page-canvas")?.getBoundingClientRect();
  if (!viewport || !origin) return;
  const [x, y] = viewport.convertToPdfPoint(clientX - origin.left, clientY - origin.top);
  return { x, y };
}

const PDFPage = memo(function PDFPage({
  pageNumber,
  externalRetryRevision,
  scale,
  fallbackSize,
  getPage,
  getTextContent,
  highlights,
  references,
  selections,
  onMeasureSelections,
  hoveredReferenceIndexes,
  linkedAnnotationId,
  capturedSelection,
  selectedHighlight,
  highlightFills,
  onActivateReference,
  onHighlightsReady,
  onPageSize,
  evictPage,
  renderQueue,
  geometryClient,
  scrollRootRef,
  activateLink,
  isNearViewport,
  registerPageElement,
}: {
  pageNumber: number;
  externalRetryRevision: number;
  scale: number;
  fallbackSize: PageSize;
  getPage: (pageNumber: number) => Promise<PDFPageProxy>;
  getTextContent: (pageNumber: number) => Promise<PdfTextContent>;
  highlights: readonly PageHighlight[];
  references: readonly PdfViewerReference[];
  selections?: ReadonlyMap<string, PdfTextSelection>;
  onMeasureSelections: (page: number, points: Map<string, number[]>) => void;
  hoveredReferenceIndexes: readonly number[];
  linkedAnnotationId: string | null;
  capturedSelection?: number[];
  selectedHighlight?: SelectedHighlight;
  highlightFills: ReadonlyMap<string, string>;
  onActivateReference: (reference: PdfViewerReference, anchor: HTMLElement, invocation: "pointer" | "keyboard") => void;
  onHighlightsReady: (pageNumber: number, geometryReady?: boolean) => void;
  onPageSize: (pageNumber: number, size: PageSize) => void;
  evictPage: (pageNumber: number) => void;
  renderQueue: PageRenderQueue;
  geometryClient: PdfGeometryClient;
  scrollRootRef: RefObject<HTMLDivElement | null>;
  activateLink: (annotation: PdfLinkAnnotation) => void;
  isNearViewport: boolean;
  registerPageElement: (pageNumber: number, element: HTMLElement | null) => void;
}) {
  const pageElementRef = useRef<HTMLElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const selectionHostRef = useRef<HTMLDivElement>(null);
  const textHostRef = useRef<HTMLDivElement>(null);
  const searchHighlightHostRef = useRef<HTMLDivElement>(null);
  const annotationHostRef = useRef<HTMLDivElement>(null);
  const nativeHighlightHostRef = useRef<HTMLDivElement>(null);
  const drawLayerRef = useRef<DrawLayer | null>(null);
  const textLayerRef = useRef<TextLayer | null>(null);
  const renderedHighlightsRef = useRef<{
    page: PDFPageProxy;
    highlights: readonly PageHighlight[];
    textRevision: number;
    scale: number;
  } | null>(null);
  const annotationsRef = useRef<PdfLinkAnnotation[]>([]);
  const latestScaleRef = useRef(scale);
  const [loadedPage, setLoadedPage] = useState<{ source: typeof getPage; page: PDFPageProxy } | null>(null);
  const page = loadedPage?.page ?? null;
  useLayoutEffect(() => {
    const el = pageElementRef.current;
    if (el && page) {
      pageViewports.set(el, page.getViewport({ scale }));
      return () => {
        pageViewports.delete(el);
      };
    }
    return undefined;
  }, [page, scale]);
  const pageIsCurrent = loadedPage?.source === getPage;
  const [pageSize, setPageSize] = useState(fallbackSize);
  const [textRevision, setTextRevision] = useState(0);
  const [rendering, setRendering] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [retryRevision, setRetryRevision] = useState(0);

  useLayoutEffect(() => {
    if (nativeHighlightHostRef.current) applyLinkedHover(nativeHighlightHostRef.current, hoveredReferenceIndexes);
  }, [hoveredReferenceIndexes, references, scale]);
  useLayoutEffect(() => {
    if (page && isNearViewport && references.some((reference) => reference.quadPoints)) onHighlightsReady(pageNumber);
  }, [isNearViewport, onHighlightsReady, page, pageNumber, references, scale]);

  latestScaleRef.current = scale;

  const setPageElement = useCallback(
    (element: HTMLElement | null) => {
      pageElementRef.current = element;
      registerPageElement(pageNumber, element);
    },
    [pageNumber, registerPageElement],
  );

  useEffect(() => {
    if (!isNearViewport || pageIsCurrent) return;
    let cancelled = false;
    void getPage(pageNumber)
      .then((nextPage) => {
        if (cancelled) return;
        const viewport = nextPage.getViewport({ scale: 1 });
        setLoadedPage({ source: getPage, page: nextPage });
        const nextSize = { width: viewport.width, height: viewport.height };
        setPageSize(nextSize);
        onPageSize(pageNumber, nextSize);
        setPageError(null);
      })
      .catch((error) => {
        if (cancelled) return;
        setRendering(false);
        setPageError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [externalRetryRevision, getPage, isNearViewport, onPageSize, pageIsCurrent, pageNumber, retryRevision]);

  useEffect(() => {
    if (!page || !pageIsCurrent || !isNearViewport || !textHostRef.current) {
      if (!isNearViewport) {
        drawLayerRef.current?.destroy();
        drawLayerRef.current = null;
        textHostRef.current?.classList.remove("selectionRendering");
        selectionHostRef.current?.replaceChildren();
        textLayerRef.current?.cancel();
        textLayerRef.current = null;
        textHostRef.current?.replaceChildren();
        searchHighlightHostRef.current?.replaceChildren();
      }
      return;
    }
    let cancelled = false;
    let layer: TextLayer | null = null;
    let drawLayer: DrawLayer | null = null;

    void getTextContent(pageNumber)
      .then(async (content) => {
        const textHost = textHostRef.current;
        if (cancelled || !textHost) return;
        const viewport = page.getViewport({ scale: latestScaleRef.current });
        textHost.classList.remove("selectionRendering");
        textHost.replaceChildren();
        selectionHostRef.current?.replaceChildren();
        let indexedTextItems = 0;
        const indexTextItems = () => {
          if (cancelled || !layer) return;
          const textDivs = layer.textDivs;
          for (; indexedTextItems < textDivs.length; indexedTextItems++) {
            textDivs[indexedTextItems].dataset.pdfTextItemIndex = String(indexedTextItems);
          }
        };
        const textContentSource = createPdfTextLayerSource(content, indexTextItems);
        layer = new TextLayer({ textContentSource, container: textHost, viewport });
        textLayerRef.current = layer;
        await layer.render();
        if (cancelled) return;
        indexTextItems();
        if (!almostEqual(latestScaleRef.current, viewport.scale)) {
          layer.update({ viewport: page.getViewport({ scale: latestScaleRef.current }) });
        }
        const selectionHost = selectionHostRef.current;
        if (selectionHost) {
          try {
            drawLayer = new DrawLayer({ pageIndex: pageNumber - 1, textLayer: textHost });
            drawLayer.setParent(selectionHost);
            drawLayerRef.current = drawLayer;
            textHost.classList.add("selectionRendering");
          } catch (error) {
            drawLayer?.destroy();
            drawLayer = null;
            console.warn(`Could not create selection layer for PDF page ${pageNumber}:`, error);
          }
        }
        setTextRevision((revision) => revision + 1);
        onHighlightsReady(pageNumber);
      })
      .catch((error) => {
        if (!cancelled && error instanceof Error && error.name !== "AbortException") {
          console.warn(`Could not create text layer for PDF page ${pageNumber}:`, error);
        }
      });

    return () => {
      cancelled = true;
      drawLayer?.destroy();
      if (drawLayerRef.current === drawLayer) {
        drawLayerRef.current = null;
        textHostRef.current?.classList.remove("selectionRendering");
        selectionHostRef.current?.replaceChildren();
      }
      layer?.cancel();
      if (textLayerRef.current === layer) textLayerRef.current = null;
    };
  }, [getTextContent, isNearViewport, onHighlightsReady, page, pageIsCurrent, pageNumber]);

  useLayoutEffect(() => {
    if (!page || !isNearViewport || !textLayerRef.current) return;
    textLayerRef.current.update({ viewport: page.getViewport({ scale }) });
  }, [isNearViewport, page, scale]);

  const renderAnnotations = useCallback(
    (annotations: readonly PdfLinkAnnotation[]) => {
      const host = annotationHostRef.current;
      if (!host || !page) return;
      host.replaceChildren();
      const viewport = page.getViewport({ scale: latestScaleRef.current });
      if (typeof viewport.convertToViewportPoint !== "function") return;

      for (const annotation of annotations) {
        if (annotation.subtype !== "Link" || !annotation.rect || annotation.rect.length < 4) continue;
        const [x1, y1] = viewport.convertToViewportPoint(annotation.rect[0], annotation.rect[1]);
        const [x2, y2] = viewport.convertToViewportPoint(annotation.rect[2], annotation.rect[3]);
        const link = document.createElement("a");
        link.className = "pdf-page-link";
        link.style.left = `${Math.min(x1, x2)}px`;
        link.style.top = `${Math.min(y1, y2)}px`;
        link.style.width = `${Math.abs(x2 - x1)}px`;
        link.style.height = `${Math.abs(y2 - y1)}px`;
        const url = annotation.url ?? annotation.unsafeUrl;
        link.href = "#";
        link.setAttribute(
          "aria-label",
          annotation.titleObj?.str ?? annotation.contentsObj?.str ?? (url ? `Open ${url}` : "Go to PDF destination"),
        );
        link.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          activateLink(annotation);
        });
        host.append(link);
      }
    },
    [activateLink, page],
  );

  useEffect(() => {
    if (
      !page ||
      !pageIsCurrent ||
      !isNearViewport ||
      !annotationHostRef.current ||
      typeof page.getAnnotations !== "function"
    ) {
      if (!isNearViewport) {
        annotationsRef.current = [];
        annotationHostRef.current?.replaceChildren();
      }
      return;
    }
    let cancelled = false;
    void page
      .getAnnotations({ intent: "display" })
      .then((annotations) => {
        if (cancelled) return;
        annotationsRef.current = annotations as PdfLinkAnnotation[];
        renderAnnotations(annotationsRef.current);
      })
      .catch((error) => {
        if (!cancelled) console.warn(`Could not render annotations for PDF page ${pageNumber}:`, error);
      });
    return () => {
      cancelled = true;
    };
  }, [isNearViewport, page, pageIsCurrent, pageNumber, renderAnnotations]);

  useLayoutEffect(() => {
    if (isNearViewport && annotationsRef.current.length) renderAnnotations(annotationsRef.current);
  }, [isNearViewport, renderAnnotations, scale]);

  useEffect(() => {
    if (!page || !pageIsCurrent || !isNearViewport || !canvasHostRef.current) {
      if (!isNearViewport) {
        clearCanvasHost(canvasHostRef.current);
        setRendering(false);
      }
      return;
    }

    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let renderTimer = 0;
    const host = canvasHostRef.current;

    const beginRender = async () => {
      const canvas = document.createElement("canvas");
      try {
        const cssViewport = page.getViewport({ scale });
        const pixelRatio = outputPixelRatio(cssViewport.width, cssViewport.height);
        const renderViewport = page.getViewport({ scale: scale * pixelRatio });
        canvas.width = Math.max(1, Math.floor(renderViewport.width));
        canvas.height = Math.max(1, Math.floor(renderViewport.height));
        canvas.setAttribute("aria-hidden", "true");
        setRendering(true);
        renderTask = page.render({ canvas, viewport: renderViewport, annotationMode: AnnotationMode.ENABLE_STORAGE });
        await renderTask.promise;
        if (!cancelled && canvasHostRef.current === host) {
          clearCanvasHost(host);
          host.append(canvas);
          setPageError(null);
        }
      } catch (error) {
        if (!cancelled && (!(error instanceof Error) || error.name !== "RenderingCancelledException")) {
          console.warn(`Could not render PDF page ${pageNumber}:`, error);
          setPageError(errorMessage(error));
        }
      } finally {
        renderTask = null;
        if (canvas.parentNode !== host) canvas.width = canvas.height = 0;
        if (!cancelled) setRendering(false);
      }
    };

    const getPriority = () => {
      const root = scrollRootRef.current;
      const pageElement = pageElementRef.current;
      if (!root || !pageElement) return Number.POSITIVE_INFINITY;
      const center = root.scrollTop + root.clientHeight / 2;
      const top = pageElement.offsetTop;
      return Math.max(0, top - center, center - top - pageElement.offsetHeight);
    };
    let cancelQueuedRender: () => void = () => undefined;
    renderTimer = window.setTimeout(
      () => {
        cancelQueuedRender = renderQueue.schedule(getPriority, beginRender);
      },
      host.childElementCount ? 80 : 0,
    );

    return () => {
      cancelled = true;
      window.clearTimeout(renderTimer);
      cancelQueuedRender();
      renderTask?.cancel();
    };
  }, [isNearViewport, page, pageIsCurrent, pageNumber, renderQueue, retryRevision, scale, scrollRootRef]);

  useEffect(() => {
    if (!page || isNearViewport) return;
    let cleanupTimer = 0;
    let cancelled = false;
    const releasePage = () => {
      if (cancelled) return;
      if (page.cleanup?.() === false) {
        cleanupTimer = window.setTimeout(releasePage, 25);
        return;
      }
      if (pageIsCurrent) evictPage(pageNumber);
      setLoadedPage(null);
    };
    cleanupTimer = window.setTimeout(releasePage, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(cleanupTimer);
    };
  }, [evictPage, isNearViewport, page, pageIsCurrent, pageNumber]);

  useEffect(
    () => () => {
      page?.cleanup?.();
    },
    [page],
  );
  useEffect(() => {
    const host = canvasHostRef.current;
    return () => clearCanvasHost(host);
  }, []);

  const measuredLayout = useRef<string | null>(null);
  useLayoutEffect(() => {
    const layer = textLayerRef.current;
    const host = pageElementRef.current;
    if (!layer || !host || !page || !pageIsCurrent || !isNearViewport || !selections) {
      measuredLayout.current = null;
      return;
    }
    // Editing prose around an unchanged link should not trigger fresh DOM measurements.
    const key = [scale, textRevision, ...selections.keys()].join("|");
    if (measuredLayout.current === key) return;
    const controller = new AbortController();
    const viewport = page.getViewport({ scale });
    const { signal } = controller;
    void (async () => {
      const content = await getTextContent(pageNumber);
      if (signal.aborted) return;
      const items = textItemsFromContent(content);
      const measure = function* () {
        const points = new Map<string, number[]>();
        for (const [target, selection] of selections) {
          yield;
          const ranges = resolvePdfTextSelectionRanges(selection, items)?.ranges;
          if (!ranges?.length) continue;
          const first = ranges[0],
            last = ranges.at(-1)!;
          const quads = pdfSelectionQuadPoints(
            host,
            {
              startItem: first.itemIndex,
              startOffset: first.start,
              endItem: last.itemIndex,
              endOffset: last.end,
            },
            viewport,
            layer.textDivs,
          );
          if (quads.length) points.set(target, quads);
        }
        return points;
      };
      const points = await runPdfGeometrySteps(measure(), { signal });
      if (signal.aborted) return;
      measuredLayout.current = key;
      onMeasureSelections(pageNumber, points);
    })().catch((error: unknown) => {
      if (!signal.aborted) console.warn("Could not measure PDF highlights", error);
    });
    return () => controller.abort();
  }, [
    getTextContent,
    page,
    pageIsCurrent,
    isNearViewport,
    selections,
    scale,
    textRevision,
    pageNumber,
    onMeasureSelections,
  ]);

  useLayoutEffect(() => {
    const layer = textLayerRef.current;
    const host = searchHighlightHostRef.current;
    if (!layer || !host || !page || !isNearViewport || !highlights.length) {
      host?.replaceChildren();
      renderedHighlightsRef.current = null;
      return;
    }
    const previous = renderedHighlightsRef.current;
    if (previous?.page === page && previous.highlights === highlights && previous.textRevision === textRevision) {
      if (previous.scale === scale) return;
      // Retain valid paint during a zoom while its replacement is measured.
      for (const child of Array.from(host.children))
        if (child instanceof HTMLElement) {
          child.style.transformOrigin = "0 0";
          child.style.transform = `scale(${scale / previous.scale})`;
        }
    } else {
      host.replaceChildren();
      renderedHighlightsRef.current = null;
    }
    const controller = new AbortController();
    void (async () => {
      const content = await getTextContent(pageNumber);
      if (controller.signal.aborted) return;
      const items = textItemsFromContent(content);
      const collect = function* () {
        const indexes = new Set<number>();
        for (const highlight of highlights) {
          indexes.add(highlight.itemIndex);
          yield;
        }
        return [...indexes];
      };
      const itemIndexes = await runPdfGeometrySteps(collect(), { signal: controller.signal });
      const maps = itemIndexes.length
        ? await geometryClient.getMaps({
            page,
            items,
            itemIndexes,
            getOperatorList: () => page.getOperatorList(),
            showTextOperatorCodes: [OPS.showText, OPS.showSpacedText],
            setFontOperatorCode: OPS.setFont,
            signal: controller.signal,
          })
        : [];
      if (controller.signal.aborted || textLayerRef.current !== layer || searchHighlightHostRef.current !== host)
        return;
      await renderPdfHighlightRects(layer.textDivs, items, maps, highlights, host, { signal: controller.signal });
      if (controller.signal.aborted) return;
      renderedHighlightsRef.current = { page, highlights, textRevision, scale };
      onHighlightsReady(pageNumber, true);
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) console.warn(`Could not prepare highlights for PDF page ${pageNumber}:`, error);
    });
    return () => controller.abort();
  }, [
    geometryClient,
    getTextContent,
    highlights,
    isNearViewport,
    onHighlightsReady,
    page,
    pageNumber,
    scale,
    textRevision,
  ]);

  const effectiveSize = page ? pageSize : fallbackSize;
  const width = effectiveSize.width * scale;
  const height = effectiveSize.height * scale;
  const pageStyle = {
    width,
    height,
    "--scale-factor": String(scale),
    "--user-unit": String(page?.userUnit ?? 1),
  } as CSSProperties;

  const viewport = page && capturedSelection?.length ? page.getViewport({ scale }) : null;
  return (
    <article
      ref={setPageElement}
      className="pdf-page"
      style={pageStyle}
      data-page-number={pageNumber}
      aria-label={`Page ${pageNumber}`}
    >
      <div ref={canvasHostRef} className="pdf-page-canvas" />
      <div ref={selectionHostRef} className="pdf-page-selection" hidden={Boolean(viewport)} aria-hidden="true" />
      {viewport && capturedSelection && (
        <svg className="pdf-selection-preview" aria-hidden="true">
          {Array.from({ length: capturedSelection.length / 8 }, (_, i) => (
            <polygon
              key={i}
              points={[0, 1, 3, 2]
                .map((j) =>
                  viewport
                    .convertToViewportPoint(capturedSelection[i * 8 + j * 2], capturedSelection[i * 8 + j * 2 + 1])
                    .join(","),
                )
                .join(" ")}
            />
          ))}
        </svg>
      )}
      <div ref={searchHighlightHostRef} className="pdf-page-search-highlights" />
      <div ref={textHostRef} className="textLayer pdf-page-text" />
      <div
        ref={nativeHighlightHostRef}
        className="pdf-page-native-highlights"
        onClick={(event) => {
          const target =
            event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-reference-index]") : null;
          const reference = target ? references[Number(target.dataset.referenceIndex)] : undefined;
          if (target && reference) onActivateReference(reference, target, event.detail === 0 ? "keyboard" : "pointer");
        }}
      >
        {page && isNearViewport
          ? references.flatMap((reference, index) =>
              reference.quadPoints
                ? pdfQuadPointRects(reference.quadPoints, page.getViewport({ scale })).map((rect, part) => {
                    const action = !reference.temporary && part === 0;
                    const Element = action ? PdfButton : "div";
                    const id = referenceKey(reference)!;
                    return (
                      <Element
                        key={`${id}-${part}`}
                        className={`pdf-search-highlight pdf-reference-highlight${reference.annotationId ? " pdf-native-highlight" : ""}${reference.annotationId === linkedAnnotationId ? " pdf-native-highlight-linked" : ""}`}
                        ref={(el) => applyPdfHitPolygon(el, rect.polygon)}
                        data-reference-index={reference.temporary ? undefined : index}
                        data-search-result-key={reference.selectionKeys?.join(" ")}
                        data-annotation-id={reference.annotationId}
                        aria-label={action ? `Open PDF highlight actions, annotation ${index + 1}` : undefined}
                        aria-hidden={action ? undefined : true}
                        style={{
                          left: rect.left,
                          top: rect.top,
                          width: rect.width,
                          height: rect.height,
                          backgroundColor:
                            selectedHighlight?.id === id
                              ? undefined
                              : (reference.fill ?? highlightFills.get(reference.annotationId ?? "")),
                        }}
                      />
                    );
                  })
                : [],
            )
          : null}
      </div>
      {selectedHighlight && page && isNearViewport && (
        <PdfHighlightSelection
          key={textRevision}
          page={page}
          scale={scale}
          pageRef={pageElementRef}
          highlight={selectedHighlight}
        />
      )}
      <div ref={annotationHostRef} className="pdf-page-annotations" />
      {pageError ? (
        <div className="pdf-page-error" role="alert">
          <span>Page {pageNumber} could not be rendered.</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => {
              evictPage(pageNumber);
              setLoadedPage(null);
              setPageError(null);
              setRetryRevision((revision) => revision + 1);
            }}
          >
            Retry page
          </Button>
        </div>
      ) : null}
      {rendering && !canvasHostRef.current?.childElementCount ? (
        <span className="pdf-page-rendering" role="status">
          Rendering page {pageNumber}…
        </span>
      ) : null}
      <span className="pdf-page-number" aria-hidden="true">
        {pageNumber}
      </span>
    </article>
  );
});

export const PDFViewer = ({
  tabId,
  readerId,
  file,
  initialPage,
  initialViewState,
  onPageChange,
  onViewStateChange,
}: PdfViewerProps) => {
  const { initialPosition, initialSessionPosition, savePosition, saveSessionPosition } = useWorkspaceViewPosition(
    tabId,
    createFileWorkspaceItemKey(file.path),
  );
  const savedPosition =
    initialPosition?.kind === "pdf"
      ? initialPosition
      : initialSessionPosition?.kind === "pdf"
        ? initialSessionPosition
        : undefined;
  const restoredPage = initialPage ?? savedPosition?.anchor.pageNumber ?? savedPosition?.page;
  const restoredView = initialViewState ?? savedPosition;
  const fileTree = useAtomValue(fileTreeAtom);
  const activePaneId = useAtomValue(activePaneIdAtom);
  const panes = useAtomValue(workspacePanesAtom);
  const openPdfNote = useOpenPdfNote();
  const [highlightsOpen, setHighlightsOpen] = useState(false);
  const [selectionHint, setSelectionHint] = useState("");
  const [reloadRevision, setReloadRevision] = useState(0);
  const [annotationBusy, setAnnotationBusy] = useState(false);
  const localVersions = useRef<WorkspaceFileVersion[]>([]);
  const fileRevision = file.version
    ? `${file.version.id ?? ""}-${file.version.mtimeMs}-${file.version.sizeBytes}`
    : "current";
  const sourceRevision = `${file.path}:${reloadRevision}`;
  // A file watcher may see an atomic replacement before the save promise resolves.
  const observed = useRef({ path: file.path, revision: fileRevision });
  useLayoutEffect(() => {
    if (observed.current.path !== file.path) {
      observed.current = { path: file.path, revision: fileRevision };
      localVersions.current = [];
      return;
    }
    if (observed.current.revision === fileRevision || annotationBusy) return;
    observed.current.revision = fileRevision;
    const version = file.version;
    const index = version ? localVersions.current.findIndex((saved) => workspaceFileVersionsEqual(saved, version)) : -1;
    if (index >= 0) {
      localVersions.current.splice(0, index + 1);
      return;
    }
    localVersions.current = [];
    setReloadRevision((revision) => revision + 1);
  }, [file.path, file.version, fileRevision, annotationBusy]);
  const interactionOwnerRef = useRef(sourceRevision);
  interactionOwnerRef.current = sourceRevision;
  const [referencePopover, setReferencePopover] = useState<PdfReferencePopoverState | null>(null);
  const referencePopoverRef = useRef(referencePopover);
  referencePopoverRef.current = referencePopover;
  const popoverContentRef = useRef<HTMLDivElement>(null);
  const pickerDismissalRef = useRef<{ picker: PdfReferencePopoverState; reason: PickerDismissal } | null>(null);
  const activeAnnotation = referencePopover?.target.kind === "annotation" ? referencePopover.target : null;
  const [pendingResize, setPendingResize] = useState<{
    original: PdfViewerReference;
    preview: PdfViewerReference;
  } | null>(null);
  const selectedMark =
    pendingResize && pendingResize.original === activeAnnotation?.reference
      ? pendingResize.preview
      : activeAnnotation?.reference;
  const selectedText = referencePopover?.target.kind === "selection" ? referencePopover.target : null;
  const closeReferencePopover = useCallback(
    (expectedTarget?: PdfReferencePopoverTarget, reason: PickerDismissal = "outside") => {
      // Radix keeps closing content mounted for its exit animation. Keep the
      // target, anchor, and compact/annotation layout intact until it disappears.
      const current = referencePopoverRef.current;
      if (!current?.open || (expectedTarget && current.target !== expectedTarget)) return;
      pickerDismissalRef.current = { picker: current, reason };
      const next = { ...current, open: false };
      referencePopoverRef.current = next;
      setReferencePopover(next);
    },
    [],
  );
  const [copyFallback, setCopyFallback] = useState("");
  const { references: noteReferences, error: referenceIndexError } = usePdfReferences(file.path);
  const [embeddedAnnotations, setEmbeddedAnnotations] = useState<ViewerHighlight[]>([]);
  const [linkedAnnotation, setLinkedAnnotation] = useState<{ page: number; annotationId: string } | null>(null);
  useEffect(() => {
    if (!linkedAnnotation) return;
    const timer = window.setTimeout(() => setLinkedAnnotation(null), 1800);
    return () => window.clearTimeout(timer);
  }, [linkedAnnotation]);
  const annotationVersionRef = useRef<WorkspaceFileVersion | null>(null);
  const annotationErrorRef = useRef<string | null>(null);
  const annotationSaveRef = useRef(false);
  const [linkedSelection, setLinkedSelection] = useState<{
    page: number;
    key: string;
    selection: PdfTextSelection;
  } | null>(null);
  const [measurements, setMeasurements] = useState(new Map<number, Map<string, number[]>>());
  const onMeasureSelections = useCallback((page: number, points: Map<string, number[]>) => {
    setMeasurements((previous) => new Map(previous).set(page, points));
  }, []);
  const indexedCitations = useMemo(() => {
    const grouped = new Map<string, typeof noteReferences>();
    for (const citation of noteReferences) {
      const key = referenceKey(citation);
      if (!key) continue;
      const existing = grouped.get(key);
      if (existing) existing.push(citation);
      else grouped.set(key, [citation]);
    }
    return grouped;
  }, [noteReferences]);
  const currentCitations = useRef(indexedCitations);
  currentCitations.current = indexedCitations;
  const selectionsByPage = useMemo(() => {
    const pages = new Map<number, Map<string, PdfTextSelection>>();
    const add = (page: number, key: string, range: PdfTextSelection) => {
      const selections = pages.get(page) ?? new Map<string, PdfTextSelection>();
      selections.set(key, range);
      pages.set(page, selections);
    };
    for (const [key, [citation]] of indexedCitations)
      if (citation.selection) add(citation.page, key, citation.selection);
    if (linkedSelection) add(linkedSelection.page, linkedSelection.key, linkedSelection.selection);
    return pages;
  }, [indexedCitations, linkedSelection]);
  const { referencesByPage, citationsByTarget } = useMemo(() => {
    const referencesByPage = new Map<number, PdfViewerReference[]>();
    const citationsByTarget = new Map(indexedCitations);
    for (const mark of embeddedAnnotations) {
      const marks = referencesByPage.get(mark.page) ?? [];
      marks.push(
        pendingResize?.original.annotationId === mark.annotationId && pendingResize.original.page === mark.page
          ? { ...mark, quadPoints: pendingResize.preview.quadPoints }
          : mark,
      );
      referencesByPage.set(mark.page, marks);
    }
    for (const [page, selections] of selectionsByPage) {
      const marks = referencesByPage.get(page) ?? [];
      const native = marks.slice();
      for (const [key, selection] of selections) {
        const quadPoints = measurements.get(page)?.get(key);
        const citations = indexedCitations.get(key);
        const match = quadPoints
          ? native.findIndex((mark) => mark.quadPoints && pdfQuadPointsEqual(mark.quadPoints, quadPoints))
          : -1;
        if (match >= 0) {
          const mark = marks[match];
          const target = referenceKey(mark)!;
          marks[match] = { ...mark, selectionKeys: [...(mark.selectionKeys ?? []), key] };
          if (citations) citationsByTarget.set(target, [...(citationsByTarget.get(target) ?? []), ...citations]);
        } else {
          marks.push({
            page,
            selection,
            selectionKeys: [key],
            quadPoints,
            color: DEFAULT_HIGHLIGHT,
            fill: DEFAULT_HIGHLIGHT_FILL,
            temporary: !citations,
          });
        }
      }
      referencesByPage.set(page, marks);
    }
    return { referencesByPage, citationsByTarget };
  }, [embeddedAnnotations, indexedCitations, measurements, pendingResize, selectionsByPage]);
  const overlaps = useMemo(
    () =>
      activeAnnotation
        ? highlightsAt(referencesByPage.get(activeAnnotation.reference.page) ?? NO_REFERENCES, activeAnnotation.point)
        : [],
    [activeAnnotation, referencesByPage],
  );
  const overlapIndex = activeAnnotation
    ? overlaps.findIndex((mark) => referenceKey(mark) === referenceKey(activeAnnotation.reference))
    : -1;
  const hasOverlap = overlaps.length > 1 && overlapIndex >= 0;
  const matchingReferences = useMemo(() => {
    const key = selectedText
      ? selectionKey(selectedText.page, selectedText.range)
      : activeAnnotation && referenceKey(activeAnnotation.reference);
    return key ? (citationsByTarget.get(key) ?? []) : [];
  }, [citationsByTarget, activeAnnotation, selectedText]);
  const [hoveredReference, setHoveredReference] = useState<PdfReferenceHover | null>(null);
  useEffect(() => {
    const receiveHover = (event: Event) => {
      const detail = (event as CustomEvent<PdfReferenceHover>).detail;
      if (!detail || typeof detail.owner !== "string" || typeof detail.notePath !== "string") return;
      setHoveredReference((current) =>
        detail.destination ? detail : current?.owner === detail.owner ? null : current,
      );
    };
    window.addEventListener(PDF_REFERENCE_HOVER_EVENT, receiveHover);
    return () => window.removeEventListener(PDF_REFERENCE_HOVER_EVENT, receiveHover);
  }, []);
  const initialPageByFileRef = useRef({
    filePath: file.path,
    page: normalizePageNumber(restoredPage),
  });
  if (initialPageByFileRef.current.filePath !== file.path) {
    initialPageByFileRef.current = {
      filePath: file.path,
      page: normalizePageNumber(restoredPage),
    };
  }
  const requestedInitialPage = initialPageByFileRef.current.page;
  const addNotification = useSetAtom(addNotificationAtom);
  const viewerRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const selectionGestureRef = useRef<{
    pointerId: number;
    range: Range | null;
    x: number;
    y: number;
    startedOnText: boolean;
    dragged: boolean;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const textIndexRef = useRef<Array<PdfPageTextIndex | null>>([]);
  const textIndexDocumentRef = useRef<PDFDocumentProxy | null>(null);
  const pageSizesRef = useRef(new Map<number, PageSize>());
  const requestedInitialScale = clampScale(restoredView?.scale ?? 1);
  const scaleRef = useRef(requestedInitialScale);
  const currentPageRef = useRef(requestedInitialPage);
  const initialPageAppliedRef = useRef(false);
  const hasShortcutFocusRef = useRef(false);
  const pendingZoomAnchorRef = useRef<PdfViewportAnchor | null>(null);
  const indexingTimerRef = useRef(0);
  const pageTrackingTimerRef = useRef(0);
  const lastScrolledResultRef = useRef("");
  const passwordCallbackRef = useRef<((password: string | Error) => void) | null>(null);
  const renderQueueRef = useRef(new PageRenderQueue());
  const pageElementsRef = useRef(new Map<number, HTMLElement>());
  const pageObserverRef = useRef<IntersectionObserver | null>(null);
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
  const cancelManualNavigation = useCallback(() => {
    pendingFragmentRef.current = null;
    if (pagesRef.current) initialPageAppliedRef.current = true;
    const request = latestNavigationRef.current;
    if (request) {
      finishPdfDeepLink(request);
      latestNavigationRef.current = null;
      setNavigationRequest(null);
      setNavigationError(null);
    }
  }, []);
  const revealPendingFragment = useCallback((pageNumber?: number, geometryReady = false) => {
    const pending = pendingFragmentRef.current;
    const viewport = viewportRef.current;
    if (
      !pending ||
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

  const [pdfSource, setPdfSource] = useState<ReturnType<typeof createHighlightLayer> | null>(null);
  const pdfDocument = pdfSource?.document ?? null;
  const geometryClient = useMemo(() => (pdfDocument ? createPdfGeometryClient() : null), [pdfDocument]);
  useEffect(() => () => geometryClient?.dispose(), [geometryClient]);
  // Each document owns its caches, including callbacks still finishing during a refresh.
  const pageCache = useMemo(() => new Map<number, Promise<PDFPageProxy>>(), [pdfDocument]);
  const textCache = useMemo(() => new Map<number, Promise<PdfTextContent>>(), [pdfDocument]);
  const displayedTaskRef = useRef<{ path: string; task: PDFDocumentLoadingTask } | null>(null);
  const [restorableDocument, setRestorableDocument] = useState<PDFDocumentProxy | null>(null);
  const [outline, setOutline] = useState<PdfOutlineEntry[]>([]);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [loadingTask, setLoadingTask] = useState<PDFDocumentLoadingTask | null>(null);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [passwordRequest, setPasswordRequest] = useState<"needed" | "incorrect" | null>(null);
  const [password, setPassword] = useState("");
  const [firstPageSize, setFirstPageSize] = useState<PageSize>({ width: 612, height: 792 });
  const [pageSizesRevision, setPageSizesRevision] = useState(0);
  const [zoomMode, setZoomMode] = useState<PdfViewerZoomMode>(restoredView?.zoomMode ?? "width");
  const [spreadMode, setSpreadMode] = useState<PdfViewerSpreadMode>(restoredView?.spreadMode ?? "none");
  const [scale, setScale] = useState(requestedInitialScale);
  const [currentPage, setCurrentPage] = useState(requestedInitialPage);
  const [pageField, setPageField] = useState(String(requestedInitialPage));
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [indexRevision, setIndexRevision] = useState(0);
  const [indexedPages, setIndexedPages] = useState(0);
  const [activeResultKey, setActiveResultKey] = useState<string | null>(null);
  const [nearPageNumbers, setNearPageNumbers] = useState<Set<number>>(() => new Set());
  const requestOwnerRef = useRef(crypto.randomUUID());
  const navigationSubscriptionRef = useRef(0);
  const currentReaderIdRef = useRef(readerId);
  currentReaderIdRef.current = readerId;
  const currentFileRef = useRef({ path: file.path, generation: 0 });
  if (currentFileRef.current.path !== file.path)
    currentFileRef.current = { path: file.path, generation: currentFileRef.current.generation + 1 };
  const [navigationRequest, setNavigationRequest] = useState<PdfNavigationRequest | null>(null);
  const latestNavigationRef = useRef<PdfNavigationRequest | null>(null);
  const loadedSourceRevisionRef = useRef<string | null>(null);
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [navigationAttempt, setNavigationAttempt] = useState(0);
  const [slowRequest, setSlowRequest] = useState<number>();
  useEffect(() => {
    if (!navigationRequest) return;
    const timer = window.setTimeout(() => setSlowRequest(navigationRequest.requestId), 200);
    return () => window.clearTimeout(timer);
  }, [navigationRequest]);
  const annotationAnchor = useMemo(() => {
    const bounds = activeAnnotation?.bounds ?? selectedText?.bounds;
    if (!bounds) return;
    const mark = selectedMark;
    const getBoundingClientRect = () => {
      if (!mark?.quadPoints) return bounds;
      const page = pageElementsRef.current.get(mark.page);
      const viewport = page && pageViewports.get(page);
      const origin = page?.querySelector(".pdf-page-canvas")?.getBoundingClientRect();
      if (!viewport || !origin) return bounds;
      // Keep the arrows stationary while cycling through differently sized marks.
      const lines = hasOverlap
        ? overlaps.flatMap((ref) => pdfQuadPointRects(ref.quadPoints!, viewport))
        : pdfQuadPointRects(mark.quadPoints, viewport);
      if (!lines.length) return bounds;
      const left = Math.min(...lines.map((line) => line.left));
      const top = Math.min(...lines.map((line) => line.top));
      const right = Math.max(...lines.map((line) => line.left + line.width));
      const bottom = Math.max(...lines.map((line) => line.top + line.height));
      return new DOMRect(origin.left + left, origin.top + top, right - left, bottom - top);
    };
    return { current: { getBoundingClientRect } };
  }, [activeAnnotation, selectedMark, selectedText, hasOverlap, overlaps]);
  useEffect(() => {
    if (!linkedSelection) return;
    if (indexedCitations.has(linkedSelection.key)) {
      setLinkedSelection(null);
      return;
    }
    const timer = window.setTimeout(() => setLinkedSelection(null), 2400);
    return () => window.clearTimeout(timer);
  }, [linkedSelection, indexedCitations]);

  currentPageRef.current = currentPage;

  const showReferencePopover = useCallback(
    (target: PdfReferencePopoverTarget, invocation: "pointer" | "keyboard", invoker: HTMLElement | null = null) => {
      const next = { open: true, target, invocation, invoker, owner: interactionOwnerRef.current };
      pickerDismissalRef.current = null;
      referencePopoverRef.current = next;
      setReferencePopover(next);
      setCopyFallback("");
    },
    [],
  );
  useEffect(() => {
    const ref = activeAnnotation?.reference;
    if (ref?.selection && !ref.annotationId && !citationsByTarget.has(selectionKey(ref.page, ref.selection))) {
      closeReferencePopover(activeAnnotation ?? undefined, "invalidated");
    }
  }, [activeAnnotation, citationsByTarget, closeReferencePopover]);
  const targetIsCurrent = useCallback((target: PdfReferencePopoverTarget) => {
    const current = referencePopoverRef.current;
    return current?.open && current.target === target && current.owner === interactionOwnerRef.current;
  }, []);

  const captureSelection = useCallback(
    (invocation: "pointer" | "keyboard" = "pointer") => {
      const selection = window.getSelection();
      const anchor = selection?.anchorNode;
      const page = (
        anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as Element) : anchor?.parentElement
      )?.closest<HTMLElement>(".pdf-page");
      if (!page || !viewerRef.current?.contains(page)) {
        closeReferencePopover();
        return;
      }
      const range = pdfSelectionFromDom(selection, page);
      const pageNumber = Number(page.dataset.pageNumber);
      const domRange = selection?.rangeCount ? selection.getRangeAt(0) : null;
      if (!range || !domRange || !Number.isSafeInteger(pageNumber)) {
        if (domRange && !domRange.collapsed && !page.contains(domRange.commonAncestorContainer))
          setSelectionHint("Select on one page to highlight.");
        closeReferencePopover();
        return;
      }
      const lines = Array.from(domRange.getClientRects()).filter((rect) => rect.width && rect.height);
      const backwards = anchor === domRange.endContainer && selection?.anchorOffset === domRange.endOffset;
      const bounds = (backwards ? lines[0] : lines.at(-1)) ?? page.getBoundingClientRect();
      const viewport = pageViewports.get(page);
      const quadPoints = viewport ? pdfSelectionQuadPoints(page, range, viewport) : [];
      setSelectionHint("");
      showReferencePopover({ kind: "selection", page: pageNumber, range, bounds, quadPoints }, invocation);
    },
    [closeReferencePopover, showReferencePopover],
  );

  useEffect(() => onPageChange?.(currentPage), [currentPage, onPageChange]);
  useLayoutEffect(() => {
    setReferencePopover(null);
    referencePopoverRef.current = null;
    setHighlightsOpen(false);
    selectionGestureRef.current = null;
    setLinkedSelection(null);
    setLinkedAnnotation(null);
    setSelectionHint("");
  }, [sourceRevision]);
  const invalidateReferencePopover = useCallback(() => {
    selectionGestureRef.current = null;
    viewerRef.current?.removeAttribute("data-reference-hover");
    closeReferencePopover(undefined, "invalidated");
  }, [closeReferencePopover]);
  useLayoutEffect(() => {
    cancelPendingReveal();
  }, [cancelPendingReveal, sourceRevision]);
  useLayoutEffect(() => {
    invalidateReferencePopover();
  }, [invalidateReferencePopover, scale, spreadMode]);
  useEffect(() => {
    const pane = tabId ? panes.find((candidate) => candidate.tabs.includes(tabId)) : undefined;
    if (pane && (pane.id !== activePaneId || pane.activeTabId !== tabId)) {
      invalidateReferencePopover();
      cancelPendingReveal();
    }
  }, [activePaneId, cancelPendingReveal, invalidateReferencePopover, panes, tabId]);
  useEffect(() => {
    const selectionChanged = () => {
      const picker = referencePopoverRef.current;
      if (
        !picker?.open ||
        picker.target.kind !== "selection" ||
        popoverContentRef.current?.contains(document.activeElement)
      )
        return;
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !viewerRef.current?.contains(selection.anchorNode))
        invalidateReferencePopover();
    };
    document.addEventListener("selectionchange", selectionChanged);
    window.addEventListener("blur", invalidateReferencePopover);
    return () => {
      document.removeEventListener("selectionchange", selectionChanged);
      window.removeEventListener("blur", invalidateReferencePopover);
      referencePopoverRef.current = null;
      pendingFragmentRef.current = null;
    };
  }, [invalidateReferencePopover]);
  useEffect(
    () => onViewStateChange?.({ scale, spreadMode, zoomMode }),
    [onViewStateChange, scale, spreadMode, zoomMode],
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

  const normalizedQuery = normalizePdfSearchQuery(query);
  const notifyError = useCallback(
    (title: string, message: string) =>
      addNotification({
        id: crypto.randomUUID(),
        level: NotificationLevel.ERROR,
        title,
        message,
        path: file.path,
        timestamp: Date.now(),
      }),
    [addNotification, file.path],
  );

  const persistReference = useCallback(
    async (target: PdfReferencePopoverTarget, color: PdfReferenceColor, resizedPoints?: number[]) => {
      const reference: PdfViewerReference =
        target.kind === "annotation"
          ? target.reference
          : {
              page: target.page,
              selection: target.range,
              quadPoints: target.quadPoints,
            };
      if (annotationSaveRef.current) throw new Error("A PDF highlight is already being saved.");
      const expectedVersion = annotationVersionRef.current;
      if (!expectedVersion || !pdfDocument || loadedSourceRevisionRef.current !== sourceRevision)
        throw new Error(annotationErrorRef.current ?? "Reload the PDF before saving highlights.");
      const generation = currentFileRef.current.generation;
      annotationSaveRef.current = true;
      setAnnotationBusy(true);
      if (resizedPoints)
        setPendingResize({ original: reference, preview: { ...reference, quadPoints: resizedPoints } });
      try {
        let quadPoints = resizedPoints ?? reference.quadPoints;
        if (!quadPoints && reference.selection) {
          const page = pageElementsRef.current.get(reference.page);
          const viewport = page && pageViewports.get(page);
          if (page && viewport) quadPoints = pdfSelectionQuadPoints(page, reference.selection, viewport);
        }
        let annotationId = reference.annotationId;
        let contents = "";
        if (!quadPoints?.length) throw new Error("The selected PDF text could not be measured. Select it again.");
        if (reference.selection) {
          const page = await pdfDocument.getPage(reference.page);
          const items = textItemsFromContent(await page.getTextContent({ includeMarkedContent: true }));
          const ranges = resolvePdfTextSelectionRanges(reference.selection, items)?.ranges;
          if (!ranges?.length) throw new Error("The selected PDF text no longer exists on this page.");
          contents = pdfPassageText(items, ranges);
          if (!annotationId) {
            const matches = embeddedAnnotations.filter(
              (a) => a.page === reference.page && pdfQuadPointsEqual(a.quadPoints, quadPoints),
            );
            if (matches.length > 1)
              throw new Error(
                "Several saved highlights cover this text. Click a highlight to choose which one to change.",
              );
            annotationId = matches[0]?.annotationId;
          }
        }
        if (currentFileRef.current.generation !== generation || interactionOwnerRef.current !== sourceRevision)
          throw new Error("The PDF changed before the highlight was saved.");
        const result = await savePdfAnnotation({
          path: file.path,
          expectedVersion,
          page: reference.page,
          annotationId,
          ...(resizedPoints ? { quadPoints } : { color }),
          ...(!annotationId ? { quadPoints, contents } : {}),
        });
        if (!result.success) throw new Error(result.error);
        if (currentFileRef.current.generation === generation && interactionOwnerRef.current === sourceRevision) {
          annotationVersionRef.current = result.version;
          localVersions.current = [...localVersions.current.slice(-15), result.version];
          const saved: ViewerHighlight = {
            page: reference.page,
            annotationId: result.annotationId,
            fill:
              resizedPoints && annotationId
                ? (reference.fill ?? pdfSource?.fills.get(annotationId))
                : highlightFill(color),
            quadPoints,
            color,
            contents:
              embeddedAnnotations.find((mark) => mark.page === reference.page && mark.annotationId === annotationId)
                ?.contents ?? contents,
          };
          setEmbeddedAnnotations((annotations) =>
            annotationId
              ? annotations.map((mark) =>
                  mark.page === reference.page && mark.annotationId === annotationId ? saved : mark,
                )
              : [...annotations, saved],
          );
          const picker = referencePopoverRef.current;
          if (picker && targetIsCurrent(target)) {
            const next: PdfReferencePopoverState = {
              ...picker,
              target: {
                kind: "annotation",
                reference: saved,
                bounds: target.bounds,
                point: target.kind === "annotation" ? target.point : undefined,
              },
            };
            referencePopoverRef.current = next;
            setReferencePopover(next);
            setCopyFallback("");
            if (target.kind === "selection") window.getSelection()?.removeAllRanges();
          }
        } else {
          throw new Error("The highlight was saved in the previous PDF. Reopen it to copy its reference.");
        }
      } finally {
        annotationSaveRef.current = false;
        setAnnotationBusy(false);
        setPendingResize(null);
      }
    },
    [embeddedAnnotations, file.path, pdfSource, pdfDocument, sourceRevision, targetIsCurrent],
  );

  const copyReference = async (reference: PdfViewerReference, target?: PdfReferencePopoverTarget) => {
    let { annotationId, selection } = reference;
    const direct = annotationId?.startsWith("pdfobj:");
    if (direct) {
      const page = pageElementsRef.current.get(reference.page);
      const viewport = page && pageViewports.get(page);
      selection =
        page && viewport && reference.quadPoints
          ? pdfAnnotationSelection(page, reference.quadPoints, viewport)
          : undefined;
      annotationId = undefined;
    }
    const markdown = pdfReferenceMarkdown(file.relativePath, reference.page, selection, annotationId);
    try {
      await navigator.clipboard.writeText(markdown);
      if (target && targetIsCurrent(target)) closeReferencePopover(target, "action");
      const pageOnly = !selection && !annotationId;
      addNotification({
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        level: NotificationLevel.INFO,
        title: pageOnly ? "Page link copied" : "Reference copied",
        message: direct && pageOnly ? "This highlight has no portable ID or matching text range." : undefined,
        timeout: direct && pageOnly ? 4000 : 1400,
      });
    } catch (error) {
      if (target && targetIsCurrent(target)) setCopyFallback(markdown);
      notifyError("Could not copy PDF reference", errorMessage(error));
    }
  };

  const saveHighlight = async (color: PdfReferenceColor) => {
    const target = referencePopover?.target;
    if (!target) return;
    try {
      await persistReference(target, color);
    } catch (error) {
      notifyError(
        target.kind === "annotation" && target.reference.annotationId
          ? "Could not change PDF reference color"
          : "Could not save PDF highlight",
        errorMessage(error),
      );
    }
  };

  useEffect(
    () => () => {
      const displayed = displayedTaskRef.current;
      displayedTaskRef.current = null;
      void displayed?.task.destroy();
    },
    [file.path],
  );

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    let taskAdopted = false;
    let annotationSnapshot: { version: WorkspaceFileVersion; annotations: PdfAnnotation[] } | null = null;
    let annotationError: string | null = null;
    const isRefresh = displayedTaskRef.current?.path === file.path;
    const restorePage = requestedInitialPage;
    if (!isRefresh) {
      initialPageAppliedRef.current = false;
      pendingZoomAnchorRef.current = null;
      setRestorableDocument(null);
      loadedSourceRevisionRef.current = null;
      setPdfSource(null);
      renderQueueRef.current.clear();
      textIndexRef.current = [];
      textIndexDocumentRef.current = null;
      pageSizesRef.current.clear();
      setPageSizesRevision((revision) => revision + 1);
      setIsSearchOpen(false);
      setQuery("");
      setActiveResultKey(null);
      setIndexedPages(0);
      setIndexRevision((revision) => revision + 1);
    }
    setLoadingTask(null);
    setLoadError(null);
    setLoadProgress(null);
    setPasswordRequest(null);
    setPassword("");
    passwordCallbackRef.current = null;

    void (async () => {
      if (typeof window.api.readPdfAnnotations === "function") {
        try {
          const result = await readPdfAnnotations(file.path);
          if (result.success) {
            annotationSnapshot = result;
            return result;
          }
          annotationError = result.error;
        } catch (error) {
          annotationError = errorMessage(error);
        }
      }
      return readBinaryFile(file.path);
    })()
      .then(async (result) => {
        if (cancelled) return;
        if (!result.success) {
          setLoadError(result.error);
          return;
        }

        const data = result.content instanceof Uint8Array ? result.content : new Uint8Array(result.content);
        setLoadProgress({ loaded: data.byteLength, total: data.byteLength });
        task = getDocument({
          data,
          cMapUrl: `${PDF_ASSET_BASE_URL}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${PDF_ASSET_BASE_URL}standard_fonts/`,
          iccUrl: `${PDF_ASSET_BASE_URL}iccs/`,
          wasmUrl: `${PDF_ASSET_BASE_URL}wasm/`,
          enableXfa: true,
        });
        setLoadingTask(task);
        task.onProgress = (progress) => {
          if (!cancelled) setLoadProgress(progress);
        };
        task.onPassword = (updatePassword, reason) => {
          if (cancelled) return;
          passwordCallbackRef.current = updatePassword;
          setPasswordRequest(reason === PasswordResponses.INCORRECT_PASSWORD ? "incorrect" : "needed");
        };
        void task.promise
          .then((document) => {
            if (cancelled) return;
            if (document.isPureXfa) {
              setLoadError("This PDF uses a pure XFA form that the embedded viewer cannot display safely.");
              setLoadingTask(null);
              return;
            }
            const restoredPage = Math.min(document.numPages, isRefresh ? currentPageRef.current : restorePage);
            currentPageRef.current = restoredPage;
            setCurrentPage(restoredPage);
            setPageField(String(restoredPage));
            loadedSourceRevisionRef.current = sourceRevision;
            annotationVersionRef.current = annotationSnapshot?.version ?? null;
            annotationErrorRef.current = annotationError;
            setMeasurements(new Map());
            setEmbeddedAnnotations(annotationSnapshot?.annotations ?? []);
            const previous = displayedTaskRef.current;
            displayedTaskRef.current = { path: file.path, task: task! };
            taskAdopted = true;
            setPdfSource(createHighlightLayer(document, annotationSnapshot?.annotations ?? []));
            setPasswordRequest(null);
            setLoadingTask(null);
            if (previous?.task !== task) void previous?.task.destroy();
          })
          .catch((error) => {
            if (cancelled) return;
            setLoadError(errorMessage(error));
            setLoadingTask(null);
          });
      })
      .catch((error) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });

    return () => {
      cancelled = true;
      passwordCallbackRef.current?.(new Error("PDF viewer closed"));
      passwordCallbackRef.current = null;
      if (!taskAdopted) void task?.destroy();
    };
  }, [file.path, requestedInitialPage, sourceRevision]);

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
        let low = 0;
        let high = pages.length - 1;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          const page = pages.item(middle) as HTMLElement | null;
          if (page && page.offsetTop <= contentY) low = middle + 1;
          else high = middle - 1;
        }

        let nearestDistance = Number.POSITIVE_INFINITY;
        const candidateStart = Math.max(0, high - 3);
        const candidateEnd = Math.min(pages.length - 1, low + 3);
        for (let index = candidateStart; index <= candidateEnd; index += 1) {
          const candidate = pages.item(index) as HTMLElement | null;
          if (!candidate) continue;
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

  // Capture before React removes the page elements. Loading/error mounts must not
  // overwrite the previous reading position with an empty viewport.
  const rememberPositionRef = useRef(() => {});
  rememberPositionRef.current = () => {
    if (!initialPageAppliedRef.current) return;
    const anchor = readViewportAnchor();
    if (anchor) {
      const position: PdfViewPosition = {
        kind: "pdf",
        page: currentPageRef.current,
        anchor,
        scale: scaleRef.current,
        zoomMode,
        spreadMode,
      };
      savePosition(position);
      saveSessionPosition({
        ...position,
        anchor: { ...anchor, pageX: clampUnit(anchor.pageX), pageY: clampUnit(anchor.pageY) },
      });
    }
  };
  useLayoutEffect(() => () => rememberPositionRef.current(), [savePosition]);
  const schedulePositionCapture = useWorkspaceViewPositionCapture(() => rememberPositionRef.current());
  useEffect(() => {
    schedulePositionCapture();
  }, [currentPage, scale, spreadMode, zoomMode, schedulePositionCapture]);

  useEffect(() => {
    if (!pdfDocument) return;
    let cancelled = false;
    const target = requestedInitialPage;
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
    void Promise.all([
      getPage(1).then((first) => rememberSize(1, first)),
      getPage(Math.min(target, pdfDocument.numPages)).then((anchor) =>
        rememberSize(Math.min(target, pdfDocument.numPages), anchor),
      ),
    ])
      .then(() => {
        if (cancelled) return;
        setRestorableDocument(pdfDocument);
      })
      .catch(() => {
        if (!cancelled) setRestorableDocument(pdfDocument);
      });
    return () => {
      cancelled = true;
    };
  }, [getPage, pdfDocument, requestedInitialPage, readViewportAnchor]);

  const recordPageSize = useCallback(
    (pageNumber: number, size: PageSize) => {
      const previous = pageSizesRef.current.get(pageNumber);
      if (previous && almostEqual(previous.width, size.width) && almostEqual(previous.height, size.height)) return;
      if (initialPageAppliedRef.current) pendingZoomAnchorRef.current = readViewportAnchor() ?? null;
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
        setNearPageNumbers((current) => {
          let next = current;
          for (const entry of entries) {
            const pageNumber = Number((entry.target as HTMLElement).dataset.pageNumber);
            if (!pageNumber || current.has(pageNumber) === entry.isIntersecting) continue;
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
      observer.disconnect();
      if (pageObserverRef.current === observer) pageObserverRef.current = null;
    };
  }, [pdfDocument]);

  useEffect(() => {
    if (!pdfDocument || !normalizedQuery) return;
    let cancelled = false;
    const replacingIndex = !!textIndexDocumentRef.current && textIndexDocumentRef.current !== pdfDocument;
    const index =
      textIndexDocumentRef.current === pdfDocument
        ? textIndexRef.current
        : Array.from<PdfPageTextIndex | null>({ length: pdfDocument.numPages }).fill(null);
    const pagesToIndex = Array.from({ length: pdfDocument.numPages }, (_, index) => index + 1);
    let nextPageIndex = 0;
    let completedPages = index.filter((entry) => entry !== null).length;
    const publishIndex = () => {
      textIndexRef.current = index;
      textIndexDocumentRef.current = pdfDocument;
      setIndexedPages(completedPages);
      setIndexRevision((revision) => revision + 1);
    };

    const commitProgress = () => {
      // Keep the active occurrence stable while a changed document is reindexed.
      if (cancelled || replacingIndex || indexingTimerRef.current) return;
      indexingTimerRef.current = window.setTimeout(() => {
        indexingTimerRef.current = 0;
        if (cancelled) return;
        publishIndex();
      }, 100);
    };

    const indexPages = async () => {
      while (!cancelled && nextPageIndex < pagesToIndex.length) {
        const pageNumber = pagesToIndex[nextPageIndex++];
        if (index[pageNumber - 1]) continue;
        try {
          const content = await getTextContent(pageNumber);
          if (cancelled) return;
          index[pageNumber - 1] = createPdfPageTextIndex(textItemsFromContent(content));
        } catch (error) {
          if (cancelled) return;
          console.warn(`Could not index text on PDF page ${pageNumber}:`, error);
          index[pageNumber - 1] = createPdfPageTextIndex([]);
        }
        completedPages += 1;
        commitProgress();
      }
    };

    void indexPages().then(() => {
      if (!cancelled) {
        if (indexingTimerRef.current) window.clearTimeout(indexingTimerRef.current);
        indexingTimerRef.current = 0;
        publishIndex();
      }
    });

    return () => {
      cancelled = true;
      if (indexingTimerRef.current) window.clearTimeout(indexingTimerRef.current);
      indexingTimerRef.current = 0;
    };
  }, [getTextContent, normalizedQuery, pdfDocument]);

  const recomputeFitScale = useCallback(
    (mode: Exclude<PdfViewerZoomMode, "custom">) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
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
    [captureZoomAnchor, currentPage, firstPageSize, pageSizesRevision, pdfDocument?.numPages, spreadMode],
  );

  useLayoutEffect(() => {
    if (!pdfDocument || !viewportRef.current) return;
    const recomputeAfterResize = () => {
      if (document.body.classList.contains("pane-resizing") || zoomMode === "custom") return;
      recomputeFitScale(zoomMode);
    };
    recomputeAfterResize();
    // Sidebar transitions report a new size on every frame. Keep the existing
    // canvas during that motion and rasterize once the viewport has settled.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleFitAfterResize = () => {
      invalidateReferencePopover();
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
      clearTimeout(resizeTimer);
      observer.disconnect();
      window.removeEventListener("resize", scheduleFitAfterResize);
    };
  }, [invalidateReferencePopover, pdfDocument, recomputeFitScale, zoomMode]);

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
    if (!anchor || !almostEqual(scale, scaleRef.current)) return;
    pendingZoomAnchorRef.current = null;
    applyViewportAnchor(anchor);
  }, [applyViewportAnchor, scale, pageSizesRevision, firstPageSize]);

  const useCustomScale = useCallback(
    (requestedScale: number, localX?: number, localY?: number) => {
      const oldScale = scaleRef.current;
      const nextScale = clampScale(requestedScale);
      if (almostEqual(oldScale, nextScale)) return;
      captureZoomAnchor(localX, localY);
      scaleRef.current = nextScale;
      setZoomMode("custom");
      setScale(nextScale);
    },
    [captureZoomAnchor],
  );

  const selectFitMode = (mode: Exclude<PdfViewerZoomMode, "custom">) => {
    setZoomMode(mode);
    recomputeFitScale(mode);
  };

  const handleNativeZoomShortcut = useCallback(
    (shortcut: ZoomShortcut) => {
      if (!hasShortcutFocusRef.current) return;
      if (shortcut === "in") useCustomScale(scaleRef.current * ZOOM_STEP);
      else if (shortcut === "out") useCustomScale(scaleRef.current / ZOOM_STEP);
      else {
        setZoomMode("width");
        recomputeFitScale("width");
      }
    },
    [recomputeFitScale, useCustomScale],
  );

  useEffect(() => window.api.onPdfZoomShortcut(handleNativeZoomShortcut), [handleNativeZoomShortcut]);

  const setShortcutFocus = useCallback((focused: boolean) => {
    if (hasShortcutFocusRef.current === focused) return;
    hasShortcutFocusRef.current = focused;
    window.api.setPdfViewerShortcutFocus(focused);
  }, []);

  const ownsViewerNode = useCallback(
    (target: EventTarget | null) =>
      target instanceof Node &&
      Boolean(viewerRef.current?.contains(target) || popoverContentRef.current?.contains(target)),
    [],
  );

  useEffect(() => {
    const releaseShortcutFocus = (event: globalThis.PointerEvent) => {
      if (!ownsViewerNode(event.target)) {
        selectionGestureRef.current = null;
        cancelManualNavigation();
        closeReferencePopover();
        if (hasShortcutFocusRef.current) setShortcutFocus(false);
      }
    };
    document.addEventListener("pointerdown", releaseShortcutFocus, true);
    return () => {
      document.removeEventListener("pointerdown", releaseShortcutFocus, true);
      setShortcutFocus(false);
    };
  }, [cancelManualNavigation, closeReferencePopover, ownsViewerNode, setShortcutFocus]);

  const claimShortcutFocus = (event: PointerEvent<HTMLElement>) => {
    if (!ownsViewerNode(event.target)) return;
    setShortcutFocus(true);
    if (
      !(event.target instanceof HTMLElement) ||
      event.target.closest("button, input, select, textarea, a[href], [contenteditable=true]") !== null
    )
      return;
    viewportRef.current?.focus({ preventScroll: true });
  };

  const referenceAtPoint = (event: { target: EventTarget | null; clientX: number; clientY: number }) => {
    if (!(event.target instanceof Element) || !viewerRef.current?.contains(event.target)) return null;
    if (event.target.closest("a[href], input, select, textarea, [contenteditable=true]")) return null;
    const page = event.target.closest<HTMLElement>(".pdf-page");
    if (!page) return null;
    for (const paint of page.querySelectorAll<HTMLElement>(".pdf-reference-highlight[data-reference-index]")) {
      if (pdfHighlightContains(paint, event.clientX, event.clientY)) return { page, paint };
    }
    return null;
  };

  const showHit = (
    page: HTMLElement,
    reference: PdfViewerReference,
    point: HighlightPoint | undefined,
    invocation: "pointer" | "keyboard",
  ) => {
    const index = referencesByPage.get(reference.page)?.indexOf(reference);
    const button = page.querySelector<HTMLButtonElement>(`button[data-reference-index="${index}"]`);
    if (!button) return;
    showReferencePopover(
      { kind: "annotation", reference, bounds: button.getBoundingClientRect(), point },
      invocation,
      button,
    );
  };

  const cycleOverlap = (direction: 1 | -1) => {
    if (!activeAnnotation || !hasOverlap || annotationBusy) return;
    const page = pageElementsRef.current.get(activeAnnotation.reference.page);
    const next = overlaps[(overlapIndex + direction + overlaps.length) % overlaps.length];
    if (page) showHit(page, next, activeAnnotation.point, "keyboard");
  };

  const beginSelectionGesture = (event: PointerEvent<HTMLElement>) => {
    if (
      popoverContentRef.current?.contains(event.target as Node) ||
      (event.target instanceof Element && event.target.closest(".pdf-highlight-handle"))
    )
      return;
    cancelManualNavigation();
    if (!referenceAtPoint(event)) closeReferencePopover();
    const selection = window.getSelection();
    const target = event.target instanceof Element ? event.target : null;
    // Snapshot before focus/default pointer handling can change the DOM selection.
    selectionGestureRef.current =
      event.button === 0 && target?.closest(".pdf-page")
        ? {
            pointerId: event.pointerId,
            range:
              selection && !selection.isCollapsed && selection.rangeCount === 1
                ? selection.getRangeAt(0).cloneRange()
                : null,
            x: event.clientX,
            y: event.clientY,
            startedOnText: Boolean(target.closest(".pdf-page-text [data-pdf-text-item-index]")),
            dragged: false,
          }
        : null;
    claimShortcutFocus(event);
  };

  const finishSelectionGesture = (event: PointerEvent<HTMLElement>) => {
    const gesture = selectionGestureRef.current;
    selectionGestureRef.current = null;
    if (
      !gesture ||
      gesture.pointerId !== event.pointerId ||
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      !event.target.closest(".pdf-page")
    )
      return;
    if (event.target.closest("a[href], button, input, select, textarea, [contenteditable=true]")) return;
    const selection = window.getSelection();
    const range = selection?.rangeCount === 1 ? selection.getRangeAt(0) : null;
    const previous = gesture.range;
    const unchanged =
      previous &&
      range &&
      previous.startContainer === range.startContainer &&
      previous.startOffset === range.startOffset &&
      previous.endContainer === range.endContainer &&
      previous.endOffset === range.endOffset;
    const draggedOnText =
      gesture.startedOnText &&
      (gesture.dragged || Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 4);
    // A dismissal click can retain the old range. Its pointerup must not reopen
    // the picker, while deliberately selecting the same passage must still work.
    if (draggedOnText || (!unchanged && selection && !selection.isCollapsed)) {
      captureSelection();
      return;
    }
    if (!gesture.dragged && !selection?.isCollapsed && !unchanged) return;
    if (!gesture.dragged && !draggedOnText && selection?.isCollapsed) {
      const hit = referenceAtPoint(event);
      if (!hit) return;
      const { page, paint } = hit;
      const refs = referencesByPage.get(Number(page.dataset.pageNumber)) ?? [];
      const point = highlightPoint(page, event.clientX, event.clientY);
      const hits = highlightsAt(refs, point);
      const repeat =
        referencePopover?.open &&
        hasOverlap &&
        hits.length === overlaps.length &&
        hits.every((mark, i) => referenceKey(mark) === referenceKey(overlaps[i]));
      if (repeat) cycleOverlap(1);
      else {
        const reference = hits[0] ?? refs[Number(paint.dataset.referenceIndex)];
        if (reference) showHit(page, reference, point, "pointer");
      }
    }
  };

  const searchResults = useMemo(() => {
    if (!normalizedQuery) return [];
    const results: SearchResult[] = [];
    textIndexRef.current.forEach((index, pageIndex) => {
      if (!index) return;
      for (const match of findPdfPageTextMatches(index, normalizedQuery)) {
        const pageNumber = pageIndex + 1;
        const sourceKey = match.itemRanges.map((range) => `${range.itemIndex}:${range.start}:${range.end}`).join("|");
        results.push({ key: `${pageNumber}:${sourceKey}`, pageNumber, ...match });
      }
    });
    return results;
  }, [indexRevision, normalizedQuery]);

  useEffect(() => setActiveResultKey(null), [normalizedQuery]);
  useEffect(() => {
    setActiveResultKey((current) => {
      if (!searchResults.length) return null;
      return current && searchResults.some((result) => result.key === current) ? current : searchResults[0].key;
    });
  }, [searchResults]);

  const activeResultIndex = Math.max(
    0,
    activeResultKey ? searchResults.findIndex((result) => result.key === activeResultKey) : 0,
  );

  const pageHighlights = useMemo(() => {
    const highlights = new Map<number, PageHighlight[]>();
    searchResults.forEach((result) => {
      const page = highlights.get(result.pageNumber) ?? [];
      page.push(
        ...result.itemRanges.map((range) => ({
          ...range,
          active: result.key === activeResultKey,
          resultKey: result.key,
        })),
      );
      highlights.set(result.pageNumber, page);
    });
    return highlights;
  }, [activeResultKey, searchResults]);

  const selectPage = useCallback((pageNumber: number) => {
    initialPageAppliedRef.current = true;
    pendingZoomAnchorRef.current = null;
    currentPageRef.current = pageNumber;
    setCurrentPage(pageNumber);
    setPageField(String(pageNumber));
  }, []);

  const scrollToPage = useCallback(
    (pageNumber: number, behavior: ScrollBehavior = "auto") => {
      const viewport = viewportRef.current;
      const page = viewport?.querySelector<HTMLElement>(`[data-page-number="${pageNumber}"]`);
      if (!viewport || !page) return;
      selectPage(pageNumber);
      const top = Math.max(0, page.offsetTop - 16);
      if (typeof viewport.scrollTo === "function") viewport.scrollTo({ top, behavior });
      else viewport.scrollTop = top;
    },
    [selectPage],
  );

  useLayoutEffect(() => {
    if (
      !pdfDocument ||
      restorableDocument !== pdfDocument ||
      initialPageAppliedRef.current ||
      latestNavigationRef.current ||
      !almostEqual(scale, scaleRef.current)
    )
      return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    initialPageAppliedRef.current = true;
    pendingZoomAnchorRef.current = null;
    scrollToPage(Math.min(pdfDocument.numPages, requestedInitialPage));
    if (savedPosition && initialPage === undefined) {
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

  useEffect(() => {
    const subscription = ++navigationSubscriptionRef.current;
    const accept = () => {
      const request = claimPdfDeepLink(file.path, readerId, requestOwnerRef.current);
      if (!request || latestNavigationRef.current?.requestId === request.requestId) return;
      pendingFragmentRef.current = null;
      latestNavigationRef.current = request;
      setNavigationRequest(request);
      setNavigationError(null);
    };
    accept();
    window.addEventListener(PDF_DEEP_LINK_EVENT, accept);
    return () => {
      window.removeEventListener(PDF_DEEP_LINK_EVENT, accept);
      const current = latestNavigationRef.current;
      if (current?.path === file.path)
        queueMicrotask(() => {
          // React may replay setup immediately; only a real dismissal abandons its pending destination.
          if (
            navigationSubscriptionRef.current === subscription ||
            currentFileRef.current.path !== file.path ||
            currentReaderIdRef.current !== readerId
          )
            finishPdfDeepLink(current);
        });
      latestNavigationRef.current = null;
      setNavigationRequest(null);
      setNavigationError(null);
    };
  }, [file.path, readerId]);

  const activatePdfLink = useCallback(
    (annotation: PdfLinkAnnotation) => {
      const url = annotation.url ?? annotation.unsafeUrl;
      if (url) {
        void window.api.openExternalLink(url).then((result) => {
          if (!result.success) notifyError("Could not open PDF link", "The link was rejected or could not be opened.");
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
                ? Math.min(pdfDocument.numPages, currentPageRef.current + 1)
                : annotation.action === "PrevPage"
                  ? Math.max(1, currentPageRef.current - 1)
                  : null;
        if (actionPage) scrollToPage(actionPage);
        return;
      }
      if (!annotation.dest) return;
      void (async () => {
        try {
          const destination =
            typeof annotation.dest === "string" ? await pdfDocument.getDestination(annotation.dest) : annotation.dest;
          if (!Array.isArray(destination) || !destination.length) return;
          const target = destination[0];
          const pageIndex =
            typeof target === "number"
              ? target
              : await pdfDocument.getPageIndex(target as Parameters<typeof pdfDocument.getPageIndex>[0]);
          scrollToPage(pageIndex + 1);
        } catch (error) {
          notifyError("Could not follow PDF link", errorMessage(error));
        }
      })();
    },
    [notifyError, pdfDocument, scrollToPage],
  );

  const activateOutlineEntry = useCallback(
    (entry: PdfOutlineEntry) => {
      if (!pdfDocument || !entry.dest) return;
      void (async () => {
        try {
          const destination =
            typeof entry.dest === "string" ? await pdfDocument.getDestination(entry.dest) : entry.dest;
          if (!Array.isArray(destination) || !destination.length) return;
          const target = destination[0];
          const pageIndex =
            typeof target === "number"
              ? target
              : await pdfDocument.getPageIndex(target as Parameters<typeof pdfDocument.getPageIndex>[0]);
          scrollToPage(pageIndex + 1, "smooth");
        } catch (error) {
          notifyError("Could not open outline item", errorMessage(error));
        }
      })();
    },
    [notifyError, pdfDocument, scrollToPage],
  );

  const previousSpreadModeRef = useRef(spreadMode);
  useLayoutEffect(() => {
    const changed = previousSpreadModeRef.current !== spreadMode;
    previousSpreadModeRef.current = spreadMode;
    if (pdfDocument && changed) scrollToPage(currentPageRef.current, "auto");
  }, [pdfDocument, scrollToPage, spreadMode]);

  useEffect(() => {
    const activeResult = searchResults.find((result) => result.key === activeResultKey);
    if (!activeResult) {
      lastScrolledResultRef.current = "";
      return;
    }
    const resultKey = activeResult.key;
    if (lastScrolledResultRef.current === resultKey) return;
    lastScrolledResultRef.current = resultKey;
    scrollToPage(activeResult.pageNumber);
    pendingFragmentRef.current = {
      owner: sourceRevision,
      page: activeResult.pageNumber,
      resultKey: activeResult.key,
      ranges: activeResult.itemRanges,
    };
    revealPendingFragment();
  }, [activeResultKey, revealPendingFragment, scrollToPage, searchResults, sourceRevision]);

  useEffect(() => {
    const request = navigationRequest;
    if (!request || request.path !== file.path || !pdfDocument || loadedSourceRevisionRef.current !== sourceRevision)
      return;
    const generation = currentFileRef.current.generation;
    let cancelled = false;
    let frame = 0;
    const current = () =>
      !cancelled &&
      currentFileRef.current.generation === generation &&
      latestNavigationRef.current?.requestId === request.requestId;
    const complete = () => {
      if (!current()) return;
      finishPdfDeepLink(request);
      latestNavigationRef.current = null;
      setNavigationRequest(null);
      setNavigationError(null);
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
    initialPageAppliedRef.current = true;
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
        setNearPageNumbers((pages) => new Set([...pages, targetPage]));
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
            else if (rangeKey && request.selection && !currentCitations.current.has(rangeKey))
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
              if (pageBounds.bottom <= bounds.top || pageBounds.top >= bounds.bottom) scrollToPage(targetPage);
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
    file.path,
    embeddedAnnotations,
    getPage,
    getTextContent,
    navigationAttempt,
    navigationRequest,
    notifyError,
    pdfDocument,
    recordPageSize,
    revealPendingFragment,
    scrollToPage,
    selectPage,
    sourceRevision,
  ]);

  const moveSearchResult = (direction: 1 | -1) => {
    if (!searchResults.length) return;
    cancelManualNavigation();
    const nextIndex = (activeResultIndex + direction + searchResults.length) % searchResults.length;
    const result = searchResults[nextIndex];
    if (result.key === activeResultKey) {
      // A sole occurrence still needs to be revealed after the reader scrolls
      // away; setting the same state key would never run the reveal effect.
      scrollToPage(result.pageNumber);
      pendingFragmentRef.current = {
        owner: sourceRevision,
        page: result.pageNumber,
        resultKey: result.key,
        ranges: result.itemRanges,
      };
      revealPendingFragment();
    } else setActiveResultKey(result.key);
  };

  const openSearch = useCallback(() => {
    setIsSearchOpen(true);
    searchInputRef.current?.focus();
  }, []);

  const closeSearch = useCallback((restoreViewerFocus = false) => {
    setIsSearchOpen(false);
    setQuery("");
    if (restoreViewerFocus) window.setTimeout(() => viewportRef.current?.focus(), 0);
  }, []);

  useEffect(() => {
    if (!isSearchOpen) return;
    searchInputRef.current?.focus();
    searchInputRef.current?.select();
  }, [isSearchOpen]);

  const updateCurrentPage = useCallback(() => {
    const viewport = viewportRef.current;
    const pages = pagesRef.current?.children;
    if (!viewport || !pages?.length || !initialPageAppliedRef.current) return;
    const viewportCenter = viewport.scrollTop + viewport.clientHeight / 2;
    const trackedPage = currentPageRef.current;
    let nearestPage = trackedPage;
    const currentPageElement = pageElementsRef.current.get(trackedPage);
    let nearestDistance = currentPageElement
      ? Math.abs(currentPageElement.offsetTop + currentPageElement.offsetHeight / 2 - viewportCenter)
      : Number.POSITIVE_INFINITY;

    let low = 0;
    let high = pages.length - 1;
    while (low <= high) {
      const middle = Math.floor((low + high) / 2);
      const page = pages.item(middle) as HTMLElement | null;
      if (page && page.offsetTop <= viewportCenter) low = middle + 1;
      else high = middle - 1;
    }

    const candidateStart = Math.max(0, high - 3);
    const candidateEnd = Math.min(pages.length - 1, low + 3);
    for (let index = candidateStart; index <= candidateEnd; index += 1) {
      const page = pages.item(index) as HTMLElement | null;
      if (!page) continue;
      const pageCenter = page.offsetTop + page.offsetHeight / 2;
      const distance = Math.abs(pageCenter - viewportCenter);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestPage = Number(page.dataset.pageNumber);
      }
    }
    if (nearestPage !== trackedPage) {
      currentPageRef.current = nearestPage;
      setCurrentPage(nearestPage);
      setPageField(String(nearestPage));
    }
  }, []);

  const handleViewportScroll = () => {
    invalidateReferencePopover();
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
    },
    [],
  );

  const submitPageField = () => {
    if (!pdfDocument) return;
    const pageNumber = Math.min(pdfDocument.numPages, Math.max(1, Number.parseInt(pageField, 10) || currentPage));
    scrollToPage(pageNumber);
  };

  const handleKeyboard = (event: KeyboardEvent<HTMLElement>) => {
    if (
      event.target instanceof Element &&
      event.target.closest(".pdf-highlight-handle") &&
      event.key.startsWith("Arrow")
    )
      return;
    if (
      event.target instanceof Node &&
      viewportRef.current?.contains(event.target) &&
      [
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "PageUp",
        "PageDown",
        "Home",
        "End",
        "+",
        "=",
        "-",
        "0",
      ].includes(event.key)
    ) {
      cancelManualNavigation();
      invalidateReferencePopover();
    }
    if (isShortcut("focus-mode", event)) return;
    if (isShortcut("find-note", event)) {
      event.preventDefault();
      if (isSearchOpen) closeSearch(true);
      else openSearch();
      return;
    }
    if (
      event.target instanceof HTMLElement &&
      event.target.closest("input, textarea, select, [contenteditable=true], [role=dialog]")
    )
      return;
    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      useCustomScale(scaleRef.current * ZOOM_STEP);
    } else if (event.key === "-") {
      event.preventDefault();
      useCustomScale(scaleRef.current / ZOOM_STEP);
    } else if (event.key === "0") {
      event.preventDefault();
      selectFitMode("width");
    } else if (event.key === "ArrowLeft" && pdfDocument && currentPage > 1) {
      event.preventDefault();
      scrollToPage(currentPage - 1);
    } else if (event.key === "ArrowRight" && pdfDocument && currentPage < pdfDocument.numPages) {
      event.preventDefault();
      scrollToPage(currentPage + 1);
    }
  };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const handleWheel = (event: globalThis.WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = viewport.getBoundingClientRect();
      const multiplier = Math.exp(-event.deltaY * 0.0025);
      useCustomScale(scaleRef.current * multiplier, event.clientX - bounds.left, event.clientY - bounds.top);
    };
    viewport.addEventListener("wheel", handleWheel, { passive: false });
    return () => viewport.removeEventListener("wheel", handleWheel);
  }, [useCustomScale]);

  const openExternal = async () => {
    const result = await openInDefaultApp(file.path);
    if (!result.success) notifyError("Could not open PDF", result.error);
  };
  const retry = () => {
    setLoadError(null);
    setReloadRevision((revision) => revision + 1);
  };

  const submitPassword = (event: FormEvent) => {
    event.preventDefault();
    if (!password || !passwordCallbackRef.current) return;
    const callback = passwordCallbackRef.current;
    passwordCallbackRef.current = null;
    setPasswordRequest(null);
    callback(password);
    setPassword("");
  };

  const pageCount = pdfDocument?.numPages ?? 0;
  const activeResult = searchResults[activeResultIndex];
  const progressPercent =
    loadProgress?.total && loadProgress.total > 0 ? Math.round((loadProgress.loaded / loadProgress.total) * 100) : null;
  const activateReference = useCallback(
    (reference: PdfViewerReference, anchor: HTMLElement, invocation: "pointer" | "keyboard") => {
      const bounds = anchor.getBoundingClientRect();
      const page = anchor.closest<HTMLElement>(".pdf-page");
      const point =
        page && bounds.width && bounds.height
          ? highlightPoint(page, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)
          : undefined;
      showReferencePopover({ kind: "annotation", reference, bounds, point }, invocation, anchor);
    },
    [showReferencePopover],
  );
  const canEditHighlight = !!annotationVersionRef.current && loadedSourceRevisionRef.current === sourceRevision;
  const [resizingHighlight, setResizingHighlight] = useState(false);
  const selectedHighlight = useMemo<SelectedHighlight | undefined>(() => {
    const mark = selectedMark;
    if (!referencePopover?.open || !activeAnnotation || !mark?.quadPoints || !mark.color) return;
    const color = mark.color;
    return {
      id: referenceKey(mark)!,
      fill: mark.fill ?? pdfSource?.fills.get(mark.annotationId ?? "") ?? highlightFill(color),
      quadPoints: mark.quadPoints,
      editable: canEditHighlight && !!mark.annotationId,
      busy: annotationBusy,
      onDrag: setResizingHighlight,
      onResize: (quadPoints) => {
        if (!targetIsCurrent(activeAnnotation)) return;
        void persistReference(activeAnnotation, color, quadPoints).catch((error) =>
          notifyError("Could not resize PDF highlight", errorMessage(error)),
        );
      },
    };
  }, [
    activeAnnotation,
    selectedMark,
    referencePopover?.open,
    canEditHighlight,
    pdfSource,
    annotationBusy,
    targetIsCurrent,
    persistReference,
    notifyError,
  ]);
  const renderedPages = useMemo(() => {
    if (!pdfDocument || !pdfSource) return null;
    const hovered =
      hoveredReference &&
      noteReferences.find(
        (note) => note.notePath === hoveredReference.notePath && note.destination === hoveredReference.destination,
      );
    const hoveredKey = hovered && referenceKey(hovered);
    return Array.from({ length: pdfDocument.numPages }, (_, index) => {
      const pageNumber = index + 1;
      const pageReferences = referencesByPage.get(pageNumber) ?? NO_REFERENCES;
      const matchingIndexes = hoveredKey
        ? pageReferences.flatMap((ref, i) =>
            referenceKey(ref) === hoveredKey || ref.selectionKeys?.includes(hoveredKey) ? [i] : [],
          )
        : NO_HOVERED_REFERENCES;
      return (
        <PDFPage
          key={pageNumber}
          pageNumber={pageNumber}
          externalRetryRevision={navigationAttempt}
          scale={scale}
          fallbackSize={pageSizesRef.current.get(pageNumber) ?? firstPageSize}
          getPage={getPage}
          getTextContent={getTextContent}
          highlights={pageHighlights.get(pageNumber) ?? NO_HIGHLIGHTS}
          references={pageReferences}
          selections={selectionsByPage.get(pageNumber)}
          onMeasureSelections={onMeasureSelections}
          hoveredReferenceIndexes={matchingIndexes.length ? matchingIndexes : NO_HOVERED_REFERENCES}
          capturedSelection={
            referencePopover?.open && selectedText?.page === pageNumber ? selectedText.quadPoints : undefined
          }
          highlightFills={pdfSource.fills}
          selectedHighlight={activeAnnotation?.reference.page === pageNumber ? selectedHighlight : undefined}
          linkedAnnotationId={
            linkedAnnotation?.page === pageNumber &&
            linkedAnnotation.annotationId !== activeAnnotation?.reference.annotationId
              ? linkedAnnotation.annotationId
              : null
          }
          onActivateReference={activateReference}
          onHighlightsReady={revealPendingFragment}
          onPageSize={recordPageSize}
          evictPage={evictPage}
          renderQueue={renderQueueRef.current}
          geometryClient={geometryClient!}
          scrollRootRef={viewportRef}
          activateLink={activatePdfLink}
          isNearViewport={nearPageNumbers.has(pageNumber)}
          registerPageElement={registerPageElement}
        />
      );
    });
  }, [
    activatePdfLink,
    activateReference,
    evictPage,
    firstPageSize,
    getPage,
    geometryClient,
    getTextContent,
    nearPageNumbers,
    navigationAttempt,
    pageSizesRevision,
    pageHighlights,
    referencesByPage,
    selectionsByPage,
    onMeasureSelections,
    noteReferences,
    selectedText,
    selectedHighlight,
    pdfSource,
    activeAnnotation,
    referencePopover?.open,
    hoveredReference,
    linkedAnnotation,
    pdfDocument,
    recordPageSize,
    registerPageElement,
    revealPendingFragment,
    scale,
  ]);

  const panelRows = useMemo(() => {
    if (!highlightsOpen) return [];
    return Array.from(referencesByPage.entries())
      .sort(([a], [b]) => a - b)
      .flatMap(([page, refs]) =>
        refs
          .filter((ref) => !ref.temporary)
          .map((ref) => {
            const key = referenceKey(ref)!;
            const citations = citationsByTarget.get(key) ?? [];
            return {
              key,
              page,
              reference: ref,
              citations,
              title: ref.contents || citations[0]?.occurrence?.excerpt || citations[0]?.label || "Highlight",
            };
          }),
      );
  }, [referencesByPage, citationsByTarget, highlightsOpen]);
  const revealCitation = async (ref: (typeof noteReferences)[number]) => {
    const note = findItemNode(fileTree, ref.notePath);
    try {
      if (!note || !(await openPdfNote(note, ref))) throw new Error("The destination note could not be opened.");
      if (viewerRef.current && viewerRef.current.clientWidth < 600) setHighlightsOpen(false);
      closeReferencePopover(undefined, "outside");
    } catch (error) {
      notifyError("Could not open citation", errorMessage(error));
    }
  };
  const renderBacklinks = (citations: typeof noteReferences) => {
    if (!citations.length) return null;
    const groups = new Map<string, typeof citations>();
    const titles = new Map<string, number>();
    for (const ref of citations) {
      const group = groups.get(ref.notePath);
      if (group) group.push(ref);
      else {
        const name = ref.noteRelativePath.split("/").at(-1)!;
        titles.set(name, (titles.get(name) ?? 0) + 1);
        groups.set(ref.notePath, [ref]);
      }
    }
    return (
      <ul className="pdf-backlinks" aria-label="Referenced in">
        {Array.from(groups.values(), (group) => {
          const path = group[0].noteRelativePath;
          const name = path.split("/").at(-1)!;
          const title = (titles.get(name) === 1 ? name : path).replace(/\.md$/i, "");
          group.sort((a, b) => a.line - b.line || (a.occurrence?.from ?? 0) - (b.occurrence?.from ?? 0));
          let ordinal = 0;
          return group.map((ref, i) => {
            ordinal = group[i - 1]?.line === ref.line ? ordinal + 1 : 1;
            const repeated = ordinal > 1 || group[i + 1]?.line === ref.line;
            const location = repeated ? `Line ${ref.line} · ${ordinal}` : `Line ${ref.line}`;
            return (
              <li key={ref.notePath + ":" + (ref.occurrence?.from ?? i)}>
                <PdfButton
                  className="pdf-backlink"
                  aria-label={`Open ${title}${group.length > 1 ? ", " + location : ""}`}
                  onClick={() => void revealCitation(ref)}
                >
                  <IconFileText size={14} aria-hidden="true" />
                  <span>{title}</span>
                  {group.length > 1 && <small>{location}</small>}
                  <IconArrowUpRight size={13} aria-hidden="true" />
                </PdfButton>
              </li>
            );
          });
        })}
      </ul>
    );
  };
  const highlightColor = activeAnnotation?.reference.color;
  const toolbar = (
    <header className="pdf-viewer-toolbar">
      <span className="pdf-viewer-outline-trigger" title={outline.length ? undefined : "No contents in this PDF"}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!pdfDocument || !outline.length}
          aria-label={
            outline.length ? (outlineOpen ? "Hide document outline" : "Show document outline") : "No document contents"
          }
          title={outline.length ? (outlineOpen ? "Hide document outline" : "Show document outline") : undefined}
          aria-pressed={outlineOpen}
          onClick={() => {
            setHighlightsOpen(false);
            setOutlineOpen((open) => !open);
          }}
        >
          <IconListUnordered size={14} aria-hidden="true" />
        </Button>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-pressed={highlightsOpen}
        disabled={!pdfDocument}
        onClick={() => {
          setOutlineOpen(false);
          setHighlightsOpen(!highlightsOpen);
        }}
      >
        Highlights
      </Button>
      <div className="pdf-viewer-page-controls" aria-label="Page navigation">
        <Button
          className="pdf-viewer-page-step"
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!pdfDocument || currentPage <= 1}
          onClick={() => scrollToPage(currentPage - 1)}
          aria-label="Previous page"
          title="Previous page"
        >
          <IconChevron size={14} className="rotate-90" aria-hidden="true" />
        </Button>
        <Input
          className="pdf-viewer-page-input p-0"
          aria-label="Page number"
          inputMode="numeric"
          value={pageField}
          disabled={!pdfDocument}
          onChange={(event) => setPageField(event.target.value.replace(/\D/gu, ""))}
          onBlur={submitPageField}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              submitPageField();
              event.currentTarget.blur();
            }
          }}
        />
        <span className="pdf-viewer-page-count">/ {pageCount || "—"}</span>
        <Button
          className="pdf-viewer-page-step"
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={!pdfDocument || currentPage >= pageCount}
          onClick={() => scrollToPage(currentPage + 1)}
          aria-label="Next page"
          title="Next page"
        >
          <IconChevron size={14} className="-rotate-90" aria-hidden="true" />
        </Button>
      </div>

      <div className="pdf-viewer-toolbar-spacer" />

      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        disabled={!pdfDocument}
        aria-label={isSearchOpen ? "Focus document search" : "Search document"}
        title={isSearchOpen ? "Focus document search" : "Search document"}
        onClick={openSearch}
      >
        <IconSearch size={14} aria-hidden="true" />
      </Button>

      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={!pdfDocument}
            aria-label={`View settings, zoom ${Math.round(scale * 100)} percent`}
            title={`View settings, zoom ${Math.round(scale * 100)} percent`}
          >
            <>
              <span className="pdf-viewer-zoom-value" aria-live="polite">
                {Math.round(scale * 100)}%
              </span>
              <IconChevron size={12} aria-hidden="true" />
            </>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuLabel>Zoom</DropdownMenuLabel>
          <DropdownMenuItem
            disabled={scale >= MAX_SCALE}
            onSelect={(event) => {
              event.preventDefault();
              useCustomScale(scaleRef.current * ZOOM_STEP);
            }}
          >
            <IconPlus aria-hidden="true" />
            Zoom in
            <DropdownMenuShortcut aria-hidden="true">+</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={scale <= MIN_SCALE}
            onSelect={(event) => {
              event.preventDefault();
              useCustomScale(scaleRef.current / ZOOM_STEP);
            }}
          >
            <IconMinus aria-hidden="true" />
            Zoom out
            <DropdownMenuShortcut aria-hidden="true">−</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup
            value={zoomMode === "custom" && almostEqual(scale, 1) ? "actual" : zoomMode}
            onValueChange={(value) => {
              if (value === "width" || value === "page") selectFitMode(value);
              else useCustomScale(1);
            }}
          >
            <DropdownMenuRadioItem value="width">Fit width</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="page">Fit page</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="actual">Actual size</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Page layout</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={spreadMode}
            onValueChange={(value) => setSpreadMode(value as PdfViewerSpreadMode)}
          >
            <DropdownMenuRadioItem value="none">No spreads</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="odd">Odd spreads</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="even">Even spreads</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );

  const passwordForm = passwordRequest ? (
    <form className={pdfDocument ? "pdf-viewer-navigation" : "pdf-viewer-message"} onSubmit={submitPassword}>
      <strong>
        {passwordRequest === "incorrect" ? "That password was not accepted" : "This PDF is password protected"}
      </strong>
      <span>Enter the document password to continue.</span>
      <Input
        className="pdf-viewer-password-input"
        type="password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        aria-label="PDF password"
        autoFocus
      />
      <Button type="submit" disabled={!password}>
        Unlock PDF
      </Button>
    </form>
  ) : null;

  return (
    <section
      ref={viewerRef}
      className="pdf-viewer"
      tabIndex={-1}
      aria-label={`PDF viewer for ${file.filename}`}
      onPointerDownCapture={beginSelectionGesture}
      onPointerMoveCapture={(event) => {
        if (resizingHighlight) return;
        const gesture = selectionGestureRef.current;
        if (
          gesture?.pointerId === event.pointerId &&
          Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 4
        )
          gesture.dragged = true;
        viewerRef.current?.toggleAttribute(
          "data-reference-hover",
          !gesture?.dragged && Boolean(referenceAtPoint(event)),
        );
      }}
      onPointerLeave={() => viewerRef.current?.removeAttribute("data-reference-hover")}
      onPointerUpCapture={finishSelectionGesture}
      onPointerCancelCapture={() => {
        selectionGestureRef.current = null;
        viewerRef.current?.removeAttribute("data-reference-hover");
      }}
      onMouseDownCapture={(event) => {
        if (event.detail > 1 && referencePopover?.open && hasOverlap && referenceAtPoint(event)) event.preventDefault();
      }}
      onDoubleClickCapture={(event) => {
        if (referencePopover?.open && hasOverlap && referenceAtPoint(event)) return;
        if (event.target instanceof Element && event.target.closest(".pdf-page-text [data-pdf-text-item-index]"))
          captureSelection();
      }}
      onKeyUpCapture={(event) => {
        if (
          event.shiftKey &&
          ownsViewerNode(event.target) &&
          !popoverContentRef.current?.contains(event.target as Node)
        )
          captureSelection("keyboard");
      }}
      onFocusCapture={(event) => {
        if (ownsViewerNode(event.target)) setShortcutFocus(true);
      }}
      onBlurCapture={(event) => {
        if (!ownsViewerNode(event.relatedTarget)) setShortcutFocus(false);
      }}
      onKeyDownCapture={handleKeyboard}
    >
      {toolbar}
      <Popover
        open={referencePopover?.open ?? false}
        onOpenChange={(open) => {
          if (!open) closeReferencePopover();
        }}
      >
        {annotationAnchor ? <PopoverAnchor virtualRef={annotationAnchor} /> : null}
        <PopoverContent
          ref={popoverContentRef}
          align="start"
          side="bottom"
          sideOffset={selectedHighlight ? 12 : 8}
          size="auto"
          className="pdf-viewer-reference-popover"
          data-resizing={resizingHighlight ? "" : undefined}
          data-selection-only={selectedText && !activeAnnotation ? "" : undefined}
          aria-label={activeAnnotation ? "PDF reference actions" : "PDF selection actions"}
          onOpenAutoFocus={(event) => {
            if (referencePopoverRef.current?.invocation === "pointer") event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const dismissed = pickerDismissalRef.current;
            const current = referencePopoverRef.current;
            if (
              !dismissed ||
              current?.open ||
              current?.target !== dismissed.picker.target ||
              dismissed.picker.owner !== interactionOwnerRef.current ||
              !["escape", "action"].includes(dismissed.reason)
            )
              return;
            const invoker = dismissed.picker.invoker;
            const target = invoker?.isConnected && viewerRef.current?.contains(invoker) ? invoker : viewportRef.current;
            target?.focus({ preventScroll: true });
          }}
          onEscapeKeyDown={(event) => {
            if (resizingHighlight) event.preventDefault();
            else closeReferencePopover(undefined, "escape");
          }}
          onInteractOutside={(event) => {
            const original = event.detail.originalEvent;
            // Radix defers this pointerdown until click, after pointerup has opened the new reference.
            if (
              (original.target === viewportRef.current && selectionGestureRef.current && hasOverlap) ||
              (original.target instanceof Element &&
                original.target.closest(".pdf-highlight-handle") &&
                viewerRef.current?.contains(original.target)) ||
              ("clientX" in original && referenceAtPoint(original))
            ) {
              event.preventDefault();
              return;
            }
            closeReferencePopover(undefined, "outside");
          }}
        >
          <div className="pdf-viewer-reference-popover-actions">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="pdf-viewer-reference-copy"
              title="Copy a link to paste into a note"
              disabled={annotationBusy}
              onClick={() => {
                if (activeAnnotation) void copyReference(activeAnnotation.reference, activeAnnotation);
                else if (selectedText)
                  void copyReference({ page: selectedText.page, selection: selectedText.range }, selectedText);
              }}
            >
              <IconCopy size={14} aria-hidden="true" />
              Copy reference
            </Button>
            {(selectedText || activeAnnotation) && (
              <ColorSwatches
                label="Highlight color"
                disabled={annotationBusy || !canEditHighlight}
                value={highlightColor}
                options={(["yellow", "green", "blue", "purple", "red"] as const).map((color) => ({
                  id: color,
                  label: highlightColor ? color : `Highlight in ${color}`,
                  color: `var(--reference-${color})`,
                }))}
                onChange={(color) => void saveHighlight(color)}
              />
            )}
          </div>
          {!canEditHighlight && (
            <div className="pdf-reference-caption" role="status">
              Read-only PDF · You can still copy a reference
            </div>
          )}
          {copyFallback && (
            <Input
              aria-label="Reference to copy"
              readOnly
              value={copyFallback}
              onFocus={(event) => event.target.select()}
            />
          )}
          {hasOverlap && (
            <div className="pdf-overlap-controls">
              <PdfButton
                aria-label="Previous overlapping highlight"
                disabled={annotationBusy}
                onClick={() => cycleOverlap(-1)}
              >
                <IconChevron size={14} className="rotate-90" aria-hidden="true" />
              </PdfButton>
              <span aria-live="polite" aria-atomic="true">
                {overlapIndex + 1} of {overlaps.length}
              </span>
              <PdfButton
                aria-label="Next overlapping highlight"
                disabled={annotationBusy}
                onClick={() => cycleOverlap(1)}
              >
                <IconChevron size={14} className="-rotate-90" aria-hidden="true" />
              </PdfButton>
            </div>
          )}
          {renderBacklinks(matchingReferences)}
        </PopoverContent>
      </Popover>
      {selectionHint && (
        <div className="pdf-viewer-navigation" role="status">
          {selectionHint}
          <Button variant="ghost" size="xs" onClick={() => setSelectionHint("")}>
            Dismiss
          </Button>
        </div>
      )}
      {pdfDocument ? passwordForm : null}
      {pdfDocument && loadError ? (
        <div className="pdf-viewer-navigation" role="alert">
          <span>PDF refresh failed. The previous version is still displayed.</span>
          <span>{loadError}</span>
          <Button type="button" size="xs" variant="outline" onClick={retry}>
            Retry refresh
          </Button>
        </div>
      ) : null}
      {navigationRequest &&
      (navigationError || slowRequest === navigationRequest.requestId) &&
      pdfDocument &&
      !loadError ? (
        <div className="pdf-viewer-navigation pdf-link-progress" role={navigationError ? "alert" : "status"}>
          <span>{navigationError ?? "Opening the linked page…"}</span>
          {navigationError ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => {
                evictPage(Math.min(pdfDocument.numPages, navigationRequest.page));
                setNavigationError(null);
                setNavigationAttempt((attempt) => attempt + 1);
              }}
            >
              Retry link
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              finishPdfDeepLink(navigationRequest);
              latestNavigationRef.current = null;
              setNavigationRequest(null);
              setNavigationError(null);
            }}
          >
            Stay on this page
          </Button>
        </div>
      ) : null}
      <div className="pdf-viewer-body" ref={autoHideScrollbar}>
        {isSearchOpen ? (
          <DocumentFindBar
            inputRef={searchInputRef}
            query={query}
            onQueryChange={setQuery}
            disabled={!pdfDocument}
            canNavigate={!!activeResult}
            resultLabel={
              searchResults.length
                ? `${activeResultIndex + 1} / ${searchResults.length}`
                : indexedPages < pageCount
                  ? "Searching…"
                  : "No results"
            }
            onPrevious={() => moveSearchResult(-1)}
            onNext={() => moveSearchResult(1)}
            onClose={() => closeSearch(true)}
          />
        ) : null}
        {highlightsOpen && (
          <aside
            className="pdf-viewer-outline pdf-highlight-panel scrollbar-auto-hide"
            aria-label="Highlights and citations"
          >
            <header>
              <strong>Highlights</strong>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Close highlights"
                onClick={() => setHighlightsOpen(false)}
              >
                <IconX size={14} />
              </Button>
            </header>
            <Button size="xs" variant="ghost" onClick={() => void copyReference({ page: currentPage })}>
              Copy page link
            </Button>
            {!panelRows.length && <p>No highlights.</p>}
            {referenceIndexError && <p role="status">Citations could not be loaded.</p>}
            {panelRows.map((row) => (
              <div key={row.key} className="pdf-highlight-row">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    if (viewerRef.current && viewerRef.current.clientWidth < 600) setHighlightsOpen(false);
                    dispatchPdfDeepLink({
                      path: file.path,
                      page: row.page,
                      readerId,
                      annotationId: row.reference.annotationId,
                      selection: row.reference.selection,
                    });
                  }}
                >
                  <small>Highlight · p. {row.page}</small>
                  <span>{row.title}</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Copy reference to ${row.title} on page ${row.page}`}
                  title="Copy reference"
                  onClick={() => void copyReference(row.reference)}
                >
                  <IconCopy size={14} aria-hidden="true" />
                </Button>
                {renderBacklinks(row.citations)}
              </div>
            ))}
          </aside>
        )}
        {outline.length && outlineOpen ? (
          <aside className="pdf-viewer-outline" aria-label="Document outline">
            <header>
              <strong>Contents</strong>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close document outline"
                onClick={() => setOutlineOpen(false)}
              >
                <IconX size={13} aria-hidden="true" />
              </Button>
            </header>
            <nav className="scrollbar-auto-hide">
              {outline.map((entry, index) => (
                <Button
                  variant="ghost"
                  key={`${entry.depth}:${entry.title}:${index}`}
                  type="button"
                  className="p-0 font-normal"
                  disabled={!entry.dest}
                  style={{ paddingInlineStart: `${10 + Math.min(entry.depth, 5) * 12}px` }}
                  onClick={() => activateOutlineEntry(entry)}
                  title={entry.title}
                >
                  {entry.title}
                </Button>
              ))}
            </nav>
          </aside>
        ) : null}
        <div
          ref={viewportRef}
          className="pdf-viewer-viewport scrollbar-auto-hide"
          tabIndex={0}
          aria-label="PDF pages. Hold Control or Command and scroll to zoom."
          onScroll={handleViewportScroll}
          onWheelCapture={() => {
            cancelManualNavigation();
            invalidateReferencePopover();
          }}
        >
          {passwordRequest && !pdfDocument ? (
            passwordForm
          ) : loadError && !pdfDocument ? (
            <Empty role="alert" className="h-full">
              <EmptyHeader>
                <EmptyTitle>PDF could not be opened</EmptyTitle>
                <EmptyDescription>{loadError}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={retry}>
                    <IconRefresh size={14} />
                    Retry
                  </Button>
                  <Button type="button" onClick={() => void openExternal()}>
                    Open externally
                  </Button>
                </div>
              </EmptyContent>
            </Empty>
          ) : !pdfDocument ? (
            <div className="pdf-viewer-message" role="status">
              <Spinner aria-hidden="true" />
              <strong>Opening PDF…</strong>
              <span>
                {progressPercent !== null
                  ? `${progressPercent}% · ${formatBytes(loadProgress?.loaded ?? 0)}`
                  : loadingTask
                    ? "Reading document"
                    : "Preparing viewer"}
              </span>
              {progressPercent !== null ? (
                <progress max={100} value={progressPercent} aria-label="PDF loading progress" />
              ) : null}
            </div>
          ) : (
            <div
              ref={pagesRef}
              className="pdf-viewer-pages"
              data-spread-mode={spreadMode}
              style={{ "--pdf-scale": String(scale) } as CSSProperties}
            >
              {renderedPages}
            </div>
          )}
        </div>
      </div>
    </section>
  );
};

export default PDFViewer;
