import type { Range } from "@obim/editor/codemirror-state";
import { Decoration, EditorView } from "@obim/editor/codemirror-view";
import {
  editableBodyStart,
  frontmatterSourceEditingState,
  frontmatterState,
} from "@obim/editor/extensions/FrontmatterExtension";

const opening = Decoration.line({ class: "cm-frontmatter-line cm-frontmatter-opening" });
const line = Decoration.line({ class: "cm-frontmatter-line" });
const closing = Decoration.line({ class: "cm-frontmatter-line cm-frontmatter-closing" });
const key = Decoration.mark({ class: "cm-frontmatter-key" });

export const frontmatterSource = EditorView.decorations.compute(
  [frontmatterState, frontmatterSourceEditingState],
  (state) => {
    const parsed = state.field(frontmatterState);
    if (parsed.kind === "none" || !parsed.envelope || editableBodyStart(state) > 0) return Decoration.none;

    // The envelope can include the newline after the closing fence. Keep the first body line untouched.
    const { from, to } = parsed.envelope.bodyRange;
    const ranges: Range<Decoration>[] = [opening.range(0), closing.range(to)];
    for (let pos = from; pos < to; pos = state.doc.lineAt(pos).to + 1) {
      ranges.push(line.range(pos));
    }

    if (parsed.kind === "valid") {
      for (const { keyRange, valueRange, value } of parsed.properties) {
        // Even a key can have an empty source range, e.g. an explicit !!str with no text.
        if (keyRange.from < keyRange.to) ranges.push(key.range(keyRange.from, keyRange.to));
        if (valueRange.from < valueRange.to) {
          const mark = Decoration.mark({ class: `cm-frontmatter-value cm-frontmatter-${value.kind}` });
          ranges.push(mark.range(valueRange.from, valueRange.to));
        }
      }
    }
    return Decoration.set(ranges, true);
  },
);
