import { history, redo, undo } from "@codemirror/commands";
import { forceParsing } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { closeSearchPanel, openSearchPanel, SearchQuery, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import { afterEach, expect, test, vi } from "vitest";
import { createEditorExtensions, type EditorExtensionsOptions } from "../src/setup";
import { frontmatterSourceEditingState } from "../src/extensions/FrontmatterExtension";
import { MermaidDiagramExtension, mermaidFencePresentation } from "../src/extensions/MermaidDiagramExtension";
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
    state: EditorState.create({ doc, extensions: [history(), createEditorExtensions(options(overrides))] }),
  });
  views.add(view);
  return view;
};
const keydown = (element: HTMLElement, key: string, repeat = false) =>
  element.dispatchEvent(new KeyboardEvent("keydown", { key, repeat, bubbles: true, cancelable: true }));

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  for (const view of views) view.destroy();
  views.clear();
  document.body.replaceChildren();
  vi.restoreAllMocks();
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

test("Mermaid switches between preview and editable source and follows undo", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const doc = 'Before\n\n```mermaid\nflowchart LR\nA[Draft] --> B[Review]\nclick A "https://example.com"\n```\n\nAfter';
  const view = createView(doc);
  const preview = () => view.dom.querySelector(".cm-mermaid-preview");
  const sourceButton = () => preview()?.querySelector<HTMLButtonElement>('button[aria-label="Edit Mermaid source"]');
  await vi.waitFor(() => expect(preview()?.querySelector("svg")?.textContent).toContain("Review"));
  expect(preview()?.querySelector("a, image")).toBeNull();
  expect(view.contentDOM.textContent).not.toContain("flowchart LR");
  expect(view.contentDOM.textContent).not.toContain("```");

  const from = doc.indexOf("flowchart");
  const to = doc.lastIndexOf("```") - 1;
  sourceButton()!.click();
  expect(view.state.selection.main.head).toBe(from);
  expect(view.hasFocus).toBe(true);
  expect(preview()).toBeNull();
  expect(view.contentDOM.textContent).toContain("```mermaid");
  expect(view.contentDOM.textContent).toContain("flowchart LR");
  expect(view.state.doc.toString()).toBe(doc);

  view.dispatch({
    changes: { from, to, insert: "invalid diagram" },
    selection: { anchor: 0 },
    userEvent: "input",
  });
  await vi.waitFor(() => expect(preview()?.classList.contains("cm-mermaid-error")).toBe(true));
  sourceButton()!.click();
  expect(view.contentDOM.textContent).toContain("invalid diagram");

  expect(undo(view)).toBe(true);
  view.dispatch({ selection: { anchor: 0 } });
  await vi.waitFor(() => expect(preview()?.querySelector("svg")?.textContent).toContain("Review"));
  expect(view.state.doc.toString()).toBe(doc);
  expect(redo(view)).toBe(true);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  await vi.waitFor(() => expect(preview()?.classList.contains("cm-mermaid-error")).toBe(true));
});

test("Mermaid typesets node math and falls back to text for malformed TeX", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const bounds = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this.localName === "math" ? new DOMRect(0, 0, 60, 32) : bounds.call(this);
  });
  const doc = [
    "Before",
    "```mermaid",
    "flowchart LR",
    'A["$$\\frac{a}{b}$$"] --> B["$$\\frac{$$"]',
    'B --> C["$$\\href{https://example.com}{external}$$"]',
    "```",
  ].join("\n");
  const view = createView(doc);
  const preview = () => view.contentDOM.querySelector(".cm-mermaid-preview");
  await vi.waitFor(() => expect(preview()?.querySelector("math mfrac")).toBeTruthy());
  expect(preview()?.querySelector("foreignObject.pele-math")?.getAttribute("height")).toBe("32");
  expect(document.querySelector("body > div > math")).toBeNull();
  expect(preview()?.textContent).toContain("$$\\frac{$$");
  expect(preview()?.querySelector("[href], [src]")).toBeNull();
  expect(view.state.doc.toString()).toBe(doc);
});

test("typing above Mermaid keeps the same rendered diagram and moves the edit target", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const view = createView("Before\n\n```mermaid\nflowchart LR\nA[Draft] --> B[Review]\n```");
  const renderedDiagram = () => view.contentDOM.querySelector(".cm-mermaid-preview > svg");
  const diagram = await vi.waitFor(() => {
    const svg = renderedDiagram();
    expect(svg?.textContent).toContain("Review");
    return svg;
  });

  view.dispatch({ selection: { anchor: "Before".length } });
  for (const insert of [" ", "editing", "\nmore text"]) {
    const from = view.state.selection.main.head;
    view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, userEvent: "input" });
    expect(renderedDiagram()).toBe(diagram);
  }

  view.contentDOM.querySelector<HTMLButtonElement>('[aria-label="Edit Mermaid source"]')!.click();
  expect(view.state.selection.main.head).toBe(view.state.doc.toString().indexOf("flowchart"));
  expect(renderedDiagram()).toBeNull();
});

test("typing and repeated Backspace reuse the empty Mermaid state", () => {
  const doc = "Prose.\n\n".repeat(40) + "```text\nregular code\n```";
  const view = createView(doc);
  const empty = view.state.field(MermaidDiagramExtension);
  view.focus();
  view.dispatch({
    changes: { from: 5, insert: "xxx" },
    selection: { anchor: 8 },
    userEvent: "input.type",
  });
  expect(view.state.field(MermaidDiagramExtension)).toBe(empty);

  for (let i = 0; i < 3; i++) {
    keydown(view.contentDOM, "Backspace", i > 0);
    expect(view.state.field(MermaidDiagramExtension)).toBe(empty);
  }
  expect(view.state.doc.toString()).toBe(doc);
});

test("Mermaid discovers a pasted fence when parsing reaches it", () => {
  const doc = "Prose.\n\n".repeat(1000);
  const view = createView(doc);
  view.dispatch({
    changes: { from: doc.length, insert: "```mermaid\nflowchart LR\nA --> B\n```" },
    userEvent: "input.paste",
  });
  expect(mermaidFencePresentation(view.state, doc.length)).toBeUndefined();
  expect(forceParsing(view, view.state.doc.length, 1000)).toBe(true);
  expect(mermaidFencePresentation(view.state, doc.length)).toBe("preview");
  expect(undo(view)).toBe(true);
  expect(mermaidFencePresentation(view.state, doc.length)).toBeUndefined();
});

test("only closed Mermaid fences with content render in Markdown notes", async () => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const doc = [
    "Before",
    "- ~~~~\tMERMAID diagram\n  flowchart LR\n  accTitle: Review workflow\n  A[Draft] --> B[Review]\n  ~~~~",
    "> ```mermaid\n> flowchart LR\n> accTitle: Review workflow\n> A[Draft] --> B[Review]\n> ```",
    "An inline ```mermaid marker in prose.",
    "````text\n```mermaid\nflowchart LR\nX --> Y\n```\n````",
    "```mermaid\n```",
    "```text\nflowchart LR\nA --> B\n```",
    "```mermaid\nflowchart LR\nA --> B",
  ].join("\n\n");
  const view = createView(doc);
  const previews = view.dom.querySelectorAll(".cm-mermaid-preview");
  expect(previews).toHaveLength(2);
  await vi.waitFor(() => {
    for (const preview of previews) expect(preview.querySelector("svg")?.textContent).toContain("Draft");
  });
  const titleIds = Array.from(previews, (preview) => preview.querySelector("svg title")?.id);
  expect(titleIds).toEqual([expect.any(String), expect.any(String)]);
  expect(titleIds[0]).not.toBe(titleIds[1]);
  expect(createView(doc, { isMarkdown: false }).dom.querySelector(".cm-mermaid-preview")).toBeNull();
});

test("Find reveals only the Mermaid fences that match the query", () => {
  const doc = "Before\n\n```mermaid\nflowchart LR\nA --> B\n```\n\n```mermaid\nflowchart LR\nC --> D\n```\n\nAfter";
  const view = createView(doc);
  const previews = () => view.contentDOM.querySelectorAll(".cm-mermaid-preview");
  expect(previews()).toHaveLength(2);
  openSearchPanel(view);
  view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "C --> D" })) });
  expect(previews()).toHaveLength(1);
  expect(view.contentDOM.textContent).toContain("C --> D");
  expect(view.contentDOM.textContent).not.toContain("A --> B");
  closeSearchPanel(view);
  expect(previews()).toHaveLength(2);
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
