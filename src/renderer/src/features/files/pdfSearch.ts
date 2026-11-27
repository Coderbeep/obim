export { createPdfTextItemAdvanceMaps } from "./pdfGeometry";

export interface PdfTextItem {
  str: string;
  dir?: string;
  fontName?: string;
  hasEOL?: boolean;
  width?: number;
  height?: number;
  transform?: number[];
}

export interface PdfTextOperatorList {
  fnArray: number[];
  argsArray: unknown[][];
}

export interface PdfTextItemAdvanceMap {
  starts: Float64Array;
  ends: Float64Array;
  itemStart: number;
  itemEnd: number;
}

export interface PdfPageTextIndex {
  text: string;
  items: string[];
  sourceItemIndexes: Int32Array;
  sourceOffsets: Uint32Array;
  sourceEndOffsets: Uint32Array;
  normalizedText: string;
  normalizedSourceItemIndexes: Int32Array;
  normalizedSourceOffsets: Uint32Array;
  normalizedSourceEndOffsets: Uint32Array;
}

export interface PdfItemMatchRange {
  itemIndex: number;
  start: number;
  end: number;
}

export interface PdfPageTextMatch {
  start: number;
  end: number;
  itemRanges: PdfItemMatchRange[];
}

export interface PdfTextItemMatchGeometry {
  startFraction: number;
  endFraction: number;
}

const MATCH_GEOMETRY_EPSILON = 0.001;

export const pdfTextItemMatchGeometry = (
  map: PdfTextItemAdvanceMap,
  startOffset: number,
  endOffset: number,
): PdfTextItemMatchGeometry | null => {
  if (startOffset < 0 || endOffset <= startOffset || endOffset > map.ends.length) return null;
  const itemWidth = map.itemEnd - map.itemStart;
  const start = map.starts[startOffset];
  const end = map.ends[endOffset - 1];
  if (!(itemWidth > 0) || !Number.isFinite(start) || !Number.isFinite(end)) return null;

  const startFraction = (start - map.itemStart) / itemWidth;
  const endFraction = (end - map.itemStart) / itemWidth;
  if (
    startFraction < -MATCH_GEOMETRY_EPSILON ||
    endFraction > 1 + MATCH_GEOMETRY_EPSILON ||
    endFraction <= startFraction
  )
    return null;

  return {
    startFraction: Math.max(0, startFraction),
    endFraction: Math.min(1, endFraction),
  };
};

const isWhitespace = (character: string | undefined) => Boolean(character && /\s/u.test(character));

const SEARCH_DASH_PATTERN = /[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/gu;

const normalizeSearchText = (value: string) =>
  value.normalize("NFKD").replace(/\p{M}/gu, "").replace(SEARCH_DASH_PATTERN, "-").normalize("NFKC");

const collapseWhitespace = (value: string) => value.trim().replace(/\s+/gu, " ");

const needsSpaceBetween = (previous: PdfTextItem, current: PdfTextItem) => {
  if (!previous.str || !current.str || isWhitespace(previous.str.at(-1)) || isWhitespace(current.str[0])) return false;
  if (previous.hasEOL) return true;

  const previousTransform = previous.transform;
  const currentTransform = current.transform;
  if (!previousTransform || !currentTransform) return true;

  const fontHeight = Math.max(previous.height ?? 0, current.height ?? 0, Math.abs(previousTransform[3] ?? 0), 1);
  const sameLine = Math.abs((previousTransform[5] ?? 0) - (currentTransform[5] ?? 0)) <= fontHeight * 0.45;
  if (!sameLine) return true;

  const previousX = previousTransform[4] ?? 0;
  const currentX = currentTransform[4] ?? 0;
  const gap =
    current.dir === "rtl"
      ? previousX - (currentX + (current.width ?? 0))
      : currentX - (previousX + (previous.width ?? 0));
  return gap > fontHeight * 0.12;
};

export function pdfPassageText(items: readonly PdfTextItem[], ranges: readonly PdfItemMatchRange[]): string {
  let quote = "";
  let previous: PdfTextItem | undefined;
  for (const range of ranges) {
    const item = items[range.itemIndex];
    if (previous?.hasEOL) quote += "\n";
    else if (previous && needsSpaceBetween(previous, item)) quote += " ";
    quote += item.str.slice(range.start, range.end);
    previous = item;
  }
  return quote.trim();
}

const isHyphenatedLineBreak = (current: PdfTextItem, next: PdfTextItem | undefined) => {
  if (!current.hasEOL || !next?.str) return false;
  const dashOffset = current.str.search(/[-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]\s*$/u);
  if (dashOffset <= 0) return false;
  const beforeDash = current.str[dashOffset - 1];
  const nextCharacter = next.str.trimStart()[0];
  return /[\p{L}\p{N}]/u.test(beforeDash) && /\p{L}/u.test(nextCharacter ?? "");
};

interface MutableTextVariant {
  text: string;
  sourceItemIndexes: number[];
  sourceOffsets: number[];
  sourceEndOffsets: number[];
}

const appendVariantCharacter = (
  variant: MutableTextVariant,
  character: string,
  itemIndex: number,
  sourceOffset: number,
  sourceEndOffset = sourceOffset + character.length,
) => {
  if (isWhitespace(character)) {
    if (!variant.text || variant.text.endsWith(" ")) return;
    variant.text += " ";
  } else {
    variant.text += character;
  }
  // A searchable unit is UTF-16, while a source character can span two units
  // or normalize into several. Every output unit points to the full source span.
  for (let offset = 0; offset < character.length; offset += 1) {
    variant.sourceItemIndexes.push(itemIndex);
    variant.sourceOffsets.push(sourceOffset);
    variant.sourceEndOffsets.push(sourceEndOffset);
  }
};

const appendNormalizedSourceCharacter = (
  variant: MutableTextVariant,
  sourceCharacter: string,
  itemIndex: number,
  sourceOffset: number,
) => {
  const normalized = normalizeSearchText(sourceCharacter);
  for (let offset = 0; offset < normalized.length; offset += 1) {
    appendVariantCharacter(variant, normalized[offset], itemIndex, sourceOffset, sourceOffset + sourceCharacter.length);
  }
};

const createNormalizedTextVariant = (items: readonly PdfTextItem[]) => {
  const variant: MutableTextVariant = { text: "", sourceItemIndexes: [], sourceOffsets: [], sourceEndOffsets: [] };

  items.forEach((item, itemIndex) => {
    const previous = items[itemIndex - 1];
    if (previous && !isHyphenatedLineBreak(previous, item) && needsSpaceBetween(previous, item)) {
      appendVariantCharacter(variant, " ", -1, 0);
    }

    const next = items[itemIndex + 1];
    const joinsNextLine = isHyphenatedLineBreak(item, next);
    const trailingDashOffset = joinsNextLine ? item.str.search(/[-\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]\s*$/u) : -1;
    for (let sourceOffset = 0; sourceOffset < item.str.length;) {
      const codePoint = item.str.codePointAt(sourceOffset);
      if (codePoint === undefined) break;
      const sourceCharacter = String.fromCodePoint(codePoint);
      if (/^\p{M}+$/u.test(sourceCharacter) && variant.sourceItemIndexes.at(-1) === itemIndex) {
        const previousStart = variant.sourceOffsets.at(-1);
        for (
          let cursor = variant.sourceOffsets.length - 1;
          cursor >= 0 && variant.sourceOffsets[cursor] === previousStart;
          cursor -= 1
        ) {
          variant.sourceEndOffsets[cursor] = sourceOffset + sourceCharacter.length;
        }
      }
      if (trailingDashOffset < 0 || sourceOffset < trailingDashOffset) {
        appendNormalizedSourceCharacter(variant, sourceCharacter, itemIndex, sourceOffset);
      }
      sourceOffset += sourceCharacter.length;
    }

    if (item.hasEOL && !joinsNextLine) appendVariantCharacter(variant, " ", -1, 0);
  });

  const text = variant.text.trimEnd();
  return {
    text,
    sourceItemIndexes: Int32Array.from(variant.sourceItemIndexes.slice(0, text.length)),
    sourceOffsets: Uint32Array.from(variant.sourceOffsets.slice(0, text.length)),
    sourceEndOffsets: Uint32Array.from(variant.sourceEndOffsets.slice(0, text.length)),
  };
};

/**
 * Builds searchable text while retaining a character-level route back to the
 * original PDF.js text items. The route lets search highlights stay aligned
 * with the selectable text layer instead of approximating positions.
 */
export const createPdfPageTextIndex = (items: readonly PdfTextItem[]): PdfPageTextIndex => {
  let text = "";
  const sourceItemIndexes: number[] = [];
  const sourceOffsets: number[] = [];
  const sourceEndOffsets: number[] = [];
  const itemStrings = items.map((item) => item.str);

  const appendCharacterSource = (itemIndex: number, offset: number, endOffset = offset + 1) => {
    sourceItemIndexes.push(itemIndex);
    sourceOffsets.push(offset);
    sourceEndOffsets.push(endOffset);
  };

  const appendSpace = (itemIndex = -1, offset = 0) => {
    if (!text || text.endsWith(" ")) return;
    text += " ";
    appendCharacterSource(itemIndex, offset);
  };

  items.forEach((item, itemIndex) => {
    const previous = items[itemIndex - 1];
    if (previous && needsSpaceBetween(previous, item)) appendSpace();

    for (let offset = 0; offset < item.str.length;) {
      const character = String.fromCodePoint(item.str.codePointAt(offset)!);
      let sourceEnd = offset + character.length;
      while (sourceEnd < item.str.length) {
        const mark = String.fromCodePoint(item.str.codePointAt(sourceEnd)!);
        if (!/^\p{M}$/u.test(mark)) break;
        sourceEnd += mark.length;
      }
      if (isWhitespace(character)) {
        appendSpace(itemIndex, offset);
      } else {
        text += character;
        for (let unit = 0; unit < character.length; unit += 1) appendCharacterSource(itemIndex, offset, sourceEnd);
      }
      offset += character.length;
    }

    if (item.hasEOL) appendSpace();
  });

  const trimmedText = text.trimEnd();
  const sourceLength = trimmedText.length;
  const normalized = createNormalizedTextVariant(items);

  return {
    text: trimmedText,
    items: itemStrings,
    sourceItemIndexes: Int32Array.from(sourceItemIndexes.slice(0, sourceLength)),
    sourceOffsets: Uint32Array.from(sourceOffsets.slice(0, sourceLength)),
    sourceEndOffsets: Uint32Array.from(sourceEndOffsets.slice(0, sourceLength)),
    normalizedText: normalized.text,
    normalizedSourceItemIndexes: normalized.sourceItemIndexes,
    normalizedSourceOffsets: normalized.sourceOffsets,
    normalizedSourceEndOffsets: normalized.sourceEndOffsets,
  };
};

export const normalizePdfSearchQuery = (query: string) => {
  const collapsed = collapseWhitespace(query);
  return collapseWhitespace(normalizeSearchText(collapsed)) || collapsed;
};

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

interface PdfSearchTextVariant {
  text: string;
  sourceItemIndexes: Int32Array;
  sourceOffsets: Uint32Array;
  sourceEndOffsets: Uint32Array;
}

const itemRangesForMatch = (index: PdfSearchTextVariant, start: number, end: number) => {
  const ranges: PdfItemMatchRange[] = [];
  for (let cursor = start; cursor < end; cursor += 1) {
    const itemIndex = index.sourceItemIndexes[cursor] ?? -1;
    if (itemIndex < 0) continue;
    const offset = index.sourceOffsets[cursor];
    const sourceEnd = index.sourceEndOffsets[cursor];
    const previous = ranges.at(-1);
    if (previous && previous.itemIndex === itemIndex && offset <= previous.end) {
      previous.end = Math.max(previous.end, sourceEnd);
    } else {
      ranges.push({ itemIndex, start: offset, end: sourceEnd });
    }
  }
  return ranges;
};

const findMatchesInVariant = (variant: PdfSearchTextVariant, query: string) => {
  const expression = new RegExp(escapeRegExp(query), "giu");
  const matches: PdfPageTextMatch[] = [];
  let match: RegExpExecArray | null;
  while ((match = expression.exec(variant.text))) {
    const start = match.index;
    const end = start + match[0].length;
    const itemRanges = itemRangesForMatch(variant, start, end);
    if (itemRanges.length) matches.push({ start, end, itemRanges });
    if (match[0].length === 0) expression.lastIndex += 1;
  }
  return matches;
};

const matchSourceIdentity = (match: PdfPageTextMatch) =>
  match.itemRanges.map((range) => `${range.itemIndex}:${range.start}:${range.end}`).join("|");

const compareMatchesBySource = (left: PdfPageTextMatch, right: PdfPageTextMatch) => {
  const leftStart = left.itemRanges[0];
  const rightStart = right.itemRanges[0];
  return leftStart.itemIndex - rightStart.itemIndex || leftStart.start - rightStart.start;
};

export const findPdfPageTextMatches = (index: PdfPageTextIndex, query: string): PdfPageTextMatch[] => {
  const normalizedQuery = normalizePdfSearchQuery(query);
  if (!normalizedQuery) return [];

  const exactQuery = collapseWhitespace(query);
  const matches = findMatchesInVariant(index, exactQuery);
  const identities = new Set(matches.map(matchSourceIdentity));
  const normalizedVariant = {
    text: index.normalizedText,
    sourceItemIndexes: index.normalizedSourceItemIndexes,
    sourceOffsets: index.normalizedSourceOffsets,
    sourceEndOffsets: index.normalizedSourceEndOffsets,
  };
  for (const match of findMatchesInVariant(normalizedVariant, normalizedQuery)) {
    const identity = matchSourceIdentity(match);
    if (identities.has(identity)) continue;
    identities.add(identity);
    matches.push(match);
  }
  return matches.sort(compareMatchesBySource);
};
