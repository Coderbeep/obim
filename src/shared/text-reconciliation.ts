export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

const replacement = (before: string, after: string, offset = 0): TextEdit[] => {
  let start = 0;
  let end = before.length;
  let afterEnd = after.length;
  while (start < end && start < afterEnd && before[start] === after[start]) start++;
  while (end > start && afterEnd > start && before[end - 1] === after[afterEnd - 1]) {
    end--;
    afterEnd--;
  }
  return start === end && start === afterEnd
    ? []
    : [{ from: offset + start, to: offset + end, insert: after.slice(start, afterEnd) }];
};

/** Source-preserving line diff, with character-precise boundaries inside changed hunks. */
export const textEdits = (before: string, after: string, precise = true): TextEdit[] => {
  if (before === after) return [];
  const lines = (text: string) => text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
  const left = lines(before);
  const right = lines(after);
  let first = 0;
  while (first < left.length && first < right.length && left[first] === right[first]) first++;
  let lastLeft = left.length;
  let lastRight = right.length;
  while (lastLeft > first && lastRight > first && left[lastLeft - 1] === right[lastRight - 1]) {
    lastLeft--;
    lastRight--;
  }
  const offset = left.slice(0, first).join("").length;
  const a = left.slice(first, lastLeft);
  const b = right.slice(first, lastRight);
  // shortcut: huge changed regions become one conservative hunk; use a bounded Myers diff if these cause frequent conflicts.
  if ((a.length + 1) * (b.length + 1) > 1_000_000)
    return precise
      ? replacement(a.join(""), b.join(""), offset)
      : [{ from: offset, to: offset + a.join("").length, insert: b.join("") }];
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lengths[i * width + j] =
        a[i] === b[j]
          ? 1 + lengths[(i + 1) * width + j + 1]
          : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
  const edits: TextEdit[] = [];
  let i = 0;
  let j = 0;
  let position = offset;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      position += a[i++].length;
      j++;
      continue;
    }
    const from = position;
    let removed = "";
    let inserted = "";
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && a[i] === b[j])) {
      if (j < b.length && (i === a.length || lengths[i * width + j + 1] > lengths[(i + 1) * width + j]))
        inserted += b[j++];
      else removed += a[i++];
    }
    edits.push(
      ...(precise ? replacement(removed, inserted, from) : [{ from, to: from + removed.length, insert: inserted }]),
    );
    position += removed.length;
  }
  return edits;
};

export const applyTextEdits = (source: string, edits: readonly TextEdit[]) => {
  let result = "";
  let position = 0;
  for (const edit of edits) {
    result += source.slice(position, edit.from) + edit.insert;
    position = edit.to;
  }
  return result + source.slice(position);
};

/** Null means intent overlaps: never guess a winner or insert conflict markers into notes. */
export const mergeText = (base: string, local: string, remote: string): string | null => {
  if (local === base || local === remote) return remote;
  if (remote === base) return local;
  const ours = textEdits(base, local, false);
  const theirs = textEdits(base, remote, false);
  const combined = [...ours];
  for (const edit of theirs) {
    let duplicate = false;
    for (const other of ours) {
      if (edit.from === other.from && edit.to === other.to && edit.insert === other.insert) {
        duplicate = true;
        continue;
      }
      const overlaps =
        edit.from === edit.to || other.from === other.to
          ? edit.from <= other.to && other.from <= edit.to
          : edit.from < other.to && other.from < edit.to;
      if (overlaps) return null;
    }
    if (!duplicate) combined.push(edit);
  }
  return applyTextEdits(
    base,
    combined.sort((a, b) => a.from - b.from || a.to - b.to),
  );
};
