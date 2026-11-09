import { foldAll, unfoldAll } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import { Prec } from "@renderer/features/editor/codemirror-state";
import { EditorView, keymap } from "@renderer/features/editor/codemirror-view";

import { formatJsonEdits, minifyJsonEdits, type JsonTextEdit } from "./jsonDocument";

const applyJsonEdits = (view: EditorView, edits: JsonTextEdit[]) => {
  if (!edits.length || view.state.readOnly || !view.state.facet(EditorView.editable)) return false;
  const changes = view.state.changes(edits.map((edit) => ({ from: edit.from, to: edit.to, insert: edit.insert })));
  view.dispatch({
    changes,
    selection: view.state.selection.map(changes, 1),
    userEvent: "input.format",
    annotations: isolateHistory.of("full"),
  });
  view.focus();
  return true;
};

export const formatJsonDocument = (view: EditorView) =>
  applyJsonEdits(view, formatJsonEdits(view.state.doc.toString()));

export const minifyJsonDocument = (view: EditorView) =>
  applyJsonEdits(view, minifyJsonEdits(view.state.doc.toString()));

export const foldAllJson = foldAll;
export const unfoldAllJson = unfoldAll;

export const jsonEditorKeymap = Prec.high(
  keymap.of([
    { key: "Shift-Alt-f", run: formatJsonDocument },
    { key: "Shift-Alt-m", run: minifyJsonDocument },
  ]),
);
