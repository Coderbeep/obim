import { bindDrag, dragThreshold } from "@ui-sdk/core";
import { Button } from "@ui-sdk/react/button";
import type { PDFPageProxy } from "pdfjs-dist";
import { useLayoutEffect, useMemo, useRef, useState, type RefObject, type PointerEvent } from "react";
import { serializePdfTextSelection, type PdfTextSelection } from "@shared/pdf-reference";
import {
  pdfAnnotationSelection,
  pdfHighlightLines,
  pdfQuadPointRects,
  pdfQuadPointsEqual,
  pdfSelectionQuadPoints,
} from "./pdfAnnotationGeometry";
import {
  adjacentPosition,
  handlePosition,
  positionAtPoint,
  resizeRange,
  resizeTextRuns,
  type HighlightEnd,
} from "./pdfHighlightResize";

export interface SelectedHighlight {
  id: string;
  fill: string;
  busy: boolean;
  quadPoints: number[];
  editable: boolean;
  onResize: (quadPoints: number[]) => void;
  onDrag: (active: boolean) => void;
}

type Preview = { selection: PdfTextSelection; quadPoints: number[] };

export function PdfHighlightSelection({
  page,
  scale,
  pageRef,
  highlight,
}: {
  page: PDFPageProxy;
  scale: number;
  pageRef: RefObject<HTMLElement | null>;
  highlight: SelectedHighlight;
}) {
  const { quadPoints, editable, onResize, onDrag } = highlight;
  const viewport = useMemo(() => page.getViewport({ scale }), [page, scale]);
  const [initial, setInitial] = useState<Preview>();
  const [draft, setDraft] = useState<Preview>();
  const stop = useRef<() => void>(undefined);

  useLayoutEffect(() => {
    const host = pageRef.current;
    const selection = host && editable && pdfAnnotationSelection(host, quadPoints, viewport, "resize");
    setInitial(selection ? { selection, quadPoints } : undefined);
    setDraft(undefined);
    return () => {
      stop.current?.();
      stop.current = undefined;
      onDrag(false);
    };
  }, [pageRef, quadPoints, viewport, editable, onDrag]);

  const preview = draft ?? initial;
  const rects = pdfQuadPointRects(preview?.quadPoints ?? quadPoints, viewport);

  function measure(end: HighlightEnd, position: ReturnType<typeof positionAtPoint>): Preview | undefined {
    const host = pageRef.current;
    if (!host || !initial || !position) return;
    const selection = resizeRange(initial.selection, end, position);
    if (!selection) return;
    const points = pdfSelectionQuadPoints(host, selection, viewport);
    return points.length ? { selection, quadPoints: points } : undefined;
  }

  function commit(next: Preview | undefined) {
    setDraft(undefined);
    onDrag(false);
    if (!initial || !next || pdfQuadPointsEqual(quadPoints, next.quadPoints)) return;
    if (serializePdfTextSelection(initial.selection) === serializePdfTextSelection(next.selection)) return;
    onResize(next.quadPoints);
  }

  function begin(event: PointerEvent<HTMLButtonElement>, end: HighlightEnd) {
    if (highlight.busy || event.button !== 0 || !pageRef.current || !initial || stop.current) return;
    event.preventDefault();
    const runs = resizeTextRuns(pageRef.current);
    let next: Preview | undefined;
    stop.current = bindDrag(event.currentTarget, event.nativeEvent, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onStart: () => onDrag(true),
      onMove: ({ x, y }) => {
        next = measure(end, positionAtPoint(runs, x, y));
        if (next) setDraft(next);
      },
      onEnd: (_, cancelled) => {
        stop.current = undefined;
        commit(cancelled ? undefined : next);
      },
    });
  }

  return (
    <div className="pdf-highlight-selection" data-preview={draft ? "" : undefined}>
      <svg aria-hidden="true" fill={highlight.fill}>
        {pdfHighlightLines(rects).map(({ left, top, width, height, polygon }) => (
          <polygon
            key={`${left}-${top}-${width}-${height}`}
            points={(
              polygon ?? [
                [0, 0],
                [1, 0],
                [1, 1],
                [0, 1],
              ]
            )
              .map(([x, y]) => `${left + x * width},${top + y * height}`)
              .join(" ")}
          />
        ))}
      </svg>
      {preview &&
        (["start", "end"] as const).map((end) => {
          const item = end === "start" ? preview.selection.startItem : preview.selection.endItem;
          const offset = end === "start" ? preview.selection.startOffset : preview.selection.endOffset;
          const span = pageRef.current?.querySelector<HTMLElement>(
            `.pdf-page-text [data-pdf-text-item-index="${item}"]`,
          );
          const rect = rects.at(end === "start" ? 0 : -1);
          if (!span || !rect) return null;
          return (
            <Button
              key={end}
              className="pdf-highlight-handle"
              data-end={end}
              aria-label={`Resize highlight ${end}`}
              aria-description="Drag or use Left and Right to move this end."
              style={handlePosition(rect, span, end)}
              onPointerDown={(event) => begin(event, end)}
              onKeyDown={(event) => {
                if (!pageRef.current || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
                event.preventDefault();
                if (event.repeat || stop.current || highlight.busy) return;
                const direction = (event.key === "ArrowRight") !== (span.dir === "rtl") ? 1 : -1;
                const position = adjacentPosition(resizeTextRuns(pageRef.current), { item, offset }, direction);
                commit(measure(end, position));
              }}
            />
          );
        })}
    </div>
  );
}
