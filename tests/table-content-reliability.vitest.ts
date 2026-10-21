import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, test, vi } from "vitest";
import { createEditorExtensions } from "../src/renderer/src/features/editor/setup";
import type { ImageActions } from "../src/renderer/src/features/editor/extensions/ImageExtension";
import type { LinkStatusPort } from "../src/renderer/src/features/editor/extensions/shared/linkStatus";
import { tableCellSourceLocation } from "../src/renderer/src/features/editor/extensions/tableCellDom";
import {
  encodeTableCellSource,
  encodeTableCellSourceWithOffsets,
  decodeTableCellSource,
  decodeTableCellSourceWithOffsets,
  tableCellCodec,
} from "../src/renderer/src/features/editor/extensions/tableCellCodec";
import * as files from "../src/renderer/src/features/files/workspaceFileService";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";

installCodeMirrorDomPolyfills();
const views: EditorView[] = [];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
type SaveResult = Awaited<ReturnType<typeof files.saveBinaryFile>>;

afterEach(() => {
  document.getSelection()?.removeAllRanges();
  for (const view of views.splice(0)) {
    view.destroy();
    view.dom.remove();
  }
  vi.restoreAllMocks();
});

async function fixture(value = "Beta", first = "Alpha") {
  const openResource = vi.fn();
  const openWikiResource = vi.fn();
  const openExternal = vi.fn();
  const notify = vi.fn();
  const imageActions = {
    resolveSource: vi.fn<ImageActions["resolveSource"]>((source) => source),
    open: vi.fn(),
    contextMenu: vi.fn(),
  };
  const resolve = vi.fn<LinkStatusPort["resolve"]>(() => ({ status: "missing" }));
  const doc = `before\n\n| Name | Value |\n| ---- | ----- |\n| ${first} | ${value} |\n| Other | Gamma |\n\nafter`;
  const view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: [
        createEditorExtensions({
          isMarkdown: true,
          noteHeader: [],
          notify,
          openResource,
          openExternal,
          openWikiResource,
          imageActions,
          linkStatus: { resolve, subscribe: () => () => {} },
          overlay: { open() {}, close() {}, hotkey() {} },
          owner: "table-content",
        }),
        history(),
      ],
    }),
  });
  views.push(view);
  view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf("Gamma") } });
  await tick();
  view.dispatch({ selection: { anchor: 0 } });
  await waitFor(() => assert.ok(view.dom.querySelector(".tbl-table-widget")));
  return { view, openResource, openWikiResource, openExternal, notify, imageActions, resolve };
}

async function activate(view: EditorView, source: string, row = 1, col = 1) {
  view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf(source) } });
  return nestedAt(view, row, col);
}
async function nestedAt(view: EditorView, row: number, col: number) {
  return waitFor(() => {
    const dom = view.dom.querySelector<HTMLElement>(`.tbl-cell[data-row="${row}"][data-col="${col}"] .cm-editor`);
    assert.ok(dom);
    const nested = EditorView.findFromDOM(dom);
    assert.ok(nested);
    return nested;
  });
}
function paste(view: EditorView, file?: File, text = "") {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      types: file ? ["Files"] : ["text/plain"],
      items: file ? [{ kind: "file", getAsFile: () => file }] : [],
      files: file ? [file] : [],
      getData: (type: string) => (type === "text/plain" ? text : ""),
    },
  });
  view.contentDOM.dispatchEvent(event);
  return event;
}
function png() {
  const file = new File(["png"], "plot.png", { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(3) });
  return file;
}
function pendingSave() {
  let finish!: (value: SaveResult) => void;
  const promise = new Promise<SaveResult>((resolve) => {
    finish = resolve;
  });
  const save = vi.spyOn(files, "saveBinaryFile").mockImplementation(() => promise);
  vi.spyOn(files, "hasClipboardImageFiles").mockReturnValue(false);
  return { save, finish };
}

test("image paste replaces selected cell text through the shared importer and supports root undo", async () => {
  const { save, finish } = pendingSave();
  const { view } = await fixture();
  const before = view.state.doc.toString();
  const nested = await activate(view, "Beta");
  nested.dispatch({ selection: { anchor: 0, head: 4 } });
  paste(nested, png());
  await waitFor(() => assert.equal(save.mock.calls.length, 1));
  assert.equal(view.state.doc.toString(), before);
  finish({ success: true });
  await waitFor(() => assert.match(view.state.doc.toString(), /!\[\]\(attachments\/pasted-image-/));
  assert.match(view.state.doc.toString(), /Other\s*\| Gamma/);
  await tick();
  assert.equal(undo(view), true);
  await waitFor(() => assert.equal(view.state.doc.toString(), before));
});

test("successful image paste retains the active cell and a collapsed typing caret", async () => {
  const { save, finish } = pendingSave();
  const { view } = await fixture();
  const nested = await activate(view, "Beta");
  nested.dispatch({ selection: { anchor: 0, head: 4 } });
  nested.focus();
  paste(nested, png());
  await waitFor(() => assert.equal(save.mock.calls.length, 1));
  finish({ success: true });
  await waitFor(() => assert.match(view.state.doc.toString(), /pasted-image-/));
  await tick();
  assert.ok(nested.dom.isConnected, "completion must retain the editor receiving the paste");
  assert.ok(nested.hasFocus);
  assert.ok(nested.state.selection.main.empty);
  nested.dispatch(nested.state.replaceSelection("X"));
  await waitFor(() => assert.match(view.state.doc.toString(), /pasted-image-[^)]+\)X/));
  assert.match(view.state.doc.toString(), /Other\s*\| Gamma/);
  assert.equal(view.dom.querySelectorAll(".tbl-table-row").length, 3);
});

for (const moved of [{ anchor: 0 }, { anchor: 2, head: 0 }])
  test(`pending image completion preserves the user's newer selection ${JSON.stringify(moved)}`, async () => {
    const { save, finish } = pendingSave();
    const { view } = await fixture();
    const nested = await activate(view, "Beta");
    nested.dispatch({ selection: { anchor: 4 } });
    paste(nested, png());
    await waitFor(() => assert.equal(save.mock.calls.length, 1));
    nested.dispatch({ selection: moved });
    nested.focus();
    await tick();
    finish({ success: true });
    await waitFor(() => assert.match(view.state.doc.toString(), /Beta!\[\]\(attachments\/pasted-image-/));
    await tick();
    assert.ok(nested.dom.isConnected);
    assert.ok(nested.hasFocus);
    assert.equal(nested.state.selection.main.anchor, moved.anchor);
    assert.equal(nested.state.selection.main.head, moved.head ?? moved.anchor);
    nested.dispatch(nested.state.replaceSelection("X"));
    await waitFor(() => assert.match(view.state.doc.toString(), moved.head === 0 ? /Xta!\[\]/ : /XBeta!\[\]/));
    assert.match(view.state.doc.toString(), /Other\s*\| Gamma/);
  });

test("an image completing in a blurred cell preserves the focused neighbor's typing selection", async () => {
  const { save, finish } = pendingSave();
  const { view } = await fixture();
  const nested = await activate(view, "Beta");
  nested.dispatch({ selection: { anchor: 0, head: 4 } });
  paste(nested, png());
  await waitFor(() => assert.equal(save.mock.calls.length, 1));
  const neighbor = await activate(view, "Gamma", 2, 1);
  neighbor.dispatch({ selection: { anchor: 2 } });
  neighbor.focus();
  finish({ success: true });
  await waitFor(() => assert.match(view.state.doc.toString(), /pasted-image-/));
  await tick();
  const active = await nestedAt(view, 2, 1);
  assert.ok(active.hasFocus);
  assert.equal(active.state.selection.main.head, 2);
  active.dispatch(active.state.replaceSelection("X"));
  await waitFor(() => assert.match(view.state.doc.toString(), /Other\s*\| GaXmma/));
  assert.match(view.state.doc.toString(), /Alpha\s*\| !\[\]\(attachments\/pasted-image-/);
});

for (const editNeighbor of [false, true])
  test(`pending image paste remains in its original cell after blur (neighbor edit: ${editNeighbor})`, async () => {
    const { save, finish } = pendingSave();
    const { view } = await fixture();
    const nested = await activate(view, "Beta");
    nested.dispatch({ selection: { anchor: 0, head: 4 } });
    paste(nested, png());
    await waitFor(() => assert.equal(save.mock.calls.length, 1));
    const neighbor = await activate(view, "Gamma", 2, 1);
    if (editNeighbor) neighbor.dispatch({ changes: { from: 0, to: 5, insert: "Changed" } });
    await tick();
    finish({ success: true });
    await waitFor(() => assert.match(view.state.doc.toString(), /Alpha\s*\| !\[\]\(attachments\/pasted-image-/));
    assert.match(view.state.doc.toString(), editNeighbor ? /Other\s*\| Changed/ : /Other\s*\| Gamma/);
  });

test("two cell image imports at an empty caret publish in invocation order", async () => {
  let first!: (value: SaveResult) => void;
  let second!: (value: SaveResult) => void;
  const save = vi
    .spyOn(files, "saveBinaryFile")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          first = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          second = resolve;
        }),
    );
  const { view } = await fixture();
  const nested = await activate(view, "Beta");
  nested.dispatch({ selection: { anchor: 4 } });
  paste(nested, png());
  paste(nested, png());
  await waitFor(() => assert.equal(save.mock.calls.length, 2));
  second({ success: true });
  await tick();
  assert.doesNotMatch(view.state.doc.toString(), /pasted-image-/);
  first({ success: true });
  await waitFor(() => assert.equal([...view.state.doc.toString().matchAll(/pasted-image-/g)].length, 2));
  const text = view.state.doc.toString();
  assert.ok(text.indexOf(save.mock.calls[0][0]) < text.indexOf(save.mock.calls[1][0]));
});

test("unsupported file paste and failed image import preserve selected cell text", async () => {
  const { save, finish } = pendingSave();
  const { view, notify } = await fixture();
  const nested = await activate(view, "Beta");
  nested.dispatch({ selection: { anchor: 0, head: 4 } });
  const before = view.state.doc.toString();
  paste(nested, new File(["PDF"], "document.pdf", { type: "application/pdf" }));
  assert.equal(view.state.doc.toString(), before);
  assert.equal(save.mock.calls.length, 0);
  paste(nested, png());
  await waitFor(() => assert.equal(save.mock.calls.length, 1));
  finish({ success: false, error: "could not save" });
  await waitFor(() => assert.equal(notify.mock.calls.length, 1));
  assert.equal(view.state.doc.toString(), before);
});

for (const reason of ["overlap", "replacement", "destroy", "add-identical-row", "move-repeated-cell"] as const)
  test(`pending cell paste cancels after ${reason}`, async () => {
    const { save, finish } = pendingSave();
    const { view } = await fixture("Beta");
    const nested = await activate(view, "Beta");
    nested.dispatch({ selection: { anchor: 0, head: 4 } });
    paste(nested, png());
    await waitFor(() => assert.equal(save.mock.calls.length, 1));
    if (reason === "overlap") nested.dispatch({ changes: { from: 0, to: 4, insert: "Edited" } });
    if (reason === "replacement") view.setState(EditorState.create({ doc: "replacement note" }));
    if (reason === "destroy") {
      view.destroy();
      views.splice(views.indexOf(view), 1);
    }
    if (reason === "add-identical-row" || reason === "move-repeated-cell") {
      const text = view.state.doc.toString();
      const from = text.indexOf("|");
      const to = text.lastIndexOf("|") + 1;
      const insert =
        reason === "add-identical-row"
          ? "| Name | Value |\n| ---- | ----- |\n| Alpha | Beta |\n| Alpha | Beta |\n| Other | Gamma |"
          : "| Name | Value |\n| ---- | ----- |\n| Other | Beta |\n| Alpha | Beta |";
      view.dispatch({ changes: { from, to, insert }, userEvent: "table.edit" });
    }
    await tick();
    const expected = view.state.doc.toString();
    finish({ success: true });
    await tick();
    await tick();
    assert.equal(view.state.doc.toString(), expected);
  });

test("image paste locates a cell after an empty preceding column", async () => {
  const { save, finish } = pendingSave();
  const { view } = await fixture("Beta", "");
  const nested = await activate(view, "Beta");
  nested.dispatch({ selection: { anchor: 0, head: 4 } });
  paste(nested, png());
  await waitFor(() => assert.equal(save.mock.calls.length, 1));
  finish({ success: true });
  await waitFor(() => assert.match(view.state.doc.toString(), /\|\s*\| !\[\]\(attachments\/pasted-image-/));
});

test("image paste into an empty cell preserves every surrounding column", async () => {
  const { save, finish } = pendingSave();
  const { view } = await fixture("");
  const cell = view.dom.querySelector<HTMLElement>('.tbl-cell[data-row="1"][data-col="1"]');
  assert.ok(cell);
  const source = tableCellSourceLocation(cell);
  assert.ok(source);
  view.dispatch({ selection: { anchor: source.from } });
  const nested = await nestedAt(view, 1, 1);
  assert.equal(nested.state.doc.toString(), "");
  paste(nested, png());
  await waitFor(() => assert.equal(save.mock.calls.length, 1));
  finish({ success: true });
  await waitFor(() => assert.match(view.state.doc.toString(), /Alpha\s*\|\s*!\[\]\(attachments\/pasted-image-/));
  assert.match(view.state.doc.toString(), /Other\s*\| Gamma/);
});

for (const edge of ["leading", "trailing"] as const)
  test(`image paste preserves ${edge} whitespace made interior by the image`, async () => {
    const { save, finish } = pendingSave();
    const { view } = await fixture();
    const nested = await activate(view, "Beta");
    nested.dispatch({
      changes: { from: edge === "leading" ? 0 : 4, insert: " " },
      selection: { anchor: edge === "leading" ? 0 : 5 },
    });
    await tick();
    paste(nested, png());
    await waitFor(() => assert.equal(save.mock.calls.length, 1));
    finish({ success: true });
    await waitFor(() =>
      assert.match(
        view.state.doc.toString(),
        edge === "leading" ? /!\[\]\(attachments\/[^)]+\) Beta/ : /Beta !\[\]\(attachments\/[^)]+\)/,
      ),
    );
  });

test("wiki aliases use shared navigation and status while code spans stay literal", async () => {
  const { view, openWikiResource, openResource, resolve } = await fixture("[[Folder/Note\\|Alias]] and `[[Code]]`");
  const link = await waitFor(() => {
    const link = view.dom.querySelector<HTMLAnchorElement>('.tbl-cell-view a[data-tbl-link-syntax="wiki"]');
    assert.ok(link);
    assert.equal(link.textContent, "Alias");
    assert.ok(link.classList.contains("cm-link-missing"));
    return link;
  });
  link.click();
  assert.deepEqual(openWikiResource.mock.calls, [["Folder/Note"]]);
  assert.equal(openResource.mock.calls.length, 0);
  assert.ok(resolve.mock.calls.some(([destination, syntax]) => destination === "Folder/Note" && syntax === "wiki"));
  assert.equal(view.dom.querySelectorAll(".tbl-cell-view a").length, 1);
  assert.equal(view.dom.querySelector(".tbl-cell-view code")?.textContent, "[[Code]]");
});

test("Shift-click and a pointer drag on a preview link preserve selection priority", async () => {
  const { view, openResource } = await fixture("[Note](note.md)");
  const link = view.dom.querySelector<HTMLAnchorElement>(".tbl-cell-view a");
  assert.ok(link);
  const shiftDown = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, shiftKey: true });
  link.dispatchEvent(shiftDown);
  assert.equal(shiftDown.defaultPrevented, false);
  fireEvent.click(link, { shiftKey: true });
  assert.equal(openResource.mock.calls.length, 0);
  fireEvent.pointerDown(link, { button: 0, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(link, { buttons: 1, clientX: 25, clientY: 10 });
  fireEvent.click(link);
  assert.equal(openResource.mock.calls.length, 0);
  link.click();
  assert.deepEqual(openResource.mock.calls, [["note.md"]]);
});

test("inactive images resolve workspace paths and own source/remove actions after a blank column", async () => {
  const { view, imageActions } = await fixture("prefix \\| ![Map](map.png) suffix", "");
  imageActions.resolveSource.mockReturnValue("assets/resolved.png");
  // A table edit refreshes the renderer with the current resolver.
  const nested = await activate(view, "prefix \\| ![Map](map.png) suffix");
  nested.dispatch({ changes: { from: nested.state.doc.length, insert: "!" } });
  view.dispatch({ selection: { anchor: 0 } });
  await tick();
  const image = view.dom.querySelector<HTMLElement>(".tbl-cell-view .tbl-cell-image-action");
  assert.ok(image);
  assert.equal(image.querySelector("img")?.getAttribute("src"), "media:///assets/resolved.png");
  image.click();
  assert.deepEqual(imageActions.open.mock.calls, [["assets/resolved.png"]]);
  fireEvent.contextMenu(image);
  const edit = imageActions.contextMenu.mock.calls[0][2] as () => void;
  edit();
  assert.equal(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to), "![Map](map.png)");
  view.dispatch({ selection: { anchor: 0 } });
  await tick();
  const current = view.dom.querySelector<HTMLElement>(".tbl-cell-view .tbl-cell-image-action");
  assert.ok(current);
  fireEvent.contextMenu(current);
  const remove = imageActions.contextMenu.mock.calls[1][3] as () => void;
  remove();
  assert.doesNotMatch(view.state.doc.toString(), /!\[Map\]/);
  assert.match(view.state.doc.toString(), /prefix \\\|\s+suffix!/);
});

test("stale image menu actions cannot edit a replacement cell", async () => {
  const { view, imageActions } = await fixture("![Map](map.png)");
  const image = view.dom.querySelector<HTMLElement>(".tbl-cell-view .tbl-cell-image-action");
  assert.ok(image);
  fireEvent.contextMenu(image);
  const remove = imageActions.contextMenu.mock.calls[0][3] as () => void;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "replacement note" } });
  remove();
  assert.equal(view.state.doc.toString(), "replacement note");
});

test("inactive wiki images use image resolution and preserve their source syntax", async () => {
  const { view, imageActions } = await fixture("![[assets/plot.png]]");
  const image = view.dom.querySelector<HTMLElement>(".tbl-cell-view .tbl-cell-image-action");
  assert.ok(image);
  assert.equal(image.querySelector("img")?.getAttribute("src"), "media:///assets/plot.png");
  assert.ok(
    imageActions.resolveSource.mock.calls.some(([source, syntax]) => source === "assets/plot.png" && syntax === "wiki"),
  );
  fireEvent.contextMenu(image);
  const edit = imageActions.contextMenu.mock.calls[0][2] as () => void;
  edit();
  assert.equal(
    view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
    "![[assets/plot.png]]",
  );
});

for (const source of [
  "`<br>`",
  "`first\nsecond` tail",
  '`<br data-obim-code="newline">`',
  '`\\<br data-obim-code="literal">`',
  "``a`<br>\nb`` tail",
  "plain<br>break",
])
  test(`cell codec preserves ${JSON.stringify(source)}`, () => {
    const encoded = encodeTableCellSource(source);
    const expected = source === "plain<br>break" ? "plain\nbreak" : source;
    assert.equal(decodeTableCellSource(encoded), expected);
    const decoded = decodeTableCellSourceWithOffsets(encoded);
    assert.equal(decoded.offsets.length, expected.length + 1);
    assert.equal(decoded.offsets.at(-1), encoded.length);
    assert.ok(decoded.offsets.every((offset, index) => !index || offset >= decoded.offsets[index - 1]));
  });

test("pipe escape insertion shares the decoder's boundary convention", () => {
  for (const slashes of [0, 2, 4]) {
    const source = `a${"\\".repeat(slashes)}|z`;
    const encoded = encodeTableCellSourceWithOffsets(source);
    assert.equal(decodeTableCellSource(encoded.source), source);
    assert.deepEqual(encoded.offsets, decodeTableCellSourceWithOffsets(encoded.source).offsets);
  }
});

test("literal br and actual code newlines survive blur with exact caret mapping after the code", async () => {
  const { view } = await fixture();
  const nested = await activate(view, "Beta");
  const value = "`<br> first\nsecond` tail";
  const caret = value.indexOf("tail") + 2;
  nested.dispatch({ changes: { from: 0, to: 4, insert: value }, selection: { anchor: caret } });
  await tick();
  const rootCaret = view.state.selection.main.head;
  view.dispatch({ selection: { anchor: 0 } });
  await tick();
  view.dispatch({ selection: { anchor: rootCaret } });
  const reopened = await nestedAt(view, 1, 1);
  assert.equal(reopened.state.doc.toString(), value);
  assert.equal(reopened.state.selection.main.head, caret);
  reopened.dispatch(reopened.state.replaceSelection("X"));
  await waitFor(() => assert.match(decodeTableCellSource(view.state.doc.toString()), /taXil/));
});

test("CommonJS table distribution uses the same reversible cell codec", async () => {
  const require = createRequire(import.meta.url);
  const cjsState = require("@codemirror/state") as typeof import("@codemirror/state");
  const cjsView = require("@codemirror/view") as typeof import("@codemirror/view");
  const cjsMarkdown = require("@codemirror/lang-markdown") as typeof import("@codemirror/lang-markdown");
  const { Table } = require("@lezer/markdown") as typeof import("@lezer/markdown");
  const tables = require("codemirror-markdown-tables") as typeof import("codemirror-markdown-tables");
  const doc = "before\n\n| A | B |\n| - | - |\n| Alpha | Beta |\n\nafter";
  const view = new cjsView.EditorView({
    parent: document.body,
    state: cjsState.EditorState.create({
      doc,
      extensions: [cjsMarkdown.markdown({ extensions: [Table] }), tables.markdownTables({ cellCodec: tableCellCodec })],
    }),
  });
  views.push(view);
  view.dispatch({ selection: { anchor: doc.indexOf("Beta") } });
  await tick();
  const getNested = () => {
    const dom = view.dom.querySelector<HTMLElement>(".tbl-cell-editor .cm-editor");
    assert.ok(dom);
    const nested = cjsView.EditorView.findFromDOM(dom);
    assert.ok(nested);
    return nested;
  };
  const nested = await waitFor(getNested);
  const value = '`<br> first\nsecond <br data-obim-code="newline">` tail';
  nested.dispatch({
    changes: { from: 0, to: nested.state.doc.length, insert: value },
    selection: { anchor: value.length - 2 },
  });
  await tick();
  const caret = view.state.selection.main.head;
  view.dispatch({ selection: { anchor: 0 } });
  await tick();
  view.dispatch({ selection: { anchor: caret } });
  const reopened = await waitFor(getNested);
  assert.equal(reopened.state.doc.toString(), value);
  assert.equal(reopened.state.selection.main.head, value.length - 2);
});
