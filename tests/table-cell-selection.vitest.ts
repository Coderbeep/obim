import assert from "node:assert/strict";
import { afterEach, test, vi } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { history, undo, redo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { fireEvent, waitFor } from "@testing-library/dom";
import { createEditorExtensions } from "../src/renderer/src/features/editor/setup";
import { renderTableCellMarkdown } from "../src/renderer/src/features/editor/extensions/tableCellMarkdown";
import {
  annotateTableCellMarkdown,
  resolveTableCellSelection,
} from "../src/renderer/src/features/editor/extensions/tableCellSelection";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";

installCodeMirrorDomPolyfills();
const views: EditorView[] = [];
afterEach(() => {
  document.getSelection()?.removeAllRanges();
  for (const view of views.splice(0)) {
    view.destroy();
    view.dom.remove();
  }
  document.querySelectorAll(".selection-preview").forEach((element) => element.remove());
});

function preview(source: string, html = renderTableCellMarkdown(source)) {
  const element = document.body.appendChild(document.createElement("div"));
  element.className = "selection-preview";
  element.innerHTML = html;
  return element;
}
function text(element: Element) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  assert.ok(walker.nextNode());
  return walker.currentNode;
}
function nativeRange(anchor: Node, from: number, focus = anchor, to = from) {
  const selection = document.getSelection()!;
  selection.setBaseAndExtent(anchor, from, focus, to);
  return selection;
}

test("plain cell previews need no mapping DOM and retain forward/backward text ranges", () => {
  const source = "plain repeated plain";
  const html = renderTableCellMarkdown(source);
  assert.equal(html.includes("data-tbl-source"), false);
  const root = preview(source, html);
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(text(root), 6, text(root), 14)), {
    anchor: 6,
    head: 14,
  });
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(text(root), 14, text(root), 6)), {
    anchor: 14,
    head: 6,
  });
});

test("formatted preview text maps exact ranges and the trailing insertion position", () => {
  const source = "**Bold** tail";
  const root = preview(source);
  const bold = text(root.querySelector("strong")!);
  const tail = text(root.lastElementChild!);
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(tail, 5)), { anchor: 13, head: 13 });
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(bold, 2, tail, 3)), { anchor: 4, head: 11 });
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(tail, 3, bold, 2)), { anchor: 11, head: 4 });
});

for (const source of ["` a  b ` tail", "[same](same.md) same", "a \\* b &amp; c", "**Bold**<br>tail \\| x"]) {
  test(`trailing caret maps after code/link/escape/newline source: ${source}`, () => {
    const root = preview(source);
    const last = root.lastElementChild ? text(root.lastElementChild) : text(root);
    assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(last, last.textContent!.length)), {
      anchor: source.length,
      head: source.length,
    });
  });
}

test("entities and escapes map interior text boundaries without counting removed characters", () => {
  const source = "a \\* b &amp; c";
  const root = preview(source);
  const node = text(root);
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(node, 3)), { anchor: 4, head: 4 });
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(node, 7)), { anchor: 12, head: 12 });
});

for (const syntax of ["$y^2$", "![Plot](plot.png)"]) {
  test(`atomic rendered content maps before/after syntax: ${syntax}`, () => {
    const source = `x ${syntax} same`;
    const to = 2 + syntax.length;
    const root = preview(
      source,
      annotateTableCellMarkdown(
        source,
        `x <span data-tbl-source-from="2" data-tbl-source-to="${to}" data-tbl-source-atomic="true"><span>atomic</span></span> same`,
      ),
    );
    const atomic = root.querySelector("[data-tbl-source-atomic]")!;
    assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(text(atomic), 0)), { anchor: 2, head: 2 });
    assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(text(atomic), 6)), { anchor: to, head: to });
    const tail = text(root.lastElementChild!);
    assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(tail, 5)), {
      anchor: source.length,
      head: source.length,
    });
  });
}

test("unsupported renderer output falls back to an exact source preview instead of binding a later repeated label", () => {
  const source = "same *same* tail";
  const html = "<span>unsupported</span><span>same</span>";
  const annotated = annotateTableCellMarkdown(source, html);
  assert.ok(annotated.includes("data-tbl-source-fallback"));
  const root = preview(source, annotated);
  assert.equal(root.textContent, source);
  assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(text(root.lastElementChild!), 2)), {
    anchor: 2,
    head: 2,
  });
});

async function setup(cell = "Alpha", other = "Beta") {
  const width = Math.max(8, cell.length);
  const otherWidth = Math.max(8, other.length);
  const row = (a: string, b: string) => `| ${a.padEnd(width)} | ${b.padEnd(otherWidth)} |`;
  const doc = [
    "before",
    "",
    row("Header A", "Header B"),
    row("-".repeat(width), "-".repeat(otherWidth)),
    row(cell, other),
    row("Gamma", "Delta"),
    "",
    "after",
  ].join("\n");
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement("div")),
    state: EditorState.create({
      doc,
      extensions: [
        createEditorExtensions({
          isMarkdown: true,
          noteHeader: [],
          notify() {},
          openExternal() {},
          openResource() {},
          overlay: { open() {}, close() {}, hotkey() {} },
          owner: "table-selection-test",
        }),
        history({ newGroupDelay: 60_000 }),
      ],
    }),
  });
  views.push(view);
  view.focus();
  view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf(cell) } });
  const nested = await waitFor(() => {
    const dom = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .cm-editor');
    assert.ok(dom);
    const nested = EditorView.findFromDOM(dom);
    assert.ok(nested);
    return nested;
  });
  return { view, nested };
}
function activeLocation(view: EditorView) {
  const cell = view.dom.querySelector(".tbl-cell-editor")?.closest<HTMLElement>(".tbl-cell");
  return cell ? [cell.dataset.row, cell.dataset.col] : null;
}
for (const [key, anchor, head, collapsed] of [
  ["ArrowLeft", 5, 0, 0],
  ["ArrowRight", 0, 5, 5],
] as const) {
  test(`${key} collapses selected text in the existing cell`, async () => {
    const { view, nested } = await setup();
    nested.dispatch({ selection: { anchor, head } });
    fireEvent.keyDown(nested.contentDOM, { key });
    await waitFor(() => assert.deepEqual(activeLocation(view), ["1", "0"]));
    assert.deepEqual(nested.state.selection.main.toJSON(), { anchor: collapsed, head: collapsed });
  });
}
for (const [key, next] of [
  ["ArrowDown", 15],
  ["ArrowUp", 5],
] as const) {
  test(`${key} exhausts wrapped visual lines before changing cells`, async () => {
    const { view, nested } = await setup();
    const value = "first wrapped segment second wrapped segment";
    nested.dispatch({
      changes: { from: 0, to: nested.state.doc.length, insert: value },
      selection: { anchor: key === "ArrowDown" ? 5 : 15 },
    });
    vi.spyOn(nested, "coordsAtPos").mockImplementation((pos) => new DOMRect(0, pos >= 10 ? 20 : 0, 1, 20));
    vi.spyOn(nested, "moveVertically").mockReturnValue(EditorSelection.cursor(next));
    fireEvent.keyDown(nested.contentDOM, { key });
    assert.deepEqual(activeLocation(view), ["1", "0"]);
    assert.equal(nested.state.selection.main.head, next);
  });
}

test("Down on the final wrapped visual line moves to the next cell", async () => {
  const { view, nested } = await setup();
  nested.dispatch({
    changes: { from: 0, to: nested.state.doc.length, insert: "first wrapped second wrapped" },
    selection: { anchor: 20 },
  });
  vi.spyOn(nested, "coordsAtPos").mockImplementation((pos) => new DOMRect(0, pos >= 10 ? 20 : 0, 1, 20));
  fireEvent.keyDown(nested.contentDOM, { key: "ArrowDown" });
  await waitFor(() => assert.deepEqual(activeLocation(view), ["2", "0"]));
});

for (const composing of ["event", "session", "commit"] as const) {
  test(`table navigation ignores the ${composing} composition phase`, async () => {
    const { view, nested } = await setup();
    if (composing === "session") fireEvent.compositionStart(nested.contentDOM);
    if (composing === "commit") fireEvent.compositionEnd(nested.contentDOM);
    fireEvent.keyDown(nested.contentDOM, {
      key: "Enter",
      ...(composing === "event" ? { isComposing: true, keyCode: 229 } : {}),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(activeLocation(view), ["1", "0"]);
    assert.equal(view.state.doc.toString().includes("<br>"), false);
  });
}

for (const source of [
  "plain",
  "**Bold** tail",
  "`code` tail",
  "[Note](note.md) tail",
  "**Bold**<br>tail \\| x",
  "$x^2$ tail",
  "![Plot](assets/a.png) tail",
]) {
  test(`native rendered caret inserts at the exact serialized source end: ${source}`, async () => {
    const { view } = await setup(source);
    view.dispatch({ selection: { anchor: 0 } });
    const root = await waitFor(() => {
      const element = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .tbl-cell-view');
      assert.ok(element);
      assert.equal(view.dom.querySelector(".tbl-cell-editor"), null);
      return element;
    });
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let last: Node | null = null;
    while (walker.nextNode()) last = walker.currentNode;
    assert.ok(last);
    nativeRange(last, last.textContent!.length);
    document.dispatchEvent(new Event("selectionchange"));
    const nested = await waitFor(() => {
      const dom = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .cm-editor');
      assert.ok(dom);
      const editor = EditorView.findFromDOM(dom);
      assert.ok(editor);
      return editor;
    });
    assert.equal(nested.state.selection.main.head, nested.state.doc.length);
    nested.dispatch(nested.state.replaceSelection("X"));
    await waitFor(() => assert.ok(view.state.doc.toString().includes(source + "X")));
  });
}

for (const backward of [false, true]) {
  test(`native ${backward ? "backward" : "forward"} range survives activation across formatted tokens`, async () => {
    const source = "**Bold** tail";
    const { view } = await setup(source);
    view.dispatch({ selection: { anchor: 0 } });
    const root = await waitFor(() => {
      assert.equal(view.dom.querySelector(".tbl-cell-editor"), null);
      const element = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .tbl-cell-view');
      assert.ok(element);
      return element;
    });
    const bold = text(root.querySelector("strong")!);
    const tail = text(root.querySelector<HTMLElement>(":scope > [data-tbl-source-offsets]")!);
    nativeRange(backward ? tail : bold, backward ? 3 : 2, backward ? bold : tail, backward ? 2 : 3);
    document.dispatchEvent(new Event("selectionchange"));
    const nested = await waitFor(() => {
      const dom = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .cm-editor');
      assert.ok(dom);
      const editor = EditorView.findFromDOM(dom);
      assert.ok(editor);
      return editor;
    });
    assert.deepEqual(
      nested.state.selection.main.toJSON(),
      backward ? { anchor: 11, head: 4 } : { anchor: 4, head: 11 },
    );
    nested.dispatch(nested.state.replaceSelection("X"));
    await waitFor(() => assert.ok(view.state.doc.toString().includes("**BoXil")));
  });
}

for (const source of [
  '[label](file.md "some title") tail',
  '[label](<file.md> "some title") tail',
  "[label][ref] tail",
  "[label][] tail",
  "[label] tail",
  "[**label**] tail",
]) {
  test(`link titles and unresolved literal labels keep their rendered selection map: ${source}`, () => {
    const root = preview(source);
    assert.equal(root.querySelector("[data-tbl-source-fallback]"), null);
    if (source.includes("file.md")) assert.equal(root.querySelector("a")?.getAttribute("href"), "file.md");
    const tail = text(root.lastElementChild!);
    assert.deepEqual(resolveTableCellSelection(source, root, nativeRange(tail, tail.textContent!.length)), {
      anchor: source.length,
      head: source.length,
    });
  });
}

async function inactivePreview(view: EditorView) {
  view.dispatch({ selection: { anchor: 0 } });
  return waitFor(() => {
    assert.equal(activeLocation(view), null);
    const root = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .tbl-cell-view');
    assert.ok(root);
    return root;
  });
}

for (const backward of [false, true]) {
  test(`a native ${backward ? "backward" : "forward"} preview drag waits for release before activating its final range`, async () => {
    const { view } = await setup("**Bold** tail");
    const root = await inactivePreview(view);
    const bold = text(root.querySelector("strong")!);
    const tail = text(root.querySelector<HTMLElement>(":scope > [data-tbl-source-offsets]")!);
    fireEvent.pointerDown(root, { button: 0, buttons: 1 });
    nativeRange(bold, 0);
    document.dispatchEvent(new Event("selectionchange"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(root.isConnected, true);
    assert.equal(activeLocation(view), null, "the initial native caret must not replace the preview mid-drag");
    nativeRange(backward ? tail : bold, backward ? 3 : 2, backward ? bold : tail, backward ? 2 : 3);
    document.dispatchEvent(new Event("selectionchange"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(activeLocation(view), null);
    fireEvent.pointerUp(root, { button: 0, buttons: 0 });
    const nested = await waitFor(() => {
      const dom = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="0"] .cm-editor');
      assert.ok(dom);
      const editor = EditorView.findFromDOM(dom);
      assert.ok(editor);
      return editor;
    });
    assert.deepEqual(
      nested.state.selection.main.toJSON(),
      backward ? { anchor: 11, head: 4 } : { anchor: 4, head: 11 },
    );
  });
}

test("a native drag from a link into another cell keeps its cross-cell range", async () => {
  const { view } = await setup("[Example](example.md)");
  const root = await inactivePreview(view);
  const link = root.querySelector<HTMLAnchorElement>("a")!;
  const label = text(link);
  const other = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="1"] .tbl-cell-view')!;
  const otherText = text(other);
  fireEvent.pointerDown(link, { button: 0, buttons: 1 });
  nativeRange(label, 0);
  document.dispatchEvent(new Event("selectionchange"));
  fireEvent.pointerLeave(link, { buttons: 1, relatedTarget: other });
  document.dispatchEvent(new Event("selectionchange"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(activeLocation(view), null);
  nativeRange(label, 2, otherText, 2);
  document.dispatchEvent(new Event("selectionchange"));
  fireEvent.pointerUp(other, { button: 0, buttons: 0 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(activeLocation(view), null);
  const selection = document.getSelection()!;
  assert.equal(selection.anchorNode, label);
  assert.equal(selection.anchorOffset, 2);
  assert.equal(selection.focusNode, otherText);
  assert.equal(selection.focusOffset, 2);
});

test("a prior capture listener can prevent pointer release without latching table navigation", async () => {
  const cancelLinkRelease = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  document.addEventListener("pointerup", cancelLinkRelease, true);
  try {
    const { view } = await setup("[Example](example.md)");
    const root = await inactivePreview(view);
    const link = root.querySelector<HTMLAnchorElement>("a")!;
    const node = text(link);
    fireEvent.pointerDown(link, { button: 0, buttons: 1 });
    nativeRange(node, 3);
    document.dispatchEvent(new Event("selectionchange"));
    fireEvent.pointerUp(link, { button: 0, buttons: 0 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(activeLocation(view), null);
    document.removeEventListener("pointerup", cancelLinkRelease, true);
    assert.ok(node.isConnected);
    nativeRange(node, 4);
    document.dispatchEvent(new Event("selectionchange"));
    await waitFor(() => assert.deepEqual(activeLocation(view), ["1", "0"]));
  } finally {
    document.removeEventListener("pointerup", cancelLinkRelease, true);
  }
});

test("destroying a table cancels queued pointer-release selection work", async () => {
  const { view } = await setup();
  const root = await inactivePreview(view);
  const error = vi.fn();
  window.addEventListener("error", error);
  try {
    fireEvent.pointerDown(root, { button: 0, buttons: 1 });
    nativeRange(text(root), 2);
    document.dispatchEvent(new Event("selectionchange"));
    fireEvent.pointerUp(root, { button: 0, buttons: 0 });
    view.destroy();
    view.dom.remove();
    views.splice(views.indexOf(view), 1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(error.mock.calls.length, 0);
    assert.equal(view.dom.querySelector(".tbl-cell-editor"), null);
  } finally {
    window.removeEventListener("error", error);
  }
});

test("a canceled pointer gesture keeps its preview until a fresh native selection", async () => {
  const { view } = await setup();
  const root = await inactivePreview(view);
  const node = text(root);
  fireEvent.pointerDown(root, { button: 0, buttons: 1 });
  nativeRange(node, 2);
  document.dispatchEvent(new Event("selectionchange"));
  // Native pointer events arrive in separate turns, after gesture listeners attach.
  await new Promise((resolve) => setTimeout(resolve, 0));
  fireEvent.pointerCancel(root, { button: 0, buttons: 0 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(activeLocation(view), null);
  nativeRange(node, 4);
  document.dispatchEvent(new Event("selectionchange"));
  await waitFor(() => assert.deepEqual(activeLocation(view), ["1", "0"]));
  const handle = view.dom.querySelector<HTMLElement>(
    '.tbl-cell[data-row="1"][data-col="0"] .tbl-handle[data-type="header"][data-location="row"]',
  );
  assert.ok(handle);
  handle.focus();
  fireEvent.keyDown(handle, { key: "Enter" });
  await waitFor(() => assert.ok(view.dom.querySelector(".tbl-menu")));
  fireEvent.keyDown(view.dom.querySelector(".tbl-menu")!, { key: "Escape" });
  await waitFor(() => assert.equal(view.dom.querySelector(".tbl-menu"), null));
});

test("an older queued pointer release cannot activate a newer drag", async () => {
  const { view } = await setup("[Example](example.md)");
  const root = await inactivePreview(view);
  const link = root.querySelector<HTMLAnchorElement>("a")!;
  const node = text(link);
  fireEvent.pointerDown(link, { button: 0, buttons: 1 });
  nativeRange(node, 1);
  fireEvent.pointerUp(link, { button: 0, buttons: 0 });
  fireEvent.pointerDown(link, { button: 0, buttons: 1 });
  nativeRange(node, 2, node, 5);
  document.dispatchEvent(new Event("selectionchange"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(activeLocation(view), null);
  fireEvent.pointerUp(link, { button: 0, buttons: 0 });
  await waitFor(() => assert.deepEqual(activeLocation(view), ["1", "0"]));
});

for (const [col, initial] of [
  [0, "Alpha"],
  [0, "Original cell value makes this first column much wider"],
  [1, "Beta"],
  [1, "Original cell value makes this second column much wider"],
] as const) {
  test(`undo and redo restore column ${col} and its range after width changes: ${initial}`, async () => {
    const { view } = await setup(col === 0 ? initial : "Alpha", col === 1 ? initial : "Beta");
    view.dispatch({
      selection: {
        anchor: view.state.doc.toString().indexOf(initial),
        head: view.state.doc.toString().indexOf(initial) + initial.length,
      },
    });
    const editor = () => {
      const dom = view.dom.querySelector<HTMLElement>(`.tbl-cell[data-row="1"][data-col="${col}"] .cm-editor`);
      assert.ok(dom);
      const editor = EditorView.findFromDOM(dom);
      assert.ok(editor);
      return editor;
    };
    const nested = await waitFor(editor);
    nested.dispatch({ selection: { anchor: 0, head: initial.length } });
    await waitFor(() => assert.equal(view.state.selection.main.to - view.state.selection.main.from, initial.length));
    const before = view.state.doc.toString();
    const replacement = initial.startsWith("Original") ? "tiny" : "![clipboard](assets/a-very-long-image-name.png)";
    nested.dispatch({
      changes: { from: 0, to: initial.length, insert: replacement },
      selection: { anchor: replacement.length },
    });
    await waitFor(() => assert.ok(view.state.doc.toString().includes(replacement)));
    const changed = view.state.doc.toString();
    assert.equal(undo(view), true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await waitFor(() => {
      assert.equal(view.state.doc.toString(), before);
      assert.deepEqual(activeLocation(view), ["1", String(col)]);
      assert.equal(editor().state.doc.toString(), initial);
      assert.deepEqual(editor().state.selection.main.toJSON(), { anchor: 0, head: initial.length });
    });
    assert.equal(redo(view), true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await waitFor(() => {
      assert.equal(view.state.doc.toString(), changed);
      assert.deepEqual(activeLocation(view), ["1", String(col)]);
      assert.equal(editor().state.doc.toString(), replacement);
      assert.deepEqual(editor().state.selection.main.toJSON(), {
        anchor: 0,
        head: replacement.length,
      });
    });
    assert.equal(undo(view), true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await waitFor(() => assert.equal(editor().state.doc.toString(), initial));
    const restored = editor();
    restored.dispatch(restored.state.replaceSelection("changed"));
    await waitFor(() => assert.ok(view.state.doc.toString().includes("changed")));
    assert.ok(view.state.doc.toString().includes(col === 0 ? "Beta" : "Alpha"));
    assert.equal(view.state.doc.toString().includes(initial), false);
  });
}

test("typing across column width changes keeps one undo group and restores its cell", async () => {
  const { view, nested } = await setup();
  nested.dispatch({ selection: { anchor: 5 } });
  await waitFor(() => assert.equal(view.state.selection.main.from, view.state.doc.toString().indexOf("Alpha") + 5));
  const before = view.state.doc.toString();
  nested.dispatch({ changes: { from: 5, insert: " first" }, selection: { anchor: 11 } });
  await waitFor(() => assert.ok(view.state.doc.toString().includes("Alpha first")));
  nested.dispatch({ changes: { from: 11, insert: " second" }, selection: { anchor: 18 } });
  await waitFor(() => assert.ok(view.state.doc.toString().includes("Alpha first second")));
  assert.equal(undo(view), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await waitFor(() => {
    assert.equal(view.state.doc.toString(), before);
    assert.deepEqual(activeLocation(view), ["1", "0"]);
    assert.equal(nested.state.doc.toString(), "Alpha");
    assert.deepEqual(nested.state.selection.main.toJSON(), { anchor: 5, head: 5 });
  });
  assert.equal(redo(view), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await waitFor(() => {
    assert.ok(view.state.doc.toString().includes("Alpha first second"));
    assert.deepEqual(activeLocation(view), ["1", "0"]);
    assert.equal(nested.state.doc.toString(), "Alpha first second");
    assert.deepEqual(nested.state.selection.main.toJSON(), { anchor: 18, head: 18 });
  });
});
