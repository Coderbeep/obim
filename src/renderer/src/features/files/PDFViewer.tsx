import { Button as PdfButton } from "@ui-sdk/react/button";
import type { PdfPageHighlight as PageHighlight } from "./pdfHighlightRects";
import { usePdfNavigation } from "./usePdfNavigation";
import { usePdfAnnotations } from "./usePdfAnnotations";
import { usePdfReferenceInteractions } from "./usePdfReferenceInteractions";
import {
  indexPdfCitations,
  groupPdfSelections,
  projectPdfReferences,
  pdfHighlightPanelRows,
  pdfBacklinkRows,
  pdfHoveredReferenceIndexes,
} from "./pdfCitationProjection";
import { referenceKey, selectionKey } from "./pdfReferenceKeys";
import { usePdfDocument } from "./usePdfDocument";
import { PDFPage, PageRenderQueue, getPdfPageViewport } from "./PDFPage";
import type { PdfViewerReference } from "./pdfViewerTypes";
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

import type { PdfViewPosition } from "@renderer/store/workspaceViewStateStore";
import { usePdfViewport, almostEqual } from "./usePdfViewport";
import { usePdfReadingPosition } from "./usePdfReadingPosition";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import { dispatchPdfDeepLink } from "@renderer/shared/pdfDeepLink";
import { ColorSwatches } from "@renderer/shared/ui/color-swatches";
import { Popover, PopoverAnchor, PopoverContent } from "@renderer/shared/ui/popover";
import { Button } from "@renderer/shared/ui/button";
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
import { type FileItem } from "@shared/file-item";
import type { ZoomShortcut } from "@shared/zoom-shortcuts";

import { openInDefaultApp } from "./workspaceFileService";
import { usePdfReferences } from "./usePdfReferences";
import { useOpenPdfNote } from "./useOpenPdfNote";
import { findItemNode } from "./fileTreeUtils";
import { activePaneIdAtom, workspacePanesAtom } from "@renderer/store/editorPaneStore";

type PdfFile = Extract<FileItem, { isDirectory: false }>;
export type PdfViewerZoomMode = PdfViewPosition["zoomMode"];
export type PdfViewerSpreadMode = PdfViewPosition["spreadMode"];
export type PdfViewerViewState = Pick<PdfViewPosition, "scale" | "spreadMode" | "zoomMode">;

export interface PdfViewerProps {
  tabId?: string;
  readerId?: string;
  file: PdfFile;
  initialPage?: number;
  initialViewState?: Partial<PdfViewerViewState>;
  onPageChange?: (page: number) => void;
  onViewStateChange?: (viewState: PdfViewerViewState) => void;
}

const NO_HIGHLIGHTS: readonly PageHighlight[] = [];
const NO_REFERENCES: readonly PdfViewerReference[] = [];
const NO_HOVERED_REFERENCES: readonly number[] = [];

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

export const PDFViewer = ({
  tabId,
  readerId,
  file,
  initialPage,
  initialViewState,
  onPageChange,
  onViewStateChange,
}: PdfViewerProps) => {
  const { restoration, scheduleCapture: schedulePositionCapture } = usePdfReadingPosition({
    tabId,
    path: file.path,
    initialPage,
    initialViewState,
    readPosition: () => viewport.readPosition(),
  });
  const fileTree = useAtomValue(fileTreeAtom);
  const activePaneId = useAtomValue(activePaneIdAtom);
  const panes = useAtomValue(workspacePanesAtom);
  const openPdfNote = useOpenPdfNote();
  const [highlightsOpen, setHighlightsOpen] = useState(false);
  const annotations = usePdfAnnotations(file);
  const {
    sourceRevision,
    marks: embeddedAnnotations,
    preview: pendingResize,
    busy: annotationBusy,
    canEdit: canEditHighlight,
  } = annotations;
  const { references: noteReferences, error: referenceIndexError } = usePdfReferences(file.path);
  const [measurements, setMeasurements] = useState(new Map<number, Map<string, number[]>>());
  const onMeasureSelections = useCallback((page: number, points: Map<string, number[]>) => {
    setMeasurements((previous) => new Map(previous).set(page, points));
  }, []);
  const indexedCitations = useMemo(() => indexPdfCitations(noteReferences), [noteReferences]);
  const addNotification = useSetAtom(addNotificationAtom);
  const viewerRef = useRef<HTMLElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const hasShortcutFocusRef = useRef(false);
  const renderQueueRef = useRef(new PageRenderQueue());
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const documentAccess = usePdfDocument({
    path: file.path,
    sourceRevision,
    onReset: () => {
      annotations.reset();
      navigation.reset();
      viewport.resetViewport();
      renderQueueRef.current.clear();
      setIsSearchOpen(false);
    },
    onAdopt: ({ document, sourceRevision, isRefresh, annotations: marks, version, annotationError }) => {
      interactions.invalidateReferencePopover();
      navigation.adopt(document, sourceRevision);
      annotations.adopt({ document, sourceRevision, annotations: marks, version, annotationError });
      viewport.adoptViewport(document, isRefresh);
      setMeasurements(new Map());
    },
  });
  const {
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
    getPage,
    getTextContent,
    evictPage,
  } = documentAccess;
  const viewport = usePdfViewport({
    path: file.path,
    document: pdfDocument,
    getPage,
    restoration,
    scheduleCapture: schedulePositionCapture,
    invalidatePicker: () => invalidateReferencePopover(),
    hasExplicitNavigation: () => navigation.hasExplicitNavigation(),
  });
  const {
    viewportRef,
    pageElementsRef,
    scale,
    zoom,
    canZoomIn,
    canZoomOut,
    getPageSize,
    zoomMode,
    spreadMode,
    setSpreadMode,
    currentPage,
    setPageField,
    nearPageNumbers,
    recordPageSize,
    registerPageElement,
    selectFitMode,
    scrollToPage,
    submitPageField: submitViewportPageField,
  } = viewport;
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

  const navigation = usePdfNavigation({
    path: file.path,
    readerId,
    sourceRevision,
    document: pdfDocument,
    viewerRef,
    viewport,
    documentAccess,
    annotations: embeddedAnnotations,
    citedKeys: indexedCitations,
    notifyError,
  });
  const {
    query,
    setQuery,
    linkedAnnotation,
    linkedSelection,
    indexedPages,
    searchResults,
    pageHighlights,
    activeResult,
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
  } = navigation;
  const selectionsByPage = useMemo(
    () => groupPdfSelections(indexedCitations, linkedSelection),
    [indexedCitations, linkedSelection],
  );
  const { referencesByPage, citationsByTarget } = useMemo(
    () =>
      projectPdfReferences({ embeddedAnnotations, indexedCitations, selectionsByPage, measurements, pendingResize }),
    [embeddedAnnotations, indexedCitations, measurements, pendingResize, selectionsByPage],
  );
  const interactions = usePdfReferenceInteractions({
    file,
    sourceRevision,
    viewerRef,
    viewportRef,
    pageElementsRef,
    getPdfPageViewport,
    referencesByPage,
    citationsByTarget,
    annotations,
    fills: pdfSource?.fills,
    notifyError,
    addNotification,
    cancelManualNavigation,
    claimShortcutFocus: (event) => claimShortcutFocus(event),
    ownsViewerNode: (target) => ownsViewerNode(target),
  });
  const {
    referencePopover,
    activeAnnotation,
    selectedText,
    closeReferencePopover,
    copyFallback,
    popoverContentRef,
    invalidateReferencePopover,
    hoveredReference,
    annotationAnchor,
    copyReference,
    saveHighlight,
    activateReference,
    selectedHighlight,
    cycleOverlap,
    selectionHint,
    setSelectionHint,
    viewerHandlers,
    popoverHandlers,
  } = interactions;
  const matchingReferences = useMemo(() => {
    const key = selectedText
      ? selectionKey(selectedText.page, selectedText.range)
      : activeAnnotation && referenceKey(activeAnnotation.reference);
    return key ? (citationsByTarget.get(key) ?? []) : [];
  }, [citationsByTarget, activeAnnotation, selectedText]);
  useEffect(() => onPageChange?.(currentPage), [currentPage, onPageChange]);
  useLayoutEffect(() => {
    setHighlightsOpen(false);
  }, [sourceRevision]);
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
  useEffect(
    () => onViewStateChange?.({ scale, spreadMode, zoomMode }),
    [onViewStateChange, scale, spreadMode, zoomMode],
  );

  const handleNativeZoomShortcut = useCallback(
    (shortcut: ZoomShortcut) => {
      if (!hasShortcutFocusRef.current) return;
      zoom(shortcut);
    },
    [zoom],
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
        invalidateReferencePopover();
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

  const stepPage = (direction: 1 | -1) => {
    cancelManualNavigation();
    scrollToPage(currentPage + direction);
  };
  const submitPageField = () => {
    cancelManualNavigation();
    submitViewportPageField();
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
      zoom("in");
    } else if (event.key === "-") {
      event.preventDefault();
      zoom("out");
    } else if (event.key === "0") {
      event.preventDefault();
      selectFitMode("width");
    } else if (event.key === "ArrowLeft" && pdfDocument && currentPage > 1) {
      event.preventDefault();
      stepPage(-1);
    } else if (event.key === "ArrowRight" && pdfDocument && currentPage < pdfDocument.numPages) {
      event.preventDefault();
      stepPage(1);
    }
  };

  const openExternal = async () => {
    const result = await openInDefaultApp(file.path);
    if (!result.success) notifyError("Could not open PDF", result.error);
  };
  const retry = () => {
    setLoadError(null);
    annotations.reload();
  };

  const pageCount = pdfDocument?.numPages ?? 0;
  const progressPercent =
    loadProgress?.total && loadProgress.total > 0 ? Math.round((loadProgress.loaded / loadProgress.total) * 100) : null;
  const renderedPages = useMemo(() => {
    if (!pdfDocument || !pdfSource) return null;
    const hoveredIndexes = pdfHoveredReferenceIndexes(noteReferences, hoveredReference, referencesByPage);
    return Array.from({ length: pdfDocument.numPages }, (_, index) => {
      const pageNumber = index + 1;
      const pageReferences = referencesByPage.get(pageNumber) ?? NO_REFERENCES;
      return (
        <PDFPage
          key={pageNumber}
          pageNumber={pageNumber}
          externalRetryRevision={navigationAttempt}
          scale={scale}
          fallbackSize={getPageSize(pageNumber)}
          getPage={getPage}
          getTextContent={getTextContent}
          highlights={pageHighlights.get(pageNumber) ?? NO_HIGHLIGHTS}
          references={pageReferences}
          selections={selectionsByPage.get(pageNumber)}
          onMeasureSelections={onMeasureSelections}
          hoveredReferenceIndexes={hoveredIndexes.get(pageNumber) ?? NO_HOVERED_REFERENCES}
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
    getPage,
    getPageSize,
    geometryClient,
    getTextContent,
    nearPageNumbers,
    navigationAttempt,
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

  const panelRows = useMemo(
    () => (highlightsOpen ? pdfHighlightPanelRows(referencesByPage, citationsByTarget) : []),
    [referencesByPage, citationsByTarget, highlightsOpen],
  );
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
    return (
      <ul className="pdf-backlinks" aria-label="Referenced in">
        {pdfBacklinkRows(citations).map(({ key, reference: ref, title, location }) => (
          <li key={key}>
            <PdfButton
              className="pdf-backlink"
              aria-label={`Open ${title}${location ? ", " + location : ""}`}
              onClick={() => void revealCitation(ref)}
            >
              <IconFileText size={14} aria-hidden="true" />
              <span>{title}</span>
              {location && <small>{location}</small>}
              <IconArrowUpRight size={13} aria-hidden="true" />
            </PdfButton>
          </li>
        ))}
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
          onClick={() => stepPage(-1)}
          aria-label="Previous page"
          title="Previous page"
        >
          <IconChevron size={14} className="rotate-90" aria-hidden="true" />
        </Button>
        <Input
          className="pdf-viewer-page-input p-0"
          aria-label="Page number"
          inputMode="numeric"
          value={viewport.pageField}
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
          onClick={() => stepPage(1)}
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
            disabled={!canZoomIn}
            onSelect={(event) => {
              event.preventDefault();
              zoom("in");
            }}
          >
            <IconPlus aria-hidden="true" />
            Zoom in
            <DropdownMenuShortcut aria-hidden="true">+</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={!canZoomOut}
            onSelect={(event) => {
              event.preventDefault();
              zoom("out");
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
              else zoom("actual");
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
    <form
      className={pdfDocument ? "pdf-viewer-navigation" : "pdf-viewer-message"}
      onSubmit={documentAccess.submitPassword}
    >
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
      {...viewerHandlers}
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
          data-resizing={interactions.resizingHighlight ? "" : undefined}
          data-selection-only={selectedText && !activeAnnotation ? "" : undefined}
          aria-label={activeAnnotation ? "PDF reference actions" : "PDF selection actions"}
          {...popoverHandlers}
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
          {interactions.hasOverlap && (
            <div className="pdf-overlap-controls">
              <PdfButton
                aria-label="Previous overlapping highlight"
                disabled={annotationBusy}
                onClick={() => cycleOverlap(-1)}
              >
                <IconChevron size={14} className="rotate-90" aria-hidden="true" />
              </PdfButton>
              <span aria-live="polite" aria-atomic="true">
                {interactions.overlapIndex + 1} of {interactions.overlaps.length}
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
            <Button type="button" size="xs" variant="outline" onClick={navigation.retryNavigation}>
              Retry link
            </Button>
          ) : null}
          <Button type="button" size="xs" variant="ghost" onClick={navigation.dismissNavigation}>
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
                ? `${navigation.activeResultIndex + 1} / ${searchResults.length}`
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
          onScroll={viewport.handleViewportScroll}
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
                  : isLoading
                    ? "Reading document"
                    : "Preparing viewer"}
              </span>
              {progressPercent !== null ? (
                <progress max={100} value={progressPercent} aria-label="PDF loading progress" />
              ) : null}
            </div>
          ) : (
            <div
              ref={viewport.pagesRef}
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
