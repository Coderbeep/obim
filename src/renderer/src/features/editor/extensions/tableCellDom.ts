import { syntaxTree } from "@codemirror/language";
import type { EditorState, Transaction } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";
import { EditorView } from "@renderer/features/editor/codemirror-view";
import { decodeTableCellSourceWithOffsets, encodeTableCellSource } from "./tableCellCodec";

function rowCells(state: EditorState, row: { from: number; to: number }) {
  const text = state.sliceDoc(row.from, row.to);
  const pipes: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "|") continue;
    let slashes = 0;
    for (let before = index - 1; before >= 0 && text[before] === "\\"; before -= 1) slashes += 1;
    if (slashes % 2 === 0) pipes.push(index);
  }
  const boundaries = [-1, ...pipes, text.length];
  const start = pipes[0] !== undefined && !text.slice(0, pipes[0]).trim() ? 1 : 0;
  const end =
    pipes.at(-1) !== undefined && !text.slice(pipes.at(-1)! + 1).trim() ? boundaries.length - 2 : boundaries.length - 1;
  const cells: Array<{ from: number; to: number; source: string }> = [];
  for (let index = start; index < end; index += 1) {
    const raw = text.slice(boundaries[index] + 1, boundaries[index + 1]);
    const source = raw.trim();
    const from = row.from + boundaries[index] + 1 + (raw.length - raw.trimStart().length);
    cells.push({ from, to: from + source.length, source });
  }
  return cells;
}

function sourceCell(state: EditorState, tableFrom: number, row: number, col: number) {
  let table = syntaxTree(state).resolveInner(tableFrom, 1);
  while (table.parent && table.name !== "Table") table = table.parent;
  if (table.name !== "Table") return null;
  const rows: SyntaxNode[] = [];
  for (let child = table.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableHeader" || child.name === "TableRow") rows.push(child);
  }
  const cells = rows.map((line) => rowCells(state, line));
  const cell = cells[row]?.[col];
  return cell ? { ...cell, tableFrom: table.from, matrix: cells.map((line) => line.map((item) => item.source)) } : null;
}

export function tableCellSourceLocation(element: Element) {
  const cell = element.closest<HTMLElement>(".tbl-cell");
  const widget = cell?.closest<HTMLElement>(".tbl-table-widget");
  const root = widget?.closest<HTMLElement>(".cm-editor");
  const view = root && EditorView.findFromDOM(root);
  if (!cell || !widget || !view || !element.isConnected) return null;
  const row = Number(cell.dataset.row);
  const col = Number(cell.dataset.col);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  const source = sourceCell(view.state, view.posAtDOM(widget), row, col);
  return source ? { ...source, view, row, col } : null;
}

export interface TableCellPasteTarget {
  view: EditorView;
  from: number;
  to: number;
  encode(links: readonly string[]): string;
  applyToActive(links: readonly string[], range: { from: number; to: number }): boolean;
  rebase(transaction: Transaction, range: { from: number; to: number }): { from: number; to: number } | null;
}

/** Keep an asynchronous paste owned by the note, even when its cell editor blurs. */
export function tableCellPasteTarget(nested: EditorView): TableCellPasteTarget | null {
  if (!nested.dom.closest(".tbl-cell-editor")) return null;
  const location = tableCellSourceLocation(nested.dom);
  if (!location) return null;
  const decoded = decodeTableCellSourceWithOffsets(location.source);
  const raw = nested.state.doc.toString();
  // The package trims the stored cell while allowing transient edge whitespace
  // in its editor. Preserve that whitespace when the pasted image makes it an
  // interior part of the cell, rather than silently consuming the clipboard.
  const normalized = raw.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, "");
  if (decoded.source !== raw && decoded.source !== normalized) return null;
  const trimStart = decoded.source === raw ? 0 : raw.length - raw.replace(/^(?:\s|<br>)+/g, "").length;
  const trimEnd = trimStart + decoded.source.length;
  const selection = nested.state.selection.main;
  const normalizedOffset = (offset: number) => Math.max(0, Math.min(decoded.source.length, offset - trimStart));
  let start = decoded.offsets[normalizedOffset(selection.from)];
  let end = decoded.offsets[normalizedOffset(selection.to)];
  const prefix = selection.from > trimEnd ? raw.slice(trimEnd, selection.from) : "";
  const suffix = selection.to < trimStart ? raw.slice(selection.to, trimStart) : "";
  let source = location.source;
  let tableFrom = location.tableFrom;
  let matrix = location.matrix;
  return {
    view: location.view,
    from: location.from + start,
    to: location.from + end,
    encode: (links) => encodeTableCellSource(`${prefix}${links.join("\n")}${suffix}`),
    applyToActive(links, range) {
      if (!nested.dom.isConnected || nested.state.readOnly) return false;
      const current = tableCellSourceLocation(nested.dom);
      if (
        !current ||
        current.view !== location.view ||
        current.row !== location.row ||
        current.col !== location.col ||
        current.source !== source
      )
        return false;
      const text = nested.state.doc.toString();
      const currentDecoded = decodeTableCellSourceWithOffsets(current.source);
      const trimmed = text.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, "");
      if (currentDecoded.source !== text && currentDecoded.source !== trimmed) return false;
      const leading = currentDecoded.source === text ? 0 : text.length - text.replace(/^(?:\s|<br>)+/g, "").length;
      const at = (position: number) => {
        const index = currentDecoded.offsets.findIndex((offset) => offset >= position - current.from);
        return leading + (index < 0 ? currentDecoded.source.length : index);
      };
      const original = text === raw && current.source === location.source;
      const from = original ? selection.from : at(range.from);
      const to = original ? selection.to : at(range.to);
      const insert = links.join("\n");
      const changes = nested.state.changes({ from, to, insert });
      const currentSelection = nested.state.selection;
      nested.dispatch({
        changes,
        // A completed import must not undo a selection the user made while it
        // was saving. Only an untouched paste gesture advances to its new end.
        selection: currentSelection.main.eq(selection)
          ? { anchor: from + insert.length }
          : currentSelection.map(changes),
        userEvent: "input.paste",
      });
      return true;
    },
    rebase(transaction, range) {
      tableFrom = transaction.changes.mapPos(tableFrom, -1);
      const current = sourceCell(transaction.state, tableFrom, location.row, location.col);
      // Package edits serialize the table as one replacement. A neighboring cell
      // edit is harmless, but replacing or changing this cell cancels the paste.
      if (!current) return null;
      if (current.source !== source) {
        // Concurrent imports at one empty caret publish in invocation order.
        // A nested edit is serialized as a whole-table replacement, so compare
        // the actual cell strings to distinguish insertion from an overwrite.
        let before = 0;
        while (before < source.length && source[before] === current.source[before]) before += 1;
        let after = 0;
        while (
          after < source.length - before &&
          source[source.length - after - 1] === current.source[current.source.length - after - 1]
        )
          after += 1;
        if (range.from !== range.to || before + after !== source.length) return null;
        if (before <= start) start = end = start + current.source.length - source.length;
        source = current.source;
      }
      if (
        current.matrix.length !== matrix.length ||
        current.matrix.some((row, index) => row.length !== matrix[index].length)
      )
        return null;
      let changedCells = 0;
      current.matrix.forEach((row, rowIndex) =>
        row.forEach((value, colIndex) => {
          if (value !== matrix[rowIndex][colIndex]) changedCells += 1;
        }),
      );
      // Movement/sorting exchanges several cells; changed dimensions catch
      // insertion, deletion, and duplication, including identical blank rows.
      if (changedCells > 1) return null;
      matrix = current.matrix;
      return { from: current.from + start, to: current.from + end };
    },
  };
}

/** Restore a focused neighboring cell after a source-level fallback recreates its widget. */
export function tableCellFocusBookmark(view: EditorView, change: { from: number; to: number; insert: string }) {
  const dom = view.dom.querySelector<HTMLElement>(".tbl-cell-editor .cm-editor");
  const nested = dom && EditorView.findFromDOM(dom);
  const location = dom && tableCellSourceLocation(dom);
  if (!nested?.hasFocus || !location || location.view !== view) return null;
  const decoded = decodeTableCellSourceWithOffsets(location.source);
  const text = nested.state.doc.toString();
  const leading = decoded.source === text ? 0 : text.length - text.replace(/^(?:\s|<br>)+/g, "").length;
  const at = (position: number) => Math.max(0, Math.min(decoded.source.length, position - leading));
  const selection = { anchor: at(nested.state.selection.main.anchor), head: at(nested.state.selection.main.head) };
  const tableFrom = view.state.changes(change).mapPos(location.tableFrom, -1);
  return () => {
    if (!view.dom.isConnected) return;
    const current = sourceCell(view.state, tableFrom, location.row, location.col);
    if (!current || current.source !== location.source) return;
    const offsets = decodeTableCellSourceWithOffsets(current.source).offsets;
    view.dispatch({
      selection: { anchor: current.from + offsets[selection.anchor], head: current.from + offsets[selection.head] },
    });
    queueMicrotask(() => {
      const active = view.dom.querySelector<HTMLElement>(
        `.tbl-cell[data-row="${location.row}"][data-col="${location.col}"] .tbl-cell-editor .cm-editor`,
      );
      if (active?.isConnected) EditorView.findFromDOM(active)?.focus();
    });
  };
}
