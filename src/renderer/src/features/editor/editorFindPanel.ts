import { createEditorFindPanel as createPanel } from "@obim/editor/editorFindPanel";
import type { EditorView } from "@codemirror/view";
import { editorHost } from "./editorHost";
export { toggleEditorFindPanel } from "@obim/editor/editorFindPanel";
export const createEditorFindPanel = (view: EditorView) => createPanel(view, editorHost);
