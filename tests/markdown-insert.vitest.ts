import {
  MARKDOWN_INSERT_OPTIONS,
  type MarkdownInsertId,
} from "../src/renderer/src/shared/markdownInsertOptions";
import { history, redo, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { insertMarkdown, markdownInsertTransaction } from "../src/renderer/src/features/editor/markdownInsert";

const insert = (doc: string, id: MarkdownInsertId, anchor = 0, head = anchor) => {
  const state = EditorState.create({ doc, selection: EditorSelection.single(anchor, head) });
  return state.update(markdownInsertTransaction(state, id)).state;
};
const selected = (state: EditorState) => state.sliceDoc(state.selection.main.from, state.selection.main.to);
const views: EditorView[] = [];
afterEach(() => views.splice(0).forEach((view) => view.destroy()));

describe("Markdown insertion", () => {
  it.each([1, 2, 3, 4, 5, 6] as const)("formats heading %s and replaces an existing heading marker", (level) => {
    const state = insert("### A title", `heading-${level}`, 7);
    expect(state.doc.toString()).toBe(`${"#".repeat(level)} A title`);
    expect(state.selection.main.head).toBe(level + 4);
  });
  it("formats selected whole lines without touching a line selected only at its start", () => {
    const state = insert("First\nSecond\nThird", "heading-2", 0, 13);
    expect(state.doc.toString()).toBe("## First\n## Second\nThird");
    expect(selected(state)).toBe("## First\n## Second");
  });
  it.each([
    ["bullet-list", "- First\n- Second"],
    ["numbered-list", "1. First\n2. Second"],
    ["task-list", "- [ ] First\n- [ ] Second"],
    ["quote", "> First\n> Second"],
  ] as const)("formats selected lines for %s", (id, expected) => {
    expect(insert("First\nSecond", id, 12, 0).doc.toString()).toBe(expected);
  });
  it.each(["image", "link"] as const)("preserves and escapes a selected %s label and selects its URL", (id) => {
    const state = insert("a [label]", id, 0, 9);
    expect(state.doc.toString()).toBe(
      `${id === "image" ? "!" : ""}[a \\[label\\]](${id === "image" ? "image-url" : "https://example.com"})`,
    );
    expect(selected(state)).toBe(id === "image" ? "image-url" : "https://example.com");
    expect(selected(insert("image-url", id, 0, 9))).toBe(id === "image" ? "image-url" : "https://example.com");
  });
  it("places a table between paragraphs and selects the first header", () => {
    const state = insert("BeforeAfter", "table", 6);
    expect(state.doc.toString()).toBe(
      "Before\n\n| Heading 1 | Heading 2 |\n| --- | --- |\n| Cell 1 | Cell 2 |\n| Cell 3 | Cell 4 |\n\nAfter",
    );
    expect(selected(state)).toBe("Heading 1");
  });
  it("keeps selected text in a table header with escaped pipes", () => {
    const state = insert("a|b\nc", "table", 0, 5);
    expect(state.doc.toString()).toContain("| a\\|b c | Heading 2 |");
    expect(selected(state)).toBe("a\\|b c");
    const repeated = insert("Heading 2", "table", 0, 9);
    expect(repeated.selection.main.from).toBe(2);
  });
  it("wraps code with a fence longer than any selected backtick run", () => {
    const state = insert("```js\na()\n```", "code-block", 0, 13);
    expect(state.doc.toString()).toBe("````\n```js\na()\n```\n````\n\n");
    expect(selected(state)).toBe("```js\na()\n```");
  });
  it("inserts a divider after the line while preserving selected text", () => {
    const state = insert("Before\nAfter", "divider", 1, 4);
    expect(state.doc.toString()).toBe("Before\n\n---\n\nAfter");
    expect(state.selection.main.head).toBe(12);
  });
  it.each(MARKDOWN_INSERT_OPTIONS.map((option) => option.id))("creates a usable empty-note template for %s", (id) => {
    const state = insert("", id);
    expect(state.doc.length).toBeGreaterThan(0);
    expect(state.selection.main.to).toBeLessThanOrEqual(state.doc.length);
  });
  it("isolates the insertion from typing and supports undo/redo", () => {
    const view = new EditorView({ state: EditorState.create({ doc: "Title", extensions: [history()] }) });
    views.push(view);
    view.dispatch({ changes: { from: 5, insert: "!" }, selection: { anchor: 6 }, userEvent: "input.type" });
    expect(insertMarkdown(view, "heading-2")).toBe(true);
    expect(view.state.doc.toString()).toBe("## Title!");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("Title!");
    expect(redo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("## Title!");
  });
  it.each([EditorState.readOnly.of(true), EditorView.editable.of(false)])(
    "does not mutate a protected editor",
    (extension) => {
      const view = new EditorView({ state: EditorState.create({ doc: "Keep", extensions: [extension] }) });
      views.push(view);
      expect(insertMarkdown(view, "table")).toBe(false);
      expect(view.state.doc.toString()).toBe("Keep");
    },
  );
});
