import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { redo, undo } from "@codemirror/commands";
import { foldedRanges } from "@codemirror/language";
import { EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const queueAutoSave = vi.hoisted(() => vi.fn());
vi.mock("../src/renderer/src/features/editor/useObimEditor", () => ({
  useObimEditor: () => ({ queueAutoSave }),
}));

import { createWorkspaceItemViews } from "../src/renderer/src/app/workspaceItemViews";
import { formatJsonDocument, minifyJsonDocument } from "@obim/editor/json/jsonCommands";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { createFileWorkspaceItem } from "../src/shared/workspace";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";

const originalConfig = window.config;
const originalApi = window.api;
const file = {
  id: "/notes/settings.json",
  path: "/notes/settings.json",
  filename: "settings.json",
  relativePath: "settings.json",
  isDirectory: false as const,
  mimeType: "application/json",
};

beforeEach(() => {
  installCodeMirrorDomPolyfills();
  window.config = { ...originalConfig, getMainDirectoryPathSync: () => "/notes" };
  window.api = { ...originalApi, focusAppWindow: vi.fn().mockResolvedValue(undefined) };
  queueAutoSave.mockClear();
});
afterEach(() => {
  cleanup();
  window.config = originalConfig;
  window.api = originalApi;
});

const openJson = async (text: string) => {
  const store = createStore();
  store.set(fileBuffersByPathAtom, { [file.path]: { editorText: text, savedText: text } });
  const views = createWorkspaceItemViews({
    openWorkspaceItem: vi.fn(),
    openLinkedFile: vi.fn(),
    resolveWorkspaceItem: vi.fn(),
  });
  const { container } = render(
    <Provider store={store}>{views.file.render(createFileWorkspaceItem(file), "pane-1")}</Provider>,
  );
  await screen.findByRole("group", { name: "JSON tools" });
  const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!;
  return { store, view };
};

it("shows the note scrollbar during scrolling and hides it after the idle delay", async () => {
  const { view } = await openJson("{}");
  const scroller = view.scrollDOM;
  vi.useFakeTimers();
  try {
    expect(scroller.hasAttribute("data-scrollbar-active")).toBe(false);
    fireEvent.scroll(scroller);
    expect(scroller.hasAttribute("data-scrollbar-active")).toBe(true);
    vi.advanceTimersByTime(750);
    fireEvent.scroll(scroller);
    vi.advanceTimersByTime(750);
    expect(scroller.hasAttribute("data-scrollbar-active")).toBe(true);
    vi.advanceTimersByTime(250);
    expect(scroller.hasAttribute("data-scrollbar-active")).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("formats and minifies through the save buffer, keeps the selection, and undoes each action", async () => {
  const source = '{"answer":9007199254740993,"items":[true,null]}';
  const { store, view } = await openJson(source);
  await screen.findByText("Valid JSON");
  act(() => view.dispatch({ selection: { anchor: source.indexOf("9007") } }));
  fireEvent.click(screen.getByRole("button", { name: "Format" }));
  const formatted = view.state.doc.toString();
  expect(formatted).toContain('\n  "answer": 9007199254740993');
  expect(view.state.doc.sliceString(view.state.selection.main.head).startsWith("9007")).toBe(true);
  expect(view.hasFocus).toBe(true);
  expect(store.get(fileBuffersByPathAtom)[file.path].editorText).toBe(formatted);
  expect(store.get(fileBuffersByPathAtom)[file.path].savedText).toBe(source);
  expect(store.get(fileSaveStatesByPathAtom)[file.path]?.phase).toBe("dirty");
  expect(queueAutoSave).toHaveBeenLastCalledWith(file.path, formatted);
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "Minify" }) as HTMLButtonElement).disabled).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Minify" }));
  expect(view.state.doc.toString()).toBe(source);
  act(() => {
    expect(undo(view)).toBe(true);
  });
  expect(view.state.doc.toString()).toBe(formatted);
  act(() => {
    expect(undo(view)).toBe(true);
  });
  expect(view.state.doc.toString()).toBe(source);
  act(() => {
    expect(redo(view)).toBe(true);
  });
  expect(view.state.doc.toString()).toBe(formatted);
});

it("reports syntax errors, navigates to them, and recovers after editing without changing invalid data", async () => {
  const invalid = '{\n  "answer":\n}';
  const { view } = await openJson(invalid);
  const error = await screen.findByRole("button", { name: /Invalid JSON · line/ });
  expect(screen.getByRole("status").textContent).toContain("Invalid JSON");
  expect((screen.getByRole("button", { name: "Format" }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole("button", { name: "Minify" }) as HTMLButtonElement).disabled).toBe(true);
  expect(view.state.doc.toString()).toBe(invalid);
  fireEvent.click(error);
  expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBeGreaterThan(1);
  expect(view.hasFocus).toBe(true);
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '{"answer":42}' } }));
  await screen.findByText("Valid JSON");
  expect((screen.getByRole("button", { name: "Format" }) as HTMLButtonElement).disabled).toBe(false);
});

it("folds and unfolds JSON without changing the document", async () => {
  const source = '{\n  "items": [\n    1,\n    2\n  ]\n}';
  const { view } = await openJson(source);
  fireEvent.click(screen.getByRole("button", { name: "Fold all" }));
  expect(foldedRanges(view.state).size).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole("button", { name: "Unfold all" }));
  expect(foldedRanges(view.state).size).toBe(0);
  expect(view.state.doc.toString()).toBe(source);
  expect(queueAutoSave).not.toHaveBeenCalled();
});

it("folds and unfolds through a single SVG chevron gutter without editing JSON", async () => {
  const source = '{\n  "items": [\n    1,\n    2\n  ]\n}';
  const { view } = await openJson(source);
  expect(view.dom.querySelectorAll(".cm-foldGutter")).toHaveLength(1);
  const gutter = view.dom.querySelector(".cm-foldGutter")!;
  const visibleMarker = (title: string) =>
    [...gutter.querySelectorAll<HTMLElement>(`[title="${title}"]`)].find(
      (marker) => marker.parentElement?.style.visibility !== "hidden",
    )!;
  const expanded = visibleMarker("Fold line");
  expect(expanded.dataset.open).toBe("true");
  const svg = expanded.querySelector("svg")!;
  expect(svg.getAttribute("width")).toBe("12");
  expect(svg.getAttribute("height")).toBe("12");
  expect(svg.getAttribute("aria-hidden")).toBe("true");
  fireEvent.click(svg.querySelector("path")!);
  expect(foldedRanges(view.state).size).toBeGreaterThan(0);
  const collapsed = visibleMarker("Unfold line");
  expect(collapsed.dataset.open).toBe("false");
  fireEvent.click(collapsed.querySelector("svg")!);
  expect(foldedRanges(view.state).size).toBe(0);
  expect(visibleMarker("Fold line").dataset.open).toBe("true");
  expect(view.state.doc.toString()).toBe(source);
  expect(queueAutoSave).not.toHaveBeenCalled();
});

it.each([EditorState.readOnly.of(true), EditorView.editable.of(false)])(
  "does not rewrite a read-only editor",
  async (extension) => {
    const { view } = await openJson('{ "answer": 42 }');
    act(() => view.dispatch({ effects: StateEffect.appendConfig.of(extension) }));
    expect(formatJsonDocument(view)).toBe(false);
    expect(minifyJsonDocument(view)).toBe(false);
    expect(view.state.doc.toString()).toBe('{ "answer": 42 }');
    expect(queueAutoSave).not.toHaveBeenCalled();
  },
);
