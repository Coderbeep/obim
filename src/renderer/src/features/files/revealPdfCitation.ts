import { pdfCitationOccurrences } from "@shared/pdf-reference-links";
import type { IndexedPdfReference } from "@shared/workspace-index";
import type { EditorView } from "@obim/editor/codemirror-view";

export function revealPdfCitation(view: EditorView, ref: IndexedPdfReference) {
  const source = view.state.doc.toString();
  const matches = pdfCitationOccurrences(source).filter(
    (link) => link.destination === ref.destination && (!ref.label || link.label === ref.label),
  );
  const old = ref.occurrence;
  const context = matches.filter(
    ({ occurrence: hit }) => old && hit.excerpt === old.excerpt && hit.heading === old.heading,
  );
  const line = matches.filter((link) => link.line === ref.line);
  const match =
    context.find(({ occurrence }) => occurrence.from === old?.from) ??
    (context.length === 1 ? context[0] : undefined) ??
    (!old && line.length === 1 ? line[0] : undefined);
  if (!match) throw new Error("This citation moved or was removed. Open the highlight to check its links.");
  view.dispatch({ selection: { anchor: match.occurrence.from, head: match.occurrence.to }, scrollIntoView: true });
  view.focus();
}
