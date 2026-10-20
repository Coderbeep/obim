import type { PdfTextItem, PdfTextItemAdvanceMap, PdfTextOperatorList } from "./pdfSearch";

export const PDF_GEOMETRY_MAX_BYTES = 32 * 1024 * 1024;
export const PDF_GEOMETRY_MAX_PAGES = 32;
const GRAM_LENGTH = 8;

/** Only strings and advances cross the worker boundary, never PDF.js objects. */
export interface PdfCompactTextRun {
  strings: string[];
  advances: Float64Array;
  fontName?: string;
}

interface PositionedTextRun {
  text: string;
  starts: number[];
  ends: number[];
  fontName?: string;
}

export interface PdfPreparedGeometry {
  runs: PositionedTextRun[];
  grams: Map<string, number[]>;
  characters: Map<string, number[]>;
  retainedBytes: number;
}

export interface PdfGeometryItem {
  index: number;
  str: string;
  dir?: string;
  fontName?: string;
  width?: number;
  textScale: number;
}

export interface PdfGeometryTaskOptions {
  signal?: AbortSignal;
  sliceMs?: number;
  now?: () => number;
  yieldControl?: () => Promise<void>;
  /** Optional instrumentation; excludes idle time between actual task yields. */
  onSlice?: (durationMs: number) => void;
}

export const pdfGeometryAbortError = () => new DOMException("PDF geometry request was canceled", "AbortError");
export const checkPdfGeometrySignal = (signal?: AbortSignal) => {
  if (signal?.aborted) throw pdfGeometryAbortError();
};

/** A timer yields an actual task; microtask-only yielding cannot receive input/cancel messages. */
export const yieldPdfGeometryTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const runPdfGeometrySteps = async <T>(
  steps: Generator<void, T>,
  options: PdfGeometryTaskOptions = {},
): Promise<T> => {
  const now = options.now ?? (() => performance.now());
  const yieldControl = options.yieldControl ?? yieldPdfGeometryTask;
  let started = now();
  let operations = 0;
  for (;;) {
    checkPdfGeometrySignal(options.signal);
    const next = steps.next();
    if (next.done) {
      options.onSlice?.(now() - started);
      return next.value;
    }
    if (++operations % 64 === 0 && now() - started >= (options.sliceMs ?? 4)) {
      options.onSlice?.(now() - started);
      await yieldControl();
      checkPdfGeometrySignal(options.signal);
      started = now();
    }
  }
};

export const finishPdfGeometrySteps = <T>(steps: Generator<void, T>): T => {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
};

export function* extractPdfGeometryRuns(
  operatorList: PdfTextOperatorList,
  showTextOperatorCodes: ReadonlySet<number>,
  setFontOperatorCode?: number,
  maxBytes = PDF_GEOMETRY_MAX_BYTES,
): Generator<void, PdfCompactTextRun[] | null> {
  const runs: PdfCompactTextRun[] = [];
  let fontName: string | undefined;
  let estimatedBytes = 0;
  for (let operatorIndex = 0; operatorIndex < operatorList.fnArray.length; operatorIndex += 1) {
    const code = operatorList.fnArray[operatorIndex];
    yield;
    if (code === setFontOperatorCode) {
      const name = operatorList.argsArray[operatorIndex]?.[0];
      fontName = typeof name === "string" ? name : undefined;
      continue;
    }
    if (!showTextOperatorCodes.has(code)) continue;
    const entries = operatorList.argsArray[operatorIndex]?.[0];
    if (!Array.isArray(entries)) continue;
    const strings: string[] = [];
    const advances: number[] = [];
    for (const entry of entries) {
      yield;
      let text: string;
      let advance: number;
      if (typeof entry === "number") {
        advance = -entry;
        text = advance >= 100 ? " " : "";
      } else if (entry && typeof entry === "object" && "unicode" in entry && typeof entry.unicode === "string") {
        text = entry.unicode;
        if (!text) continue;
        advance = "width" in entry && typeof entry.width === "number" && Number.isFinite(entry.width) ? entry.width : 0;
      } else continue;
      // Reserve conservatively for expanded text, advance arrays and candidate indexes.
      // Oversized/unsupported pages retain the accurate DOM Range fallback.
      estimatedBytes += 48 + text.length * 100;
      if (estimatedBytes > maxBytes) return null;
      strings.push(text);
      advances.push(advance);
    }
    if (strings.length) runs.push({ strings, advances: Float64Array.from(advances), fontName });
  }
  return runs;
}

const addPosting = (index: Map<string, number[]>, key: string, runIndex: number) => {
  const posting = index.get(key);
  if (posting) {
    if (posting.at(-1) !== runIndex) {
      posting.push(runIndex);
      return 8;
    }
    return 0;
  }
  index.set(key, [runIndex]);
  return 80 + key.length * 2;
};

export function* preparePdfGeometry(
  compactRuns: readonly PdfCompactTextRun[],
  maxBytes = PDF_GEOMETRY_MAX_BYTES,
): Generator<void, PdfPreparedGeometry | null> {
  const prepared: PdfPreparedGeometry = { runs: [], grams: new Map(), characters: new Map(), retainedBytes: 0 };
  for (const compact of compactRuns) {
    const run: PositionedTextRun = { text: "", starts: [], ends: [], fontName: compact.fontName };
    let advance = 0;
    for (let entryIndex = 0; entryIndex < compact.strings.length; entryIndex += 1) {
      const text = compact.strings[entryIndex].normalize("NFKC");
      const width = compact.advances[entryIndex];
      for (let offset = 0; offset < text.length; offset += 1) {
        run.text += text[offset];
        run.starts.push(advance + (width * offset) / text.length);
        run.ends.push(advance + (width * (offset + 1)) / text.length);
        yield;
      }
      advance += width;
      yield;
    }
    if (!run.text) continue;
    const runIndex = prepared.runs.length;
    prepared.runs.push(run);
    prepared.retainedBytes += 96 + run.text.length * 18 + (run.fontName?.length ?? 0) * 2;
    for (let offset = 0; offset < run.text.length; offset += 1) {
      prepared.retainedBytes += addPosting(prepared.characters, run.text[offset], runIndex);
      if (offset + GRAM_LENGTH <= run.text.length) {
        prepared.retainedBytes += addPosting(prepared.grams, run.text.slice(offset, offset + GRAM_LENGTH), runIndex);
      }
      if (prepared.retainedBytes > maxBytes) return null;
      yield;
    }
  }
  return prepared;
}

export const compactPdfGeometryItem = (item: PdfTextItem, index: number): PdfGeometryItem => ({
  index,
  str: item.str,
  dir: item.dir,
  fontName: item.fontName,
  width: item.width,
  textScale: item.transform ? Math.hypot(item.transform[0] ?? 0, item.transform[1] ?? 0) / 1000 : 0,
});

export function* mapPdfGeometryItems(
  prepared: PdfPreparedGeometry,
  items: readonly PdfGeometryItem[],
): Generator<void, Array<{ index: number; map: PdfTextItemAdvanceMap | null }>> {
  const result: Array<{ index: number; map: PdfTextItemAdvanceMap | null }> = [];
  const memo = new Map<string, PdfTextItemAdvanceMap | null>();
  for (const item of items) {
    const identity = JSON.stringify([item.str, item.dir, item.fontName, item.width, item.textScale]);
    if (memo.has(identity)) {
      result.push({ index: item.index, map: memo.get(identity)! });
      yield;
      continue;
    }
    let bestMap: PdfTextItemAdvanceMap | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    const matchedRuns = new Set<number>();
    for (let length = item.str.length; length > 0; length -= 1) {
      const prefix = item.str.slice(0, length);
      const candidates =
        length >= GRAM_LENGTH ? prepared.grams.get(prefix.slice(0, GRAM_LENGTH)) : prepared.characters.get(prefix[0]);
      for (const runIndex of candidates ?? []) {
        yield;
        if (matchedRuns.has(runIndex)) continue;
        const run = prepared.runs[runIndex];
        if (item.fontName && run.fontName && item.fontName !== run.fontName) continue;
        let searchFrom = 0;
        for (;;) {
          const offset = run.text.indexOf(prefix, searchFrom);
          yield;
          if (offset < 0) break;
          matchedRuns.add(runIndex);
          const end = offset + length;
          searchFrom = offset + Math.max(1, length);
          const directionalStart = run.starts[offset];
          const directionalEnd = run.ends[end - 1];
          if (item.dir !== "rtl" && directionalEnd <= directionalStart) continue;
          let itemStart = Number.POSITIVE_INFINITY;
          let matchedEnd = Number.NEGATIVE_INFINITY;
          for (let cursor = offset; cursor < end; cursor += 1) {
            itemStart = Math.min(itemStart, run.starts[cursor]);
            matchedEnd = Math.max(matchedEnd, run.ends[cursor]);
            yield;
          }
          const itemEnd =
            item.textScale > 0 && (item.width ?? 0) > 0 ? itemStart + item.width! / item.textScale : matchedEnd;
          const estimatedWidth = (matchedEnd - itemStart) * item.textScale;
          const score =
            length === item.str.length && item.textScale > 0 && (item.width ?? 0) > 0
              ? Math.abs(estimatedWidth - item.width!) / item.width!
              : Math.max(0, estimatedWidth - (item.width ?? estimatedWidth)) /
                Math.max(1, item.width ?? estimatedWidth);
          if (!bestMap || score < bestScore - 0.000001) {
            const starts = new Float64Array(item.str.length).fill(Number.NaN);
            const ends = new Float64Array(item.str.length).fill(Number.NaN);
            starts.set(run.starts.slice(offset, end));
            ends.set(run.ends.slice(offset, end));
            bestMap = { starts, ends, itemStart, itemEnd };
            bestScore = score;
          }
        }
      }
      // All runs containing this prefix were compared with the original width
      // score; a shorter prefix must never displace a valid longer match.
      if (bestMap) break;
      yield;
    }
    memo.set(identity, bestMap);
    result.push({ index: item.index, map: bestMap });
  }
  return result;
}

/** Synchronous pure adapter retained for geometry unit tests and benchmarks. UI uses the async client. */
export const createPdfTextItemAdvanceMaps = (
  items: readonly PdfTextItem[],
  operatorList: PdfTextOperatorList,
  showTextOperatorCodes: ReadonlySet<number>,
  setFontOperatorCode?: number,
): Array<PdfTextItemAdvanceMap | null> => {
  const compact = finishPdfGeometrySteps(
    extractPdfGeometryRuns(operatorList, showTextOperatorCodes, setFontOperatorCode),
  );
  const prepared = compact && finishPdfGeometrySteps(preparePdfGeometry(compact));
  const maps: Array<PdfTextItemAdvanceMap | null> = Array.from({ length: items.length }, () => null);
  if (prepared) {
    for (const { index, map } of finishPdfGeometrySteps(
      mapPdfGeometryItems(prepared, items.map(compactPdfGeometryItem)),
    ))
      maps[index] = map;
  }
  return maps;
};
