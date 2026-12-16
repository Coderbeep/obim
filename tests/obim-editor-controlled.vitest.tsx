import { redo, undo, undoDepth } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { act, cleanup, render } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { afterEach, expect, test, vi } from "vitest";
import ObimEditor from "../src/renderer/src/features/editor/ObimEditor";
import { applyNoteLinkUpdatesAtom, fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { beginWorkspaceTransition } from "../src/renderer/src/store/workspaceTransitionStore";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";

installCodeMirrorDomPolyfills();

const originalConfig = window.config;
afterEach(() => {
  cleanup();
  window.config = originalConfig;
  vi.useRealTimers();
});

function mountNote(path: string, source: string, anchor: number) {
  window.config = { ...originalConfig, getMainDirectoryPathSync: () => "/notes" };
  const store = createStore();
  const buffer = () => store.get(fileBuffersByPathAtom)[path].editorText;
  const receive = (editorText: string) =>
    store.set(fileBuffersByPathAtom, { [path]: { savedText: source, editorText } });
  receive(source);
  const { container } = render(
    <Provider store={store}>
      <ObimEditor
        fileId={path}
        filePath={path}
        paneId="test"
        isMarkdown={path.endsWith(".md")}
        isJson={path.endsWith(".json")}
        openResource={() => {}}
      />
    </Provider>,
  );
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  act(() => {
    view.dispatch({ selection: { anchor } });
  });
  const type = (value: string) =>
    act(() => {
      view.dispatch(view.state.replaceSelection(value), { userEvent: "input.type" });
    });
  return { store, view, type, buffer, receive };
}

test.each([
  ["/notes/test.txt", "", "remote\n", ""],
  ["/notes/test.md", "", "remote\n", ""],
  ["/notes/test.json", '{"right":"', '{"left":true,"right":"', '"}'],
])("an incoming buffer for %s cannot replay over newer typing", async (path, prefix, remote, suffix) => {
  const { view, type, buffer, receive } = mountNote(path, prefix + "body" + suffix, prefix.length);
  vi.useFakeTimers();
  type("x");
  expect(buffer()).toBe(prefix + "xbody" + suffix);
  act(() => {
    receive(remote + "xbody" + suffix);
  });
  type("y");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(view.state.doc.toString()).toBe(remote + "xybody" + suffix);
  expect(buffer()).toBe(view.state.doc.toString());
  expect(view.state.selection.main.head).toBe(remote.length + 2);
  act(() => {
    undo(view);
  });
  expect(buffer()).toBe(remote + "body" + suffix);
  act(() => {
    redo(view);
  });
  expect(buffer()).toBe(remote + "xybody" + suffix);
});

test.each([true, false])("accepted buffer text survives a workspace edit gate (background %s)", (background) => {
  const path = "/notes/gate.md";
  const { store, view, type, buffer } = mountNote(path, "body", 4);
  const lease = beginWorkspaceTransition(store, "Update links", background)!;
  try {
    if (background)
      act(() => {
        expect(lease.gateEdits()).toBe(true);
      });
    type("ignored");
    expect(view.state.doc.toString()).toBe("body");
    const replace = (previousContent: string, content: string) => {
      act(() => {
        store.set(applyNoteLinkUpdatesAtom, [
          { path, previousContent, content, version: { mtimeMs: 123, sizeBytes: content.length } },
        ]);
      });
      expect(buffer()).toBe(content);
    };
    replace("body", "intermediate\nbody");
    replace("intermediate\nbody", "updated\nbody");
  } finally {
    act(() => lease.release());
  }
  expect(view.state.doc.toString()).toBe("updated\nbody");
  expect(undoDepth(view.state)).toBe(0);
  expect(store.get(fileSaveStatesByPathAtom)[path]).toBeUndefined();
  type("!");
  expect(buffer()).toBe("updated\nbody!");
  act(() => {
    undo(view);
  });
  expect(buffer()).toBe("updated\nbody");
});
