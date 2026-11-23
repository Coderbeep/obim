import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, type EditorState, type TransactionSpec } from "./codemirror-state.js";
import { EditorView } from "./codemirror-view.js";

export type MarkdownInsertId =
  | `heading-${1 | 2 | 3 | 4 | 5 | 6}`
  | "table"
  | "image"
  | "link"
  | "bullet-list"
  | "numbered-list"
  | "task-list"
  | "quote"
  | "code-block"
  | "divider";

/** One source transaction per action keeps normal editor history and autosave intact. */
export function markdownInsertTransaction(state: EditorState, id: MarkdownInsertId): TransactionSpec {
  const range = state.selection.main;
  const selected = state.sliceDoc(range.from, range.to);
  const lineAction = id.startsWith("heading-") || ["bullet-list", "numbered-list", "task-list", "quote"].includes(id);
  if (lineAction) {
    const first = state.doc.lineAt(range.from);
    // A selection ending at the next line's start does not include that line.
    const last = state.doc.lineAt(range.empty ? range.to : Math.max(range.from, range.to - 1));
    const heading = id.startsWith("heading-") ? Number(id.slice(-1)) : null;
    const lines = state.sliceDoc(first.from, last.to).split("\n");
    let firstPrefix = "";
    let removedPrefix = 0;
    const insert = lines
      .map((line, index) => {
        const prefix = heading
          ? `${"#".repeat(heading)} `
          : id === "numbered-list"
            ? `${index + 1}. `
            : id === "task-list"
              ? "- [ ] "
              : id === "quote"
                ? "> "
                : "- ";
        const old = heading ? (/^(?:#{1,6})[ \t]+/.exec(line)?.[0] ?? "") : "";
        if (index === 0) {
          firstPrefix = prefix;
          removedPrefix = old.length;
        }
        return prefix + line.slice(old.length);
      })
      .join("\n");
    return {
      changes: { from: first.from, to: last.to, insert },
      selection: range.empty
        ? { anchor: first.from + firstPrefix.length + Math.max(0, range.head - first.from - removedPrefix) }
        : EditorSelection.range(first.from, first.from + insert.length),
    };
  }

  let from = range.from;
  let to = range.to;
  let text: string;
  let placeholder: string;
  let selectionOffset: number;
  if (id === "image" || id === "link") {
    const label = selected || (id === "image" ? "Image description" : "Link text");
    // Keep selected text literal within a Markdown label.
    const escaped = label.replace(/([\\[\]])/g, "\\$1").replace(/\n/g, " ");
    placeholder = id === "image" ? "image-url" : "https://example.com";
    text = `${id === "image" ? "!" : ""}[${escaped}](${placeholder})`;
    selectionOffset = text.length - placeholder.length - 1;
  } else if (id === "table") {
    placeholder = selected ? selected.replace(/\n/g, " ").replace(/\|/g, "\\|") : "Heading 1";
    text = `| ${placeholder} | Heading 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |\n| Cell 3 | Cell 4 |`;
    selectionOffset = 2;
  } else if (id === "code-block") {
    const fence = "`".repeat(
      Array.from(selected.matchAll(/`+/g)).reduce((length, match) => Math.max(length, match[0].length + 1), 3),
    );
    placeholder = selected || "Code";
    text = `${fence}\n${placeholder}\n${fence}`;
    selectionOffset = fence.length + 1;
  } else {
    // A divider never consumes selected text or splits the current line.
    from = to = state.doc.lineAt(range.to).to;
    placeholder = "";
    text = "---";
    selectionOffset = text.length;
  }

  const block = id === "table" || id === "code-block" || id === "divider";
  const before = state.sliceDoc(Math.max(0, from - 2), from);
  const after = state.sliceDoc(to, Math.min(state.doc.length, to + 2));
  const leading = block && before ? (before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n") : "";
  const trailing = block ? (after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n") : "";
  const insert = leading + text + trailing;
  const start = from + leading.length + (placeholder ? selectionOffset : selectionOffset + trailing.length);
  return {
    changes: { from, to, insert },
    selection: EditorSelection.range(start, start + placeholder.length),
  };
}

export function insertMarkdown(view: EditorView, id: MarkdownInsertId): boolean {
  if (view.state.readOnly || !view.state.facet(EditorView.editable)) return false;
  view.dispatch({
    ...markdownInsertTransaction(view.state, id),
    scrollIntoView: true,
    userEvent: "input",
    annotations: isolateHistory.of("full"),
  });
  view.focus();
  return true;
}
