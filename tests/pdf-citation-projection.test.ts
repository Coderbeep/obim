import { expect, test } from "vitest";
import {
  indexPdfCitations,
  groupPdfSelections,
  projectPdfReferences,
  pdfHighlightPanelRows,
  pdfBacklinkRows,
  pdfHoveredReferenceIndexes,
} from "../src/renderer/src/features/files/pdfCitationProjection";
import { referenceKey, selectionKey } from "../src/renderer/src/features/files/pdfReferenceKeys";
import type { PdfNoteReference } from "../src/renderer/src/features/files/usePdfReferences";
import type { PdfViewerReference } from "../src/renderer/src/features/files/pdfViewerTypes";

const selection = (startItem = 0) => ({ startItem, startOffset: 0, endItem: startItem, endOffset: 4 });
const citation = (overrides: Partial<PdfNoteReference> = {}): PdfNoteReference => ({
  page: 1,
  notePath: "/notes/one.md",
  noteRelativePath: "notes/one.md",
  destination: "book.pdf#page=1",
  label: "Passage",
  line: 3,
  ...overrides,
});
const points = [0, 10, 10, 10, 0, 0, 10, 0];
const mark = (overrides: Partial<PdfViewerReference> = {}): PdfViewerReference => ({
  page: 1,
  annotationId: "native",
  quadPoints: points,
  ...overrides,
});
const project = (
  references: PdfNoteReference[],
  embeddedAnnotations: PdfViewerReference[] = [],
  measurements = new Map<number, Map<string, number[]>>(),
  linkedSelection: Parameters<typeof groupPdfSelections>[1] = null,
  pendingResize: Parameters<typeof projectPdfReferences>[0]["pendingResize"] = null,
) => {
  const indexedCitations = indexPdfCitations(references);
  return projectPdfReferences({
    embeddedAnnotations,
    indexedCitations,
    selectionsByPage: groupPdfSelections(indexedCitations, linkedSelection),
    measurements,
    pendingResize,
  });
};

test("indexing skips page-only citations, retains duplicates and groups selections in source order", () => {
  const first = citation({ selection: selection() });
  const second = citation({ selection: selection(), line: 8 });
  const native = citation({ annotationId: "native" });
  const references = Object.freeze([citation(), first, second, native]);
  const indexed = indexPdfCitations(references);
  expect([...indexed.keys()]).toEqual([selectionKey(1, selection()), "1:native"]);
  expect(indexed.get(selectionKey(1, selection()))).toEqual([first, second]);
  const linked = { page: 4, key: "temporary", selection: selection(8) };
  const grouped = groupPdfSelections(indexed, linked);
  expect([...grouped.keys()]).toEqual([1, 4]);
  expect([...grouped.get(1)!]).toEqual([[selectionKey(1, selection()), first.selection]]);
  expect(grouped.get(4)?.get("temporary")).toBe(linked.selection);
});

test("multiple selection aliases attach to only the first matching native mark without mutating inputs", () => {
  const first = Object.freeze(mark());
  const duplicate = Object.freeze(mark({ annotationId: "distinct" }));
  const a = citation({ selection: selection() });
  const b = citation({ selection: selection(1) });
  const direct = citation({ annotationId: "native" });
  const measurements = new Map([
    [
      1,
      new Map([
        [referenceKey(a)!, points],
        [referenceKey(b)!, points],
      ]),
    ],
  ]);
  const snapshot = structuredClone({ references: [direct, a, b], marks: [first, duplicate], measurements });
  const { referencesByPage, citationsByTarget } = project([direct, a, b], [first, duplicate], measurements);
  expect(referencesByPage.get(1)).toHaveLength(2);
  expect(referencesByPage.get(1)?.[0].selectionKeys).toEqual([referenceKey(a), referenceKey(b)]);
  expect(referencesByPage.get(1)?.[1]).toBe(duplicate);
  expect(citationsByTarget.get("1:native")).toEqual([direct, a, b]);
  expect(citationsByTarget.get(referenceKey(a)!)).toEqual([a]);
  expect({ references: [direct, a, b], marks: [first, duplicate], measurements }).toEqual(snapshot);
});

test("equal derived geometry stays distinct and linked-only marks are temporary", () => {
  const a = citation({ selection: selection() });
  const b = citation({ selection: selection(1) });
  const linked = { page: 2, key: selectionKey(2, selection(4)), selection: selection(4) };
  const result = project(
    [a, b],
    [],
    new Map([
      [
        1,
        new Map([
          [referenceKey(a)!, points],
          [referenceKey(b)!, points],
        ]),
      ],
    ]),
    linked,
  );
  expect(result.referencesByPage.get(1)?.map(referenceKey)).toEqual([referenceKey(a), referenceKey(b)]);
  expect(result.referencesByPage.get(2)?.[0]).toMatchObject({
    temporary: true,
    color: "yellow",
    fill: "rgb(255 217 51 / 0.35)",
  });
  expect(pdfHighlightPanelRows(result.referencesByPage, result.citationsByTarget)).toHaveLength(2);
});

test("resize preview matches both page and ID and participates in alias matching", () => {
  const original = mark();
  const otherPage = mark({ page: 2 });
  const previewPoints = points.map((value) => value + 20);
  const ref = citation({ selection: selection() });
  const result = project(
    [ref],
    [original, otherPage],
    new Map([[1, new Map([[referenceKey(ref)!, previewPoints]])]]),
    null,
    { original, preview: { ...original, quadPoints: previewPoints } },
  );
  expect(result.referencesByPage.get(1)?.[0]).toMatchObject({
    quadPoints: previewPoints,
    selectionKeys: [referenceKey(ref)],
  });
  expect(result.referencesByPage.get(2)?.[0]).toBe(otherPage);
  expect(original.quadPoints).toBe(points);
});

test("panel pages sort numerically with native order and contents/excerpt/label/default title fallbacks", () => {
  const refs = [
    mark({ page: 10 }),
    mark({ annotationId: "excerpt" }),
    mark({ annotationId: "label" }),
    mark({ annotationId: "empty" }),
  ];
  const excerpt = citation({
    annotationId: "excerpt",
    occurrence: { from: 0, to: 4, heading: "", excerpt: "Context" },
  });
  const label = citation({ annotationId: "label" });
  const result = project([excerpt, label], [{ ...refs[0], contents: "Native contents" }, ...refs.slice(1)]);
  const rows = pdfHighlightPanelRows(result.referencesByPage, result.citationsByTarget);
  expect(rows.map((row) => [row.page, row.key, row.title])).toEqual([
    [1, "1:excerpt", "Context"],
    [1, "1:label", "Passage"],
    [1, "1:empty", "Highlight"],
    [10, "10:native", "Native contents"],
  ]);
});

test("backlinks disambiguate duplicate basenames, sort mentions and preserve same-line ordinals and keys", () => {
  const occurrence = (from: number) => ({ from, to: from + 4, heading: "", excerpt: "" });
  const late = citation({ line: 9, occurrence: occurrence(90) });
  const second = citation({ line: 3, occurrence: occurrence(30) });
  const first = citation({ line: 3, occurrence: occurrence(20) });
  const other = citation({ notePath: "/other/one.md", noteRelativePath: "other/one.md" });
  const unique = citation({ notePath: "/unique.MD", noteRelativePath: "unique.MD" });
  const input = Object.freeze([late, other, second, first, unique]);
  expect(pdfBacklinkRows(input).map(({ key, title, location }) => ({ key, title, location }))).toEqual([
    { key: "/notes/one.md:20", title: "notes/one", location: "Line 3 · 1" },
    { key: "/notes/one.md:30", title: "notes/one", location: "Line 3 · 2" },
    { key: "/notes/one.md:90", title: "notes/one", location: "Line 9" },
    { key: "/other/one.md:0", title: "other/one", location: undefined },
    { key: "/unique.MD:0", title: "unique", location: undefined },
  ]);
  expect(input).toEqual([late, other, second, first, unique]);
  expect(pdfBacklinkRows([citation({ line: 4 }), citation({ line: 4 })]).map((row) => [row.key, row.location])).toEqual(
    [
      ["/notes/one.md:0", "Line 4 · 1"],
      ["/notes/one.md:1", "Line 4 · 2"],
    ],
  );
});

test("hover finds aliases and direct targets on the matched page only", () => {
  const ref = citation({ selection: selection(), destination: "book.pdf#page=1&selection=0,0,0,4" });
  const pages = new Map([
    [1, [mark({ selectionKeys: [referenceKey(ref)!] }), { page: 1, selection: selection() }]],
    [2, [mark({ page: 2 })]],
  ]);
  const untouched = pages.get(2)!;
  Object.defineProperty(untouched, "flatMap", {
    get: () => {
      throw new Error("unrelated page inspected");
    },
  });
  const hover = { owner: "test", notePath: ref.notePath, destination: ref.destination };
  expect([...pdfHoveredReferenceIndexes([ref], hover, pages)]).toEqual([[1, [0, 1]]]);
  expect(pdfHoveredReferenceIndexes([ref], null, pages).size).toBe(0);
  expect(pdfHoveredReferenceIndexes([ref], { ...hover, destination: "missing" }, pages).size).toBe(0);
  expect(pdfHoveredReferenceIndexes([ref], hover, new Map()).size).toBe(0);
});
