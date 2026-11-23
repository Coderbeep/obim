import { undo } from "@codemirror/commands";
import { Compartment, EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { insertMarkdown, toggleEditorFindPanel, type EditorExtensionsOptions } from "@obim/editor";
import { afterEach, expect, test, vi } from "vitest";
import { mountEditor } from "./src/main";

// JSDOM supplies no layout, pointer capture or resize observer.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
vi.stubGlobal("PointerEvent", MouseEvent);
const views: EditorView[] = [];
function fixture(doc: string, options: Partial<EditorExtensionsOptions> = {}, extra: Extension = []) {
  const view = mountEditor(document.body.appendChild(document.createElement("div")), doc, options, extra);
  views.push(view);
  return view;
}
async function until(assertion: () => void) {
  await vi.waitFor(assertion, { timeout: 2000, interval: 10 });
}
afterEach(() => {
  for (const view of views.splice(0)) {
    const parent = view.dom.parentElement;
    view.destroy();
    parent?.remove();
  }
});

test("mount, edit, format, undo and external updates use one CodeMirror session", () => {
  expect("api" in window).toBe(false);
  expect("config" in window).toBe(false);
  const view = fixture("hello");
  view.dispatch({ changes: { from: 5, insert: "!" }, userEvent: "input" });
  expect(view.state.doc.toString()).toBe("hello!");
  view.dispatch({
    changes: { from: 0, insert: "external " },
    annotations: Transaction.addToHistory.of(false),
  });
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe("external hello");
  expect(insertMarkdown(view, "heading-2")).toBe(true);
  expect(view.state.doc.toString()).toBe("## external hello");
  expect(undo(view)).toBe(true);
  expect(view.state.doc.toString()).toBe("external hello");
  toggleEditorFindPanel(view);
  expect(view.dom.querySelector('input[aria-label="Find"]')).not.toBeNull();
});

test("read-only commands and host edit guards retain the source", () => {
  let blocked = true;
  const permissions = new Compartment();
  const view = fixture("original", { host: { isEditBlocked: () => blocked } }, permissions.of([]));
  view.dispatch({ changes: { from: 0, insert: "blocked " } });
  expect(view.state.doc.toString()).toBe("original");
  blocked = false;
  view.dispatch({ changes: { from: 0, insert: "allowed " } });
  expect(view.state.doc.toString()).toBe("allowed original");
  view.dispatch({ effects: permissions.reconfigure(EditorState.readOnly.of(true)) });
  expect(insertMarkdown(view, "heading-1")).toBe(false);
  expect(view.state.doc.toString()).toBe("allowed original");
});

test("table cells and KaTeX render and table edits share root undo", async () => {
  const doc = "intro\n\n| Name  | Value |\n| ----- | ----- |\n| Alpha | $x^2$ |\n\n$$\na+b\n$$\n\nend";
  const view = fixture(doc);
  await until(() => {
    expect(view.dom.querySelector(".tbl-table-widget")).not.toBeNull();
    expect(view.dom.querySelector(".katex")).not.toBeNull();
  });
  view.dispatch({ selection: { anchor: doc.indexOf("Alpha") + 5 } });
  let nested!: EditorView;
  await until(() => {
    const dom = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .cm-editor');
    expect(dom).not.toBeNull();
    nested = EditorView.findFromDOM(dom!)!;
    expect(nested).not.toBeNull();
  });
  nested.dispatch({ changes: { from: 5, insert: "X" }, userEvent: "input" });
  await until(() => expect(view.state.doc.toString()).toContain("AlphaX"));
  expect(undo(view)).toBe(true);
  await until(() => expect(view.state.doc.toString()).toBe(doc));
});

test("destroy cancels a pending image insertion and releases composition ownership", async () => {
  let complete!: (paths: string[]) => void;
  const imported = new Promise<string[]>((resolve) => {
    complete = resolve;
  });
  const setComposing = vi.fn();
  const filesCreated = vi.fn();
  const view = fixture("source", {
    host: { setComposing },
    pasteHost: { importImages: () => imported, onFilesCreated: filesCreated },
  });
  view.dom.dispatchEvent(new Event("compositionstart"));
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  const image = new File(["png"], "plot.png", { type: "image/png" });
  Object.defineProperty(paste, "clipboardData", {
    value: {
      types: ["Files"],
      items: [{ kind: "file", getAsFile: () => image }],
      files: [image],
      getData: () => "",
    },
  });
  view.contentDOM.dispatchEvent(paste);
  expect(paste.defaultPrevented).toBe(true);
  view.destroy();
  views.splice(views.indexOf(view), 1);
  complete(["plot.png"]);
  await imported;
  await Promise.resolve();
  expect(view.state.doc.toString()).toBe("source");
  expect(filesCreated).not.toHaveBeenCalled();
  expect(setComposing.mock.calls).toEqual([
    ["consumer", true],
    ["consumer", false],
  ]);
});
