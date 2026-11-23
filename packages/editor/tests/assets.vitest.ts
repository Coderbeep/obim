import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, test, vi } from "vitest";
import type { EditorPasteHost } from "../src/assetHost";
import { createImageExtension, type ImageActions } from "../src/extensions/ImageExtension";
import { createPasteExtension } from "../src/extensions/PasteExtension";
import { renderTableCellMarkdown } from "../src/extensions/tableCellMarkdown";
import { obimMarkdown } from "../src/language";
import { installEditorDomPolyfills } from "./dom";

installEditorDomPolyfills();
const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) {
    const parent = view.dom.parentElement;
    view.destroy();
    parent?.remove();
  }
  vi.unstubAllGlobals();
});

function pasteImage(view: EditorView) {
  const file = new File(["png"], "map.png", { type: "image/png" });
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      types: ["Files"],
      items: [{ kind: "file", getAsFile: () => file }],
      files: [file],
      getData: () => "",
    },
  });
  view.contentDOM.dispatchEvent(event);
  return event;
}

function pasteView(host?: EditorPasteHost) {
  const view = new EditorView({
    parent: document.body.appendChild(document.createElement("div")),
    state: EditorState.create({
      doc: "Selected text",
      selection: { anchor: 0, head: 13 },
      extensions: [history(), createPasteExtension(host)],
    }),
  });
  views.push(view);
  return view;
}

test("image paste without an import service preserves selected text", async () => {
  const view = pasteView();
  expect(pasteImage(view).defaultPrevented).toBe(true);
  await Promise.resolve();
  expect(view.state.doc.toString()).toBe("Selected text");
  expect(undo(view)).toBe(false);
});

test("the supplied host lifetime cancels a completed image import", async () => {
  let generation = 0;
  let complete!: (paths: string[]) => void;
  const imported = new Promise<string[]>((resolve) => {
    complete = resolve;
  });
  const onFilesCreated = vi.fn();
  const onImageError = vi.fn();
  const view = pasteView({
    importImages: () => imported,
    generation: () => generation,
    onFilesCreated,
    onImageError,
  });
  pasteImage(view);
  generation += 1;
  complete(["attachments/map.png"]);
  await imported;
  await Promise.resolve();
  expect(view.state.doc.toString()).toBe("Selected text");
  expect(onFilesCreated).not.toHaveBeenCalled();
  expect(onImageError).not.toHaveBeenCalled();
});

test("image preview caches are separated by the supplied resource scope", async () => {
  const loads: string[] = [];
  class ResourceImage {
    naturalWidth = 40;
    naturalHeight = 30;
    onload?: () => void;
    set src(value: string) {
      loads.push(value);
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal("Image", ResourceImage);
  for (const scope of ["first", "first", "second"]) {
    const image = createImageExtension({
      owner: scope,
      overlay: { open() {}, close() {}, hotkey() {} },
      actions: {
        resolveSource: (src) => src,
        sourceUrl: (src) => `/resources/${src}`,
        cacheScope: () => scope,
        open() {},
        contextMenu() {},
      },
    });
    const view = new EditorView({
      parent: document.body.appendChild(document.createElement("div")),
      state: EditorState.create({
        doc: "\n![Map](scope-isolation.png)",
        extensions: [obimMarkdown([]), image.extension],
      }),
    });
    views.push(view);
  }
  await vi.waitFor(() => expect(loads).toHaveLength(2));
  await vi.waitFor(() => {
    for (const view of views) {
      expect(view.dom.querySelector(".cm-image-frame img")?.getAttribute("src")).toBe("/resources/scope-isolation.png");
    }
  });
});

test("table image URL conversion preserves remote-image rejection", () => {
  const sourceUrl = vi.fn((src: string) => `/resources/${src}`);
  const imageActions: ImageActions = {
    resolveSource: (src) => src,
    sourceUrl,
    open() {},
    contextMenu() {},
  };
  const dom = document.createElement("div");
  dom.innerHTML = renderTableCellMarkdown("![Map](map.png)", { imageActions });
  expect(dom.querySelector("img")?.getAttribute("src")).toBe("/resources/map.png");
  sourceUrl.mockClear();
  dom.innerHTML = renderTableCellMarkdown("![Remote](https://example.com/map.png)", { imageActions });
  expect(dom.querySelector("img")).toBeNull();
  expect(sourceUrl).not.toHaveBeenCalled();
});
