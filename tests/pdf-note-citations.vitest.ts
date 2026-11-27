import { afterEach, describe, it, expect } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { pdfCitationOccurrences } from "../src/shared/pdf-reference-links";
import { revealPdfCitation } from "../src/renderer/src/features/files/revealPdfCitation";
import { pdfPassageText } from "../src/renderer/src/features/files/pdfSearch";
const notePath = "Notes/Reading.md";
let view: EditorView;
function editor(doc: string, anchor = 0) {
  view = new EditorView({ parent: document.body, state: EditorState.create({ doc, selection: { anchor } }) });
  return view;
}
afterEach(() => view?.destroy());
describe("PDF citations in the Markdown editor", () => {
  it("reveals either use on the same line after a CRLF note gains a paragraph", () => {
    const source =
      "## Methods\r\nFor A [one][paper] and for B [two][paper].\r\n\r\n[paper]: ./a.pdf#page=2&annotation=1R";
    const [first, second] = pdfCitationOccurrences(source);
    editor("Preface\n\n" + source.replaceAll("\r\n", "\n"));
    for (const ref of [second, first]) {
      revealPdfCitation(view, { ...ref, notePath, noteRelativePath: notePath });
      const range = view.state.selection.main;
      expect(view.state.doc.sliceString(range.from, range.to)).toBe("[" + ref.label + "][paper]");
    }
  });
  it("refuses to open a different surviving occurrence when the intended one was deleted", () => {
    const link = "[[Paper.pdf#page=1&selection=0,0,0,3|Paper]]";
    const first = "## Methods\n" + link;
    const other = "## Results\n" + link;
    const [removed] = pdfCitationOccurrences(first + "\n" + other);
    editor(other);
    expect(() => revealPdfCitation(view, { ...removed, notePath, noteRelativePath: notePath })).toThrow(/removed/);
  });
  it("reassembles a split word without inserting spaces inside it", () => {
    const items = [
      { str: "micro", width: 39, height: 16, transform: [16, 0, 0, 16, 24, 100] },
      { str: "scope", width: 41, height: 16, transform: [16, 0, 0, 16, 63, 100] },
    ];
    expect(
      pdfPassageText(
        items,
        items.map((item, i) => ({ itemIndex: i, start: 0, end: item.str.length })),
      ),
    ).toBe("microscope");
  });
});
