import { history } from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createEditorExtensions, type EditorExtensionsOptions } from "@obim/editor";
import "@obim/editor/styles.css";

export function mountEditor(
  parent: HTMLElement,
  doc: string,
  options: Partial<EditorExtensionsOptions> = {},
  extra: Extension = [],
) {
  parent.classList.add("editor-comp");
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        history(),
        createEditorExtensions({
          isMarkdown: true,
          owner: "consumer",
          overlay: { open() {}, close() {}, hotkey() {} },
          openResource() {},
          openExternal() {},
          ...options,
        }),
        extra,
      ],
    }),
  });
}

const parent = document.getElementById("editor");
if (parent) mountEditor(parent, "# Independent editor\n\nWrite Markdown here.");
