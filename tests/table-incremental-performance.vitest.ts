import assert from "node:assert/strict";

import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { Parser } from "@lezer/common";
import { waitFor } from "@testing-library/dom";
import { test, vi } from "vitest";

import { tableExtensions } from "../src/renderer/src/features/editor/extensions/TableExtension";
import { renderTableCellMarkdown } from "../src/renderer/src/features/editor/extensions/tableCellMarkdown";
import { obimMarkdown } from "../src/renderer/src/features/editor/language";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";

installCodeMirrorDomPolyfills();

for (const count of [10, 300]) {
  test(`typing in ${count} rows reuses source layout and renders only the edited cell`, async () => {
    const markdown = obimMarkdown();
    const renderCell = vi.fn(renderTableCellMarkdown);
    const initialCell = "Select these words";
    const cells = [
      ["Name", "Detail", "Other"],
      ...Array.from({ length: count }, (_, index) => [
        index === 0 ? initialCell : `Cell ${index}`,
        `Detail ${index}`,
        `Other ${index}`,
      ]),
    ];
    const widths = cells[0].map((_, index) => Math.max(3, ...cells.map((row) => row[index].length)));
    const row = (values: string[]) => `| ${values.map((value, index) => value.padEnd(widths[index])).join(" | ")} |`;
    const doc = [
      "before",
      "",
      row(cells[0]),
      row(widths.map((width) => "-".repeat(width))),
      ...cells.slice(1).map(row),
      "",
      "after",
    ].join("\n");
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc,
        extensions: [markdown, tableExtensions(markdown, { renderCell })],
      }),
    });
    let observer: MutationObserver | undefined;
    try {
      await waitFor(() => assert.equal(view.dom.querySelectorAll(".tbl-cell-view").length, (count + 1) * 3));
      view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf(initialCell) } });
      const nested = await waitFor(() => {
        const element = view.dom.querySelector<HTMLElement>(".tbl-cell-editor .cm-editor");
        assert.ok(element);
        const nested = EditorView.findFromDOM(element);
        assert.ok(nested);
        return nested;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      renderCell.mockClear();

      let wholeTableParses = 0;
      const parse = Parser.prototype.parse;
      vi.spyOn(Parser.prototype, "parse").mockImplementation(function (this: Parser, input, ...args) {
        if (typeof input !== "string" && input.length > 128 && input.read(0, 1) === "|") wholeTableParses++;
        return parse.call(this, input, ...args);
      });
      const mutations: MutationRecord[] = [];
      observer = new MutationObserver((records) => mutations.push(...records));
      observer.observe(view.dom, { childList: true, subtree: true });

      for (let index = 1; index <= 3; index++) {
        nested.dispatch({ changes: { from: 0, insert: "a" }, selection: { anchor: 1 } });
        await waitFor(() => assert.ok(view.state.doc.toString().includes(`${"a".repeat(index)}${initialCell}`)));
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
      assert.equal(wholeTableParses, 0);
      assert.equal(renderCell.mock.calls.length, 3);
      assert.ok(mutations.length <= 18, `unexpected cell subtree work: ${mutations.length} mutations`);
      assert.equal(EditorView.findFromDOM(nested.dom), nested);
    } finally {
      observer?.disconnect();
      vi.restoreAllMocks();
      view.destroy();
      parent.remove();
    }
  });
}
