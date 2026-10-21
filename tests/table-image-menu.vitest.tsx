import assert from "node:assert/strict";
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, test, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEditorImages } from "../src/renderer/src/features/editor/useEditorImages";
import { createEditorExtensions } from "../src/renderer/src/features/editor/setup";
import { contextMenuRequestAtom } from "../src/renderer/src/store/contextMenuStore";
import * as clipboard from "../src/renderer/src/features/files/imageClipboard";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";

installCodeMirrorDomPolyfills();
let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view?.dom.remove();
  view = null;
  cleanup();
  vi.restoreAllMocks();
});

test("a table image menu anchors and copies the clicked bitmap when other images precede it", async () => {
  const store = createStore();
  const { result } = renderHook(() => useEditorImages("note.md"), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  });
  const doc = "before\n\n| First | Second |\n| ----- | ------ |\n| ![One](one.png) | ![Two](two.png) |\n\nafter";
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc,
      extensions: createEditorExtensions({
        isMarkdown: true,
        noteHeader: [],
        notify: vi.fn(),
        openResource: vi.fn(),
        openExternal: vi.fn(),
        overlay: { open() {}, close() {}, hotkey() {} },
        owner: "image-menu",
        imageActions: result.current.imageActions,
      }),
    }),
  });
  view.dispatch({ selection: { anchor: doc.indexOf("First") } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  view.dispatch({ selection: { anchor: 0 } });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const images = [...view.dom.querySelectorAll<HTMLImageElement>(".tbl-cell-view img")];
  assert.equal(images.length, 2);
  Object.defineProperties(images[0], { complete: { value: false }, naturalWidth: { value: 0 } });
  Object.defineProperties(images[1], { complete: { value: true }, naturalWidth: { value: 640 } });
  const copy = vi.spyOn(clipboard, "copyRenderedImage").mockResolvedValue({ success: true });
  act(() => fireEvent.contextMenu(images[1], { clientX: 120, clientY: 80 }));
  const menu = store.get(contextMenuRequestAtom);
  assert.ok(menu);
  assert.equal(menu.anchor, images[1].closest(".tbl-cell-image-action"));
  const bitmap = menu.entries.find((entry) => entry.kind === "action" && entry.id === "image-copy-bitmap");
  assert.ok(bitmap && bitmap.kind === "action");
  assert.equal(bitmap.disabled, false);
  await bitmap.onSelect();
  assert.deepEqual(copy.mock.calls, [[images[1]]]);
});
