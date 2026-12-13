import type { PdfTextSelection } from "@shared/pdf-reference";
import { textBoundary, type PdfAnnotationRect } from "./pdfAnnotationGeometry";

export type HighlightEnd = "start" | "end";
type Position = { item: number; offset: number };
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function resizeRange(range: PdfTextSelection, end: HighlightEnd, { item, offset }: Position) {
  const next =
    end === "start"
      ? { ...range, startItem: item, startOffset: offset }
      : { ...range, endItem: item, endOffset: offset };
  if (next.startItem > next.endItem || (next.startItem === next.endItem && next.startOffset >= next.endOffset)) return;
  return next;
}

function textAngle(span: HTMLElement) {
  const rotation = Number(span.closest<HTMLElement>(".pdf-page-text")?.dataset.mainRotation ?? 0);
  return rotation + (parseFloat(span.style.getPropertyValue("--rotate")) || 0) + (span.dir === "rtl" ? 180 : 0);
}

export function handlePosition(rect: PdfAnnotationRect, span: HTMLElement, end: HighlightEnd) {
  const angle = textAngle(span);
  const radians = (angle * Math.PI) / 180;
  const points = (
    rect.polygon ?? [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]
  ).map(([x, y]) => {
    const left = rect.left + x * rect.width,
      top = rect.top + y * rect.height;
    return { left, top, along: left * Math.cos(radians) + top * Math.sin(radians) };
  });
  points.sort((a, b) => a.along - b.along);
  const [a, b] = end === "start" ? points : points.slice(2);
  return {
    left: (a.left + b.left) / 2,
    top: (a.top + b.top) / 2,
    height: Math.hypot(a.left - b.left, a.top - b.top),
    transform: `translate(-50%, -50%) rotate(${angle}deg)`,
  };
}

interface TextRun {
  span: HTMLElement;
  item: number;
  rect: DOMRect;
  glyphs?: ReturnType<typeof measureGlyphs>;
}

export function resizeTextRuns(page: HTMLElement): TextRun[] {
  return Array.from(page.querySelectorAll<HTMLElement>(".pdf-page-text [data-pdf-text-item-index]"))
    .filter((span) => span.textContent?.length)
    .map((span) => ({ span, item: Number(span.dataset.pdfTextItemIndex), rect: span.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width && rect.height);
}

export function adjacentPosition(runs: TextRun[], current: Position, direction: -1 | 1) {
  let index = runs.findIndex((run) => run.item === current.item);
  while (runs[index]) {
    const { item, span } = runs[index];
    const text = span.textContent ?? "";
    const from = item === current.item ? current.offset : direction === 1 ? 0 : text.length;
    const glyph = graphemes.segment(text).containing(direction === 1 ? from : from - 1);
    if (glyph) return { item, offset: direction === 1 ? glyph.index + glyph.segment.length : glyph.index };
    index += direction;
  }
  return undefined;
}

// PDF.js positions and scales each text run independently. Measure only the run under the pointer.
export function positionAtPoint(runs: TextRun[], x: number, y: number): Position | undefined {
  let nearest: TextRun | undefined;
  let distance = Infinity;
  for (const run of runs) {
    const { left, top, right, bottom } = run.rect;
    const d = Math.max(left - x, 0, x - right) ** 2 + Math.max(top - y, 0, y - bottom) ** 2;
    if (d < distance) {
      nearest = run;
      distance = d;
    }
  }
  if (!nearest) return;
  const { span, item, rect } = nearest;
  if (distance > Math.max(16, Math.min(rect.width, rect.height)) ** 2) return;
  const { dx, dy, glyphs } = (nearest.glyphs ??= measureGlyphs(span));
  const target = x * dx + y * dy;
  let best = Infinity;
  let position: Position | undefined;
  for (const { center, start, end } of glyphs) {
    const distance = Math.abs(target - center);
    if (distance < best) {
      best = distance;
      position = { item, offset: target < center ? start : end };
    }
  }
  return position;
}

function measureGlyphs(span: HTMLElement) {
  const range = document.createRange();
  const angle = (textAngle(span) * Math.PI) / 180;
  const dx = Math.cos(angle),
    dy = Math.sin(angle);
  const glyphs: { center: number; start: number; end: number }[] = [];
  for (const { index, segment } of graphemes.segment(span.textContent ?? "")) {
    const start = textBoundary(span, index),
      end = textBoundary(span, index + segment.length);
    if (!start || !end) continue;
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    const box = range.getClientRects()[0];
    if (!box?.width || !box.height) continue;
    glyphs.push({
      center: (box.left + box.width / 2) * dx + (box.top + box.height / 2) * dy,
      start: index,
      end: index + segment.length,
    });
  }
  return { dx, dy, glyphs };
}
