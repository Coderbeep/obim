import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type PointerEvent,
  type HTMLAttributes,
  type ComponentProps,
} from "react";
import type { PDFPageProxy } from "pdfjs-dist";
import type { PdfViewerReference } from "./pdfViewerTypes";
import { referenceKey, selectionKey } from "./pdfReferenceKeys";
import {
  pdfReferenceMarkdown,
  pdfSelectionFromDom,
  type PdfTextSelection,
  type PdfReferenceColor,
} from "@renderer/shared/pdfReference";
import { PDF_REFERENCE_HOVER_EVENT, type PdfReferenceHover } from "@renderer/shared/pdfReferenceHover";
import { NotificationLevel, type Notification } from "@renderer/store/NotificationsStore";
import {
  pdfHighlightContains,
  pdfHighlightAreaAt,
  pdfAnnotationSelection,
  pdfSelectionQuadPoints,
  pdfQuadPointRects,
} from "./pdfAnnotationGeometry";
import { highlightFill } from "./pdfHighlightLayer";
import type { SelectedHighlight } from "./PdfHighlightSelection";
import type { PopoverContent } from "@renderer/shared/ui/popover";
import type { usePdfAnnotations } from "./usePdfAnnotations";
const NO_REFERENCES: readonly PdfViewerReference[] = [];
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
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
  owner: object;
}
export function usePdfReferenceInteractions({
  file,
  sourceRevision,
  viewerRef,
  viewportRef,
  pageElementsRef,
  getPdfPageViewport,
  referencesByPage,
  citationsByTarget,
  annotations,
  fills,
  notifyError,
  addNotification,
  cancelManualNavigation,
  claimShortcutFocus,
  ownsViewerNode,
}: {
  file: { relativePath: string };
  sourceRevision: string;
  viewerRef: RefObject<HTMLElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  pageElementsRef: RefObject<Map<number, HTMLElement>>;
  getPdfPageViewport: (element: HTMLElement) => ReturnType<PDFPageProxy["getViewport"]> | undefined;
  referencesByPage: Map<number, PdfViewerReference[]>;
  citationsByTarget: Map<string, unknown>;
  annotations: Pick<ReturnType<typeof usePdfAnnotations>, "preview" | "busy" | "canEdit" | "save">;
  fills?: Map<string, string>;
  notifyError: (title: string, message: string) => void;
  addNotification: (notification: Notification) => void;
  cancelManualNavigation: () => void;
  claimShortcutFocus: (event: PointerEvent<HTMLElement>) => void;
  ownsViewerNode: (target: EventTarget | null) => boolean;
}) {
  const { preview: pendingResize, busy: annotationBusy, canEdit: canEditHighlight, save } = annotations;
  const owner = useRef({ sourceRevision });
  const [selectionHint, setSelectionHint] = useState("");
  const highlightPoint = useCallback(
    (page: HTMLElement, clientX: number, clientY: number) => {
      const viewport = getPdfPageViewport(page);
      const origin = page.querySelector(".pdf-page-canvas")?.getBoundingClientRect();
      if (!viewport || !origin) return;
      const [x, y] = viewport.convertToPdfPoint(clientX - origin.left, clientY - origin.top);
      return { x, y };
    },
    [getPdfPageViewport],
  );
  const [referencePopover, setReferencePopover] = useState<PdfReferencePopoverState | null>(null);
  const referencePopoverRef = useRef(referencePopover);
  const popoverContentRef = useRef<HTMLDivElement>(null);
  const pickerDismissalRef = useRef<{ picker: PdfReferencePopoverState; reason: PickerDismissal } | null>(null);
  const activeAnnotation = referencePopover?.target.kind === "annotation" ? referencePopover.target : null;
  const selectedMark =
    pendingResize &&
    pendingResize.original.annotationId === activeAnnotation?.reference.annotationId &&
    pendingResize.original.page === activeAnnotation?.reference.page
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
  const selectionGestureRef = useRef<{
    pointerId: number;
    range: Range | null;
    x: number;
    y: number;
    startedOnText: boolean;
    dragged: boolean;
  } | null>(null);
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
  const annotationAnchor = useMemo(() => {
    const bounds = activeAnnotation?.bounds ?? selectedText?.bounds;
    if (!bounds) return;
    const mark = selectedMark;
    const getBoundingClientRect = () => {
      if (!mark?.quadPoints) return bounds;
      const page = pageElementsRef.current.get(mark.page);
      const viewport = page && getPdfPageViewport(page);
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
  const showReferencePopover = useCallback(
    (target: PdfReferencePopoverTarget, invocation: "pointer" | "keyboard", invoker: HTMLElement | null = null) => {
      const next = { open: true, target, invocation, invoker, owner: owner.current };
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
    return current?.open && current.target === target && current.owner === owner.current;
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
      const viewport = getPdfPageViewport(page);
      const quadPoints = viewport ? pdfSelectionQuadPoints(page, range, viewport) : [];
      setSelectionHint("");
      showReferencePopover({ kind: "selection", page: pageNumber, range, bounds, quadPoints }, invocation);
    },
    [closeReferencePopover, showReferencePopover, getPdfPageViewport, viewerRef],
  );

  useLayoutEffect(() => {
    owner.current = { sourceRevision };
    setReferencePopover(null);
    referencePopoverRef.current = null;
    selectionGestureRef.current = null;
    setSelectionHint("");
  }, [sourceRevision]);
  const invalidateReferencePopover = useCallback(() => {
    owner.current = { sourceRevision };
    selectionGestureRef.current = null;
    setResizingHighlight(false);
    viewerRef.current?.removeAttribute("data-reference-hover");
    closeReferencePopover(undefined, "invalidated");
  }, [closeReferencePopover, sourceRevision]);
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
    };
  }, [invalidateReferencePopover]);
  const persistReference = useCallback(
    async (target: PdfReferencePopoverTarget, color: PdfReferenceColor, resizedPoints?: number[]) => {
      if (!targetIsCurrent(target)) return;
      const reference: PdfViewerReference =
        target.kind === "annotation"
          ? target.reference
          : { page: target.page, selection: target.range, quadPoints: target.quadPoints };
      let quadPoints = reference.quadPoints;
      if (!quadPoints && reference.selection) {
        const page = pageElementsRef.current.get(reference.page);
        const viewport = page && getPdfPageViewport(page);
        if (page && viewport) quadPoints = pdfSelectionQuadPoints(page, reference.selection, viewport);
      }
      const saved = await save(
        { ...reference, quadPoints, fill: reference.fill ?? fills?.get(reference.annotationId ?? "") },
        color,
        resizedPoints,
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
    },
    [fills, getPdfPageViewport, pageElementsRef, save, targetIsCurrent],
  );
  const copyReference = async (reference: PdfViewerReference, target?: PdfReferencePopoverTarget) => {
    let { annotationId, selection } = reference;
    const direct = annotationId?.startsWith("pdfobj:");
    if (direct) {
      const page = pageElementsRef.current.get(reference.page);
      const viewport = page && getPdfPageViewport(page);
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
      (event.target instanceof Element && event.target.closest(".pdf-highlight-handle, .pdf-link-progress"))
    )
      return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest(".pdf-document-find")) cancelManualNavigation();
    if (!referenceAtPoint(event)) closeReferencePopover();
    const selection = window.getSelection();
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
    [showReferencePopover, highlightPoint],
  );
  const [resizingHighlight, setResizingHighlight] = useState(false);
  const selectedHighlight = useMemo<SelectedHighlight | undefined>(() => {
    const mark = selectedMark;
    if (!referencePopover?.open || !activeAnnotation || !mark?.quadPoints || !mark.color) return;
    const color = mark.color;
    return {
      id: referenceKey(mark)!,
      fill: mark.fill ?? fills?.get(mark.annotationId ?? "") ?? highlightFill(color),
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
    fills,
    annotationBusy,
    targetIsCurrent,
    persistReference,
    notifyError,
  ]);

  const viewerHandlers: HTMLAttributes<HTMLElement> = {
    onPointerDownCapture: beginSelectionGesture,
    onPointerMoveCapture: (event) => {
      if (resizingHighlight) return;
      const gesture = selectionGestureRef.current;
      if (
        gesture?.pointerId === event.pointerId &&
        Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) >= 4
      )
        gesture.dragged = true;
      viewerRef.current?.toggleAttribute("data-reference-hover", !gesture?.dragged && Boolean(referenceAtPoint(event)));
    },
    onPointerLeave: () => viewerRef.current?.removeAttribute("data-reference-hover"),
    onPointerUpCapture: finishSelectionGesture,
    onPointerCancelCapture: () => {
      selectionGestureRef.current = null;
      viewerRef.current?.removeAttribute("data-reference-hover");
    },
    onMouseDownCapture: (event) => {
      if (event.detail > 1 && referencePopover?.open && hasOverlap && referenceAtPoint(event)) event.preventDefault();
    },
    onDoubleClickCapture: (event) => {
      if (referencePopover?.open && hasOverlap && referenceAtPoint(event)) return;
      if (event.target instanceof Element && event.target.closest(".pdf-page-text [data-pdf-text-item-index]"))
        captureSelection();
    },
    onKeyUpCapture: (event) => {
      if (event.shiftKey && ownsViewerNode(event.target) && !popoverContentRef.current?.contains(event.target as Node))
        captureSelection("keyboard");
    },
  };
  const popoverHandlers: Pick<
    ComponentProps<typeof PopoverContent>,
    "onOpenAutoFocus" | "onCloseAutoFocus" | "onEscapeKeyDown" | "onInteractOutside"
  > = {
    onOpenAutoFocus: (event) => {
      if (referencePopoverRef.current?.invocation === "pointer") event.preventDefault();
    },
    onCloseAutoFocus: (event) => {
      event.preventDefault();
      const dismissed = pickerDismissalRef.current;
      const current = referencePopoverRef.current;
      if (
        !dismissed ||
        current?.open ||
        current?.target !== dismissed.picker.target ||
        dismissed.picker.owner !== owner.current ||
        !["escape", "action"].includes(dismissed.reason)
      )
        return;
      const invoker = dismissed.picker.invoker;
      const target = invoker?.isConnected && viewerRef.current?.contains(invoker) ? invoker : viewportRef.current;
      target?.focus({ preventScroll: true });
    },
    onEscapeKeyDown: (event) => {
      if (resizingHighlight) event.preventDefault();
      else closeReferencePopover(undefined, "escape");
    },
    onInteractOutside: (event) => {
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
    },
  };
  return {
    referencePopover,
    activeAnnotation,
    selectedText,
    closeReferencePopover,
    copyFallback,
    popoverContentRef,
    invalidateReferencePopover,
    hoveredReference,
    annotationAnchor,
    overlaps,
    overlapIndex,
    hasOverlap,
    copyReference,
    saveHighlight,
    activateReference,
    selectedHighlight,
    resizingHighlight,
    cycleOverlap,
    selectionHint,
    setSelectionHint,
    viewerHandlers,
    popoverHandlers,
  };
}
