import { EditorView } from "@obim/editor/codemirror-view";
import { focusEditorLine } from "@obim/editor/editorNavigation";

export function getActiveEditorView() {
  const element = document.querySelector<HTMLElement>(".pane-card-active .cm-editor");
  return element ? EditorView.findFromDOM(element) : null;
}

export function focusActiveEditorLine(lineNumber: number) {
  const view = getActiveEditorView();
  if (view) focusEditorLine(view, lineNumber);
}
