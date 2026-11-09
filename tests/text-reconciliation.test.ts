import { expect, test } from "vitest";
import { applyTextEdits, mergeText, textEdits } from "../src/shared/text-reconciliation";

test("diffs round-trip source, including repeated lines, Unicode and line endings", () => {
  const sources = [
    "",
    "one",
    "one\n",
    "a\r\nb\r\n",
    "a\rb\r",
    "😀\n你好",
    "a\na\nb\na\n",
    "---\nkey: old # comment\n---\nbody",
  ];
  for (const before of sources)
    for (const after of sources) {
      const edits = textEdits(before, after);
      expect(applyTextEdits(before, edits)).toBe(after);
      expect(applyTextEdits(before, textEdits(before, after, false))).toBe(after);
      for (let i = 1; i < edits.length; i++) expect(edits[i].from).toBeGreaterThanOrEqual(edits[i - 1].to);
    }
});

test("merges independent fields and prose without rewriting source formatting", () => {
  const base = "---\r\ntitle: Before # keep\r\ndue: 2026-11-10\r\n---\r\n\r\nOriginal body";
  const local = base.replace("Original body", "My unsaved body 😀");
  const remote = base.replace("2026-11-10", "2026-11-12");
  expect(mergeText(base, local, remote)).toBe(remote.replace("Original body", "My unsaved body 😀"));
  expect(mergeText(base, remote, local)).toBe(mergeText(base, local, remote));
});

test("identical edits converge, but two different changes to one line never invent a combined value", () => {
  const base = "due: 2026-11-10\nbody\n";
  const local = base.replace("11-10", "11-11");
  const remote = base.replace("11-10", "12-10");
  expect(mergeText(base, local, remote)).toBeNull();
  expect(mergeText(base, local, local)).toBe(local);
  expect(mergeText(base, base, remote)).toBe(remote);
  expect(mergeText(base, local, base)).toBe(local);
});

test("handles adjacent edits and rejects edit/delete and competing insertions", () => {
  expect(mergeText("a\nb\nc\n", "A\nb\nc\n", "a\nB\nc\n")).toBe("A\nB\nc\n");
  expect(mergeText("a\nb\nc\n", "a\nc\n", "a\nB\nc\n")).toBeNull();
  expect(mergeText("a\nb\n", "a\nours\nb\n", "a\ntheirs\nb\n")).toBeNull();
});

test("bounds work on large changed regions without losing either source", () => {
  const before = Array.from({ length: 1100 }, (_, i) => `before-${i}\n`).join("");
  const after = before.replaceAll("before", "after");
  expect(applyTextEdits(before, textEdits(before, after))).toBe(after);
  expect(mergeText(before, after, before.replace("before-500", "authored"))).toBeNull();
});
