import { EditorView } from "@codemirror/view";

export function normalizeTabsOnPaste(tabSize = 4) {
  return EditorView.domEventHandlers({
    paste(event, view) {
      const clipboardData = event.clipboardData;
      if (!clipboardData || view.state.readOnly) return;

      const text = clipboardData.getData("text/plain");
      if (!text.includes("\t")) return;

      event.preventDefault();
      view.dispatch(view.state.replaceSelection(text.replace(/\t/g, " ".repeat(tabSize))), {
        userEvent: "input.paste",
      });
      return true;
    },
  });
}

