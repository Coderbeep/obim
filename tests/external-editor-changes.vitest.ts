import { expect, test } from "vitest";
import { EditorState } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import { ExternalChange } from "@uiw/react-codemirror";
import { externalEditorChanges } from "../src/renderer/src/features/editor/externalEditorChanges";

test("remote replacements map selection and local undo history without undoing remote edits", () => {
  let state = EditorState.create({
    doc: "title\nbody\n",
    selection: { anchor: 8 },
    extensions: [history(), externalEditorChanges(() => null)],
  });
  state = state.update({
    changes: { from: 6, to: 10, insert: "my draft" },
    selection: { anchor: 14 },
    userEvent: "input.type",
  }).state;
  state = state.update({
    changes: { from: 0, to: state.doc.length, insert: "remote title\nmy draft\n" },
    annotations: ExternalChange.of(true),
  }).state;
  expect(state.doc.toString()).toBe("remote title\nmy draft\n");
  expect(state.selection.main.anchor).toBe(21);
  const target = () => ({
    state,
    dispatch: (transaction: { state: EditorState }) => {
      state = transaction.state;
    },
  });
  expect(undo(target())).toBe(true);
  expect(state.doc.toString()).toBe("remote title\nbody\n");
  expect(redo(target())).toBe(true);
  expect(state.doc.toString()).toBe("remote title\nmy draft\n");
});

test("duplicate panes converge while keeping independent mapped selections", () => {
  const source = "title\nmy draft\n";
  const target = "remote title\nmy draft\n";
  const panes = [6, 10].map((anchor) =>
    EditorState.create({
      doc: source,
      selection: { anchor },
      extensions: [history(), externalEditorChanges(() => null)],
    }),
  );
  const updated = panes.map(
    (state) =>
      state.update({ changes: { from: 0, to: state.doc.length, insert: target }, annotations: ExternalChange.of(true) })
        .state,
  );
  expect(updated.map((state) => state.doc.toString())).toEqual([target, target]);
  expect(updated.map((state) => state.selection.main.anchor)).toEqual([13, 17]);
});
