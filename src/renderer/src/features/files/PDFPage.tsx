import type { PdfPageSize as PageSize } from "./pdfViewport";
import { referenceKey } from "./pdfReferenceKeys";
import { resolvePdfTextSelectionRanges } from "@renderer/shared/pdfReference";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { AnnotationMode, DrawLayer, OPS, TextLayer, type PDFPageProxy, type RenderTask } from "pdfjs-dist";
import { Button as PdfButton } from "@ui-sdk/react/button";
import { Button } from "@renderer/shared/ui/button";
import type { PdfTextSelection } from "@renderer/shared/pdfReference";
import type { PdfViewerReference, PdfLinkAnnotation } from "./pdfViewerTypes";
import type { PdfGeometryClient } from "./pdfGeometryClient";
import { renderPdfHighlightRects, type PdfPageHighlight as PageHighlight } from "./pdfHighlightRects";
import { runPdfGeometrySteps } from "./pdfGeometry";
import { PdfHighlightSelection, type SelectedHighlight } from "./PdfHighlightSelection";
import { createPdfTextLayerSource, textItemsFromContent, type PdfTextContent } from "./pdfTextLayer";
import { applyPdfHitPolygon, pdfSelectionQuadPoints, pdfQuadPointRects } from "./pdfAnnotationGeometry";
const MAX_CANVAS_PIXELS = 16_000_000;
const MAX_CANVAS_DIMENSION = 8192;
const almostEqual = (left: number, right: number) => Math.abs(left - right) < 0.001;
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
const applyLinkedHover = (host: HTMLElement | null, indexes: readonly number[]) => {
  if (!host) return;
  const active = new Set(indexes);
  for (const box of host.querySelectorAll<HTMLElement>(".pdf-reference-highlight[data-reference-index]"))
    box.classList.toggle("pdf-reference-highlight-linked-hover", active.has(Number(box.dataset.referenceIndex)));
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

export class PageRenderQueue {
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
export const getPdfPageViewport = (element: HTMLElement) => pageViewports.get(element);

export const PDFPage = memo(function PDFPage({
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
  const viewport = useMemo(() => page?.getViewport({ scale }) ?? null, [page, scale]);
  useLayoutEffect(() => {
    const el = pageElementRef.current;
    if (el && viewport) {
      pageViewports.set(el, viewport);
      return () => {
        pageViewports.delete(el);
      };
    }
    return undefined;
  }, [viewport]);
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

  useLayoutEffect(() => {
    // Replacement canvases stay visible, but old text cannot describe the new document.
    if (pageIsCurrent) return;
    textHostRef.current?.replaceChildren();
    selectionHostRef.current?.replaceChildren();
  }, [getPage, pageIsCurrent]);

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
    if (!layer || !host || !viewport || !pageIsCurrent || !isNearViewport || !selections) {
      measuredLayout.current = null;
      return;
    }
    // Editing prose around an unchanged link should not trigger fresh DOM measurements.
    const key = [scale, textRevision, ...selections.keys()].join("|");
    if (measuredLayout.current === key) return;
    const controller = new AbortController();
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
    viewport,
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

  const capturedViewport = capturedSelection?.length ? viewport : null;
  return (
    <article
      ref={setPageElement}
      className="pdf-page"
      style={pageStyle}
      data-page-number={pageNumber}
      aria-label={`Page ${pageNumber}`}
    >
      <div ref={canvasHostRef} className="pdf-page-canvas" />
      <div
        ref={selectionHostRef}
        className="pdf-page-selection"
        hidden={Boolean(capturedViewport)}
        aria-hidden="true"
      />
      {capturedViewport && capturedSelection && (
        <svg className="pdf-selection-preview" aria-hidden="true">
          {Array.from({ length: capturedSelection.length / 8 }, (_, i) => (
            <polygon
              key={i}
              points={[0, 1, 3, 2]
                .map((j) =>
                  capturedViewport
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
        {viewport && isNearViewport
          ? references.flatMap((reference, index) =>
              reference.quadPoints
                ? pdfQuadPointRects(reference.quadPoints, viewport).map((rect, part) => {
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
