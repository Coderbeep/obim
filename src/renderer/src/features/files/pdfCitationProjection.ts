import type { PdfTextSelection } from "@renderer/shared/pdfReference";
import type { PdfReferenceHover } from "@renderer/shared/pdfReferenceHover";
import type { PdfNoteReference } from "./usePdfReferences";
import type { PdfViewerReference } from "./pdfViewerTypes";
import { referenceKey } from "./pdfReferenceKeys";
import { pdfQuadPointsEqual } from "./pdfAnnotationGeometry";
import { highlightFill } from "./pdfHighlightLayer";

type IndexedCitations = ReadonlyMap<string, PdfNoteReference[]>;
type SelectionsByPage = ReadonlyMap<number, ReadonlyMap<string, PdfTextSelection>>;
type ReferencesByPage = ReadonlyMap<number, readonly PdfViewerReference[]>;
const DEFAULT_HIGHLIGHT = "yellow";
const DEFAULT_HIGHLIGHT_FILL = highlightFill(DEFAULT_HIGHLIGHT);

export const indexPdfCitations = (references: readonly PdfNoteReference[]) => {
  const grouped = new Map<string, PdfNoteReference[]>();
  for (const citation of references) {
    const key = referenceKey(citation);
    if (!key) continue;
    const existing = grouped.get(key);
    if (existing) existing.push(citation);
    else grouped.set(key, [citation]);
  }
  return grouped;
};

export const groupPdfSelections = (
  indexedCitations: IndexedCitations,
  linkedSelection: { page: number; key: string; selection: PdfTextSelection } | null,
) => {
  const pages = new Map<number, Map<string, PdfTextSelection>>();
  const add = (page: number, key: string, range: PdfTextSelection) => {
    const selections = pages.get(page) ?? new Map<string, PdfTextSelection>();
    selections.set(key, range);
    pages.set(page, selections);
  };
  for (const [key, [citation]] of indexedCitations) if (citation.selection) add(citation.page, key, citation.selection);
  if (linkedSelection) add(linkedSelection.page, linkedSelection.key, linkedSelection.selection);
  return pages;
};

export const projectPdfReferences = ({
  embeddedAnnotations,
  indexedCitations,
  selectionsByPage,
  measurements,
  pendingResize,
}: {
  embeddedAnnotations: readonly PdfViewerReference[];
  indexedCitations: IndexedCitations;
  selectionsByPage: SelectionsByPage;
  measurements: ReadonlyMap<number, ReadonlyMap<string, number[]>>;
  pendingResize: { original: PdfViewerReference; preview: PdfViewerReference } | null;
}) => {
  const referencesByPage = new Map<number, PdfViewerReference[]>();
  const citationsByTarget = new Map(indexedCitations);
  for (const mark of embeddedAnnotations) {
    const marks = referencesByPage.get(mark.page) ?? [];
    marks.push(
      pendingResize &&
        pendingResize.original.annotationId === mark.annotationId &&
        pendingResize.original.page === mark.page
        ? { ...mark, quadPoints: pendingResize.preview.quadPoints }
        : mark,
    );
    referencesByPage.set(mark.page, marks);
  }
  for (const [page, selections] of selectionsByPage) {
    const marks = referencesByPage.get(page) ?? [];
    const native = marks.slice();
    for (const [key, selection] of selections) {
      const quadPoints = measurements.get(page)?.get(key);
      const citations = indexedCitations.get(key);
      const match = quadPoints
        ? native.findIndex((mark) => mark.quadPoints && pdfQuadPointsEqual(mark.quadPoints, quadPoints))
        : -1;
      if (match >= 0) {
        const mark = marks[match];
        const target = referenceKey(mark)!;
        marks[match] = { ...mark, selectionKeys: [...(mark.selectionKeys ?? []), key] };
        if (citations) citationsByTarget.set(target, [...(citationsByTarget.get(target) ?? []), ...citations]);
      } else {
        marks.push({
          page,
          selection,
          selectionKeys: [key],
          quadPoints,
          color: DEFAULT_HIGHLIGHT,
          fill: DEFAULT_HIGHLIGHT_FILL,
          temporary: !citations,
        });
      }
    }
    referencesByPage.set(page, marks);
  }
  return { referencesByPage, citationsByTarget };
};

export const pdfHighlightPanelRows = (referencesByPage: ReferencesByPage, citationsByTarget: IndexedCitations) => {
  return Array.from(referencesByPage.entries())
    .sort(([a], [b]) => a - b)
    .flatMap(([page, refs]) =>
      refs
        .filter((ref) => !ref.temporary)
        .map((ref) => {
          const key = referenceKey(ref)!;
          const citations = citationsByTarget.get(key) ?? [];
          return {
            key,
            page,
            reference: ref,
            citations,
            title: ref.contents || citations[0]?.occurrence?.excerpt || citations[0]?.label || "Highlight",
          };
        }),
    );
};

export const pdfBacklinkRows = (citations: readonly PdfNoteReference[]) => {
  const groups = new Map<string, PdfNoteReference[]>();
  const titles = new Map<string, number>();
  for (const ref of citations) {
    const group = groups.get(ref.notePath);
    if (group) group.push(ref);
    else {
      const name = ref.noteRelativePath.split("/").at(-1)!;
      titles.set(name, (titles.get(name) ?? 0) + 1);
      groups.set(ref.notePath, [ref]);
    }
  }
  return Array.from(groups.values()).flatMap((group) => {
    const path = group[0].noteRelativePath;
    const name = path.split("/").at(-1)!;
    const title = (titles.get(name) === 1 ? name : path).replace(/\.md$/i, "");
    group.sort((a, b) => a.line - b.line || (a.occurrence?.from ?? 0) - (b.occurrence?.from ?? 0));
    let ordinal = 0;
    return group.map((reference, i) => {
      ordinal = group[i - 1]?.line === reference.line ? ordinal + 1 : 1;
      const repeated = ordinal > 1 || group[i + 1]?.line === reference.line;
      const location = repeated ? `Line ${reference.line} · ${ordinal}` : `Line ${reference.line}`;
      return {
        key: reference.notePath + ":" + (reference.occurrence?.from ?? i),
        reference,
        title,
        location: group.length > 1 ? location : undefined,
      };
    });
  });
};

export const pdfHoveredReferenceIndexes = (
  noteReferences: readonly PdfNoteReference[],
  hoveredReference: PdfReferenceHover | null,
  referencesByPage: ReferencesByPage,
): ReadonlyMap<number, readonly number[]> => {
  const hovered =
    hoveredReference &&
    noteReferences.find(
      (note) => note.notePath === hoveredReference.notePath && note.destination === hoveredReference.destination,
    );
  const hoveredKey = hovered && referenceKey(hovered);
  const pages = new Map<number, readonly number[]>();
  if (hovered && hoveredKey) {
    const indexes = referencesByPage
      .get(hovered.page)
      ?.flatMap((ref, i) => (referenceKey(ref) === hoveredKey || ref.selectionKeys?.includes(hoveredKey) ? [i] : []));
    if (indexes?.length) pages.set(hovered.page, indexes);
  }
  return pages;
};
