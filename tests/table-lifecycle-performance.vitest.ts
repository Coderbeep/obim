import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { history, redo, undo } from "@codemirror/commands";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { fireEvent, waitFor } from "@testing-library/dom";
import { afterEach, test, vi } from "vitest";

import { tableExtensions } from "../src/renderer/src/features/editor/extensions/TableExtension";
import { obimMarkdown } from "../src/renderer/src/features/editor/language";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";

installCodeMirrorDomPolyfills();
const mounted: { view: EditorView; parent: HTMLElement }[] = [];
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const handleSelector = '.tbl-handle[data-type="header"]';

afterEach(() => {
  vi.restoreAllMocks();
  for (const { view, parent } of mounted.splice(0)) {
    view.destroy();
    parent.remove();
  }
});

function fixture(rows: string[][]) {
  const widths = rows[0].map((_, index) => Math.max(3, ...rows.map((row) => row[index].length)));
  const line = (row: string[]) => `| ${row.map((cell, index) => cell.padEnd(widths[index])).join(" | ")} |`;
  return [
    "before",
    "",
    line(rows[0]),
    line(widths.map((width) => "-".repeat(width))),
    ...rows.slice(1).map(line),
    "",
    "after",
  ].join("\n");
}

function createView(
  rows = [
    ["Head", "Title"],
    ["Bravo", "2"],
    ["Zulu", "1"],
    ["Alpha", "3"],
  ],
) {
  const markdown = obimMarkdown();
  const compartment = new Compartment();
  const parent = document.body.appendChild(document.createElement("div"));
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: fixture(rows),
      extensions: [markdown, history(), compartment.of(tableExtensions(markdown))],
    }),
  });
  mounted.push({ view, parent });
  return { view, compartment };
}

async function openMenu(view: EditorView, row = 1, col = 0, location = "row") {
  const handle = await waitFor(() => {
    const handle = view.dom.querySelector<HTMLElement>(
      `.tbl-cell[data-row="${row}"][data-col="${col}"] ${handleSelector}[data-location="${location}"]`,
    );
    assert.ok(handle);
    assert.equal(handle.tabIndex, 0);
    return handle;
  });
  handle.focus();
  fireEvent.keyDown(handle, { key: "Enter" });
  await waitFor(() => assert.ok(view.dom.querySelector('[role="menu"]')));
  return handle;
}

function inputBlockingState(input: HTMLInputElement) {
  const key = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
  const wheel = new WheelEvent("wheel", { deltaY: 50, bubbles: true, cancelable: true });
  input.dispatchEvent(key);
  input.dispatchEvent(wheel);
  return { key: key.defaultPrevented, wheel: wheel.defaultPrevented };
}

test.each(["destroy", "reconfigure", "replace"] as const)(
  "an open menu releases document input listeners on table %s",
  async (operation) => {
    const { view, compartment } = createView();
    const input = document.body.appendChild(document.createElement("input"));
    try {
      await openMenu(view);
      assert.deepEqual(inputBlockingState(input), { key: true, wheel: true });
      if (operation === "destroy") {
        view.destroy();
        mounted
          .splice(
            mounted.findIndex((entry) => entry.view === view),
            1,
          )[0]
          .parent.remove();
      } else if (operation === "reconfigure") {
        view.dispatch({ effects: compartment.reconfigure([]) });
      } else {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "Plain prose." } });
      }
      await nextTask();
      input.focus();
      assert.deepEqual(inputBlockingState(input), { key: false, wheel: false });
    } finally {
      // Also releases blockers if an assertion fails against the previous implementation.
      fireEvent.keyDown(document.body, { key: "Escape" });
      input.remove();
    }
  },
);

test("repeated menu dismissals retain keyboard focus and leave no document blockers", async () => {
  const { view } = createView();
  const input = document.body.appendChild(document.createElement("input"));
  try {
    for (let index = 0; index < 4; index++) {
      const handle = await openMenu(view);
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      fireEvent.keyDown(document.body, { key: "Escape" });
      await waitFor(() => assert.equal(view.dom.querySelector('[role="menu"]'), null));
      await waitFor(() => assert.equal(document.activeElement, handle));
      assert.equal(handle.getAttribute("aria-expanded"), "false");
      assert.deepEqual(inputBlockingState(input), { key: false, wheel: false });
    }
  } finally {
    input.remove();
  }
});

test("typing in a cell does no table-wide handle decoration at either table size", async () => {
  for (const count of [10, 300]) {
    const { view } = createView([
      ["Name", "Detail", "Note"],
      ...Array.from({ length: count }, (_, index) => [`Cell ${index}`, `Detail ${index}`, `Note ${index}`]),
    ]);
    await waitFor(() => assert.equal(view.dom.querySelectorAll(".tbl-cell-view").length, (count + 1) * 3));
    view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf("Cell 0") } });
    const nested = await waitFor(() => {
      const element = view.dom.querySelector<HTMLElement>(".tbl-cell-editor .cm-editor");
      assert.ok(element);
      const nested = EditorView.findFromDOM(element);
      assert.ok(nested);
      return nested;
    });
    await nextTask();
    let handleAttributeWrites = 0;
    let handleScans = 0;
    const setAttribute = Element.prototype.setAttribute;
    const querySelectorAll = view.dom.querySelectorAll;
    const attributes = vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (
      this: Element,
      name,
      value,
    ) {
      if (name.startsWith("aria-") && this.matches(handleSelector)) handleAttributeWrites++;
      return setAttribute.call(this, name, value);
    });
    const queries = vi.spyOn(view.dom, "querySelectorAll").mockImplementation(function (
      this: HTMLElement,
      selector: string,
    ) {
      if (selector.includes(".tbl-handle")) handleScans++;
      return querySelectorAll.call(this, selector);
    });
    try {
      nested.dispatch({ changes: { from: 0, insert: "x" } });
      await nextTask();
      assert.ok(view.state.doc.toString().includes("xCell 0"));
      assert.equal(handleAttributeWrites, 0, `${count} rows must not cause handle ARIA writes`);
      assert.equal(handleScans, 0, `${count} rows must not cause a full handle scan`);
    } finally {
      attributes.mockRestore();
      queries.mockRestore();
    }
  }
});

function assertPreviewAndAccessibleHandles(view: EditorView) {
  const expected = view.state.doc
    .toString()
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
    .filter((row) => !row.every((cell) => /^:?-+:?$/.test(cell)));
  const actual = [...view.dom.querySelectorAll(".tbl-table-row")].map((row) =>
    [...row.querySelectorAll(".tbl-cell-view")].map((cell) => cell.textContent?.trim()),
  );
  assert.deepEqual(actual, expected);
  for (const handle of view.dom.querySelectorAll<HTMLElement>(handleSelector)) {
    const cell = handle.closest<HTMLElement>(".tbl-cell");
    assert.ok(cell);
    const row = handle.dataset.location === "row";
    const label = `${row ? "Row" : "Column"} ${Number(row ? cell.dataset.row : cell.dataset.col) + 1} options`;
    assert.equal(handle.getAttribute("aria-label"), label);
    assert.equal(handle.title, label);
    assert.equal(handle.getAttribute("aria-haspopup"), "menu");
    assert.equal(handle.getAttribute("aria-expanded"), "false");
    assert.equal(handle.tabIndex, 0);
  }
}

test("30 structural menu actions preserve previews and accessible handles through undo/redo", async () => {
  const cases = [
    ...["Add row above", "Add row below", "Move row down", "Duplicate row", "Clear row", "Delete row"].map(
      (action) => ({ location: "row", row: 0, col: 0, action }),
    ),
    ...[
      "Add row above",
      "Add row below",
      "Move row up",
      "Move row down",
      "Duplicate row",
      "Clear row",
      "Delete row",
    ].map((action) => ({ location: "row", row: 2, col: 0, action })),
    ...[
      "Sort by column (A-Z)",
      "Sort by column (Z-A)",
      "Align left",
      "Align center",
      "Align right",
      "Add column before",
      "Add column after",
      "Move column right",
      "Duplicate column",
      "Clear column",
      "Delete column",
    ].map((action) => ({ location: "col", row: 0, col: 0, action })),
    ...[
      "Add column before",
      "Add column after",
      "Move column left",
      "Duplicate column",
      "Clear column",
      "Delete column",
    ].map((action) => ({ location: "col", row: 0, col: 1, action })),
  ];
  for (const { location, row, col, action } of cases) {
    const { view } = createView();
    const before = view.state.doc.toString();
    await openMenu(view, row, col, location);
    const item = [...view.dom.querySelectorAll<HTMLElement>(".tbl-menu-item")].find(
      (item) => item.textContent?.trim() === action,
    );
    assert.ok(item, action);
    item.click();
    await nextTask();
    assertPreviewAndAccessibleHandles(view);
    const result = view.state.doc.toString();
    assert.notEqual(result, before, action);
    assert.equal(undo(view), true, action);
    await nextTask();
    assert.equal(view.state.doc.toString(), before, action);
    assertPreviewAndAccessibleHandles(view);
    assert.equal(redo(view), true, action);
    await nextTask();
    assert.equal(view.state.doc.toString(), result, action);
    assertPreviewAndAccessibleHandles(view);
    const index = mounted.findIndex((entry) => entry.view === view);
    view.destroy();
    mounted.splice(index, 1)[0].parent.remove();
  }
}, 30_000);

test("the CommonJS table runtime also releases open-menu listeners on destruction", async () => {
  const require = createRequire(import.meta.url);
  const { EditorState: CommonState } = require("@codemirror/state") as typeof import("@codemirror/state");
  const { EditorView: CommonView } = require("@codemirror/view") as typeof import("@codemirror/view");
  const { markdown } = require("@codemirror/lang-markdown") as typeof import("@codemirror/lang-markdown");
  const { Table } = require("@lezer/markdown") as typeof import("@lezer/markdown");
  const { markdownTables } = require("codemirror-markdown-tables") as typeof import("codemirror-markdown-tables");
  const parent = document.body.appendChild(document.createElement("div"));
  const view = new CommonView({
    parent,
    state: CommonState.create({
      doc: fixture([
        ["Head", "Title"],
        ["Value", "Other"],
      ]),
      extensions: [markdown({ extensions: [Table] }), markdownTables()],
    }),
  });
  const input = document.body.appendChild(document.createElement("input"));
  try {
    const handle = await waitFor(() => {
      const handle = view.dom.querySelector<HTMLElement>(`${handleSelector}[data-location="row"]`);
      assert.ok(handle);
      return handle;
    });
    fireEvent.keyDown(handle, { key: "Enter" });
    await waitFor(() => assert.ok(view.dom.querySelector(".tbl-menu")));
    assert.deepEqual(inputBlockingState(input), { key: true, wheel: true });
    view.destroy();
    await nextTask();
    assert.deepEqual(inputBlockingState(input), { key: false, wheel: false });
  } finally {
    fireEvent.keyDown(document.body, { key: "Escape" });
    view.destroy();
    parent.remove();
    input.remove();
  }
});
