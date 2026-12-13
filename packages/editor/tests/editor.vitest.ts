import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { searchPanelOpen } from "@codemirror/search";
import { afterEach, expect, test, vi } from "vitest";
import { createEditorExtensions, type EditorExtensionsOptions } from "../src/setup";
import { frontmatterSourceEditingState } from "../src/extensions/FrontmatterExtension";
import { installEditorDomPolyfills } from "./dom";

installEditorDomPolyfills();
const views = new Set<EditorView>();
const options = (overrides: Partial<EditorExtensionsOptions> = {}): EditorExtensionsOptions => ({
  isMarkdown: true,
  owner: "standalone",
  overlay: { open() {}, close() {}, hotkey() {} },
  openResource() {},
  openExternal() {},
  ...overrides,
});
const createView = (doc: string, overrides: Partial<EditorExtensionsOptions> = {}) => {
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement("div")),
    state: EditorState.create({ doc, extensions: createEditorExtensions(options(overrides)) }),
  });
  views.add(view);
  return view;
};
const keydown = (element: HTMLElement, key: string) =>
  element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  for (const view of views) view.destroy();
  views.clear();
  document.body.replaceChildren();
});

test("standalone Markdown leaves YAML editable without a host metadata header", () => {
  expect("api" in window).toBe(false);
  expect("config" in window).toBe(false);
  const doc = "---\ntags: [example]\n---\n\nbody";
  let state = EditorState.create({ doc, extensions: createEditorExtensions(options()) });
  expect(state.field(frontmatterSourceEditingState)).toBe(true);
  state = state.update({ changes: { from: 4, to: 8, insert: "title" }, userEvent: "input" }).state;
  expect(state.doc.toString()).toContain("title: [example]");
  state = state.update({ changes: { from: 0, to: state.doc.length, insert: "" }, userEvent: "input" }).state;
  state = state.update({ changes: { from: 0, insert: doc }, userEvent: "input" }).state;
  expect(state.field(frontmatterSourceEditingState)).toBe(true);

  const withHeader = EditorState.create({ doc, extensions: createEditorExtensions(options({ noteHeader: [] })) });
  expect(withHeader.field(frontmatterSourceEditingState)).toBe(false);
  expect(
    withHeader.update({ changes: { from: 4, to: 8, insert: "title" }, userEvent: "input" }).newDoc.toString(),
  ).toBe(doc);
});

test("edit guards remain local to each editor and read current host state", () => {
  let blocked = true;
  const guarded = EditorState.create({
    doc: "keep",
    extensions: createEditorExtensions(options({ host: { isEditBlocked: () => blocked } })),
  });
  const independent = EditorState.create({ doc: "keep", extensions: createEditorExtensions(options()) });
  const edit = { changes: { from: 0, to: 4, insert: "changed" } };
  expect(guarded.update(edit).newDoc.toString()).toBe("keep");
  expect(independent.update(edit).newDoc.toString()).toBe("changed");
  blocked = false;
  expect(guarded.update(edit).newDoc.toString()).toBe("changed");
});

test("host composition tracking releases an active composition when destroyed", () => {
  const setComposing = vi.fn();
  const view = createView("text", { isMarkdown: false, host: { setComposing } });
  for (const type of ["compositionstart", "compositionend", "compositionstart"]) {
    view.contentDOM.dispatchEvent(new Event(type, { bubbles: true }));
  }
  view.destroy();
  views.delete(view);
  expect(setComposing.mock.calls).toEqual([
    ["standalone", true],
    ["standalone", false],
    ["standalone", true],
    ["standalone", false],
  ]);
});

test("host shortcuts reach formatting and both sides of the Find toggle", () => {
  const view = createView("hello", {
    host: { isShortcut: (id, event) => event.key === (id === "bold" ? "F2" : id === "find-note" ? "F3" : "") },
  });
  view.focus();
  view.dispatch({ selection: { anchor: 0, head: 5 } });
  keydown(view.contentDOM, "F2");
  expect(view.state.doc.toString()).toBe("**hello**");
  keydown(view.contentDOM, "F3");
  expect(searchPanelOpen(view.state)).toBe(true);
  const input = view.dom.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(input).not.toBeNull();
  expect(document.activeElement).toBe(input);
  keydown(input, "F3");
  expect(searchPanelOpen(view.state)).toBe(false);
  expect(document.activeElement).toBe(view.contentDOM);
});

test("nested table editors use the host formatting shortcut", async () => {
  const doc = "before\n\n| Header A | Header B |\n| -------- | -------- |\n| Alpha    | Beta     |\n\nafter";
  const view = createView(doc, { host: { isShortcut: (id, event) => id === "bold" && event.key === "F2" } });
  view.focus();
  view.dispatch({ selection: { anchor: doc.indexOf("Alpha") } });
  const nested = await vi.waitFor(() => {
    const dom = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .cm-editor');
    expect(dom).not.toBeNull();
    const nested = EditorView.findFromDOM(dom!);
    expect(nested).not.toBeNull();
    return nested!;
  });
  nested.dispatch({ selection: { anchor: 0, head: 5 } });
  keydown(nested.contentDOM, "F2");
  await vi.waitFor(() => expect(view.state.doc.toString()).toContain("**Alpha**"));
});

test("PDF links decorate only the label and preserve Obsidian targets in prose and tables", async () => {
  const { renderTableCellMarkdown } = await import("../src/extensions/tableCellMarkdown");
  const wiki = "[[Papers/Canopy study.pdf#page=2&annotation=13R|Canopy study, p. 2]]";
  const passage = "[Result](../Papers/Canopy%20study.pdf#page=2&selection=15,0,15,63)";
  const doc = "Title\n\n" + wiki + " " + passage + " [Page](x.pdf#page=1) [Other](x.md) `" + wiki + "`";
  const openWikiResource = vi.fn();
  const openResource = vi.fn();
  const onHoverPdfReference = vi.fn();
  const view = createView(doc, { openWikiResource, openResource, onHoverPdfReference });
  const links = view.dom.querySelectorAll<HTMLAnchorElement>("a.cm-pdf-reference");
  expect(Array.from(links, (link) => link.textContent)).toEqual(["Canopy study, p. 2", "Result", "Page"]);
  expect(links[0].title).toBe("Papers/Canopy study.pdf · Page 2 · Highlight");
  expect(links[1].title).toBe("../Papers/Canopy study.pdf · Page 2 · Highlight");
  expect(links[2].title).toBe("x.pdf · Page 1");
  links[0].focus();
  expect(onHoverPdfReference).toHaveBeenLastCalledWith("Papers/Canopy%20study.pdf#page=2&annotation=13R");
  links[0].click();
  links[1].click();
  expect(openWikiResource).toHaveBeenCalledWith("Papers/Canopy%20study.pdf#page=2&annotation=13R");
  expect(openResource).toHaveBeenCalledWith("../Papers/Canopy%20study.pdf#page=2&selection=15,0,15,63");
  view.dispatch({ selection: { anchor: doc.indexOf("13R") } });
  expect(view.dom.querySelectorAll("a.cm-pdf-reference")).toHaveLength(2);
  expect(view.state.doc.toString()).toBe(doc);
  const cell = document.createElement("div");
  cell.innerHTML = renderTableCellMarkdown(wiki + " " + passage);
  expect(Array.from(cell.querySelectorAll("a.cm-pdf-reference"), (link) => link.textContent)).toEqual([
    "Canopy study, p. 2",
    "Result",
  ]);
});
