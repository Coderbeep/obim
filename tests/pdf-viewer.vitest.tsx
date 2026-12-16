import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { StrictMode, Suspense, startTransition } from "react";
import { createAgent } from "@ui-sdk/react/agent";
import { Provider, createStore } from "jotai";
// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pdfMocks = vi.hoisted(() => ({
  drawLayerConstructor: vi.fn(),
  drawLayerDestroy: vi.fn(),
  drawLayerSetParent: vi.fn(),
  getDocument: vi.fn(),
  render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })),
  destroy: vi.fn(() => Promise.resolve()),
}));

const fileCommands = vi.hoisted(() => ({
  openInDefaultApp: vi.fn(),
  readBinaryFile: vi.fn(),
  readTextFile: vi.fn(),
  revealInSystemFileManager: vi.fn(),
  saveFile: vi.fn(),
}));
const openNote = vi.hoisted(() => vi.fn());

const nativeShortcutMocks = vi.hoisted(() => ({
  callback: null as ((shortcut: "in" | "out" | "reset") => void) | null,
  openExternalLink: vi.fn(),
  setPdfViewerShortcutFocus: vi.fn(),
}));

vi.mock("pdfjs-dist/build/pdf.worker.min.mjs?url", () => ({ default: "pdf.worker.js" }));
vi.mock("pdfjs-dist", () => {
  class MockDrawLayer {
    private selection: HTMLDivElement | null = null;

    constructor(options: { pageIndex: number; textLayer?: Element | null }) {
      pdfMocks.drawLayerConstructor(options);
    }

    setParent(parent: HTMLElement) {
      this.selection = document.createElement("div");
      this.selection.className = "selection";
      parent.append(this.selection);
      pdfMocks.drawLayerSetParent(parent);
    }

    destroy() {
      this.selection?.remove();
      this.selection = null;
      pdfMocks.drawLayerDestroy();
    }
  }

  class MockTextLayer {
    textContentItemsStr: string[] = [];
    textDivs: HTMLElement[] = [];
    private content: MockTextContent | ReadableStream<MockTextContent>;
    private reader?: ReadableStreamDefaultReader<MockTextContent>;
    private container: HTMLElement;

    constructor({
      textContentSource,
      container,
    }: {
      textContentSource: MockTextContent | ReadableStream<MockTextContent>;
      container: HTMLElement;
    }) {
      this.content = textContentSource;
      this.container = container;
    }

    async render() {
      if (this.content instanceof ReadableStream) {
        this.reader = this.content.getReader();
        for (;;) {
          const batch = await this.reader.read();
          if (batch.done) return;
          this.append(batch.value.items);
        }
      }
      this.append(this.content.items);
    }

    private append(items: MockTextContent["items"]) {
      for (const item of items) {
        if (item.str === undefined) continue;
        const span = document.createElement("span");
        span.textContent = item.str;
        if ((item as { mockBounds?: boolean }).mockBounds) {
          span.getBoundingClientRect = () => {
            const pageElement = span.closest<HTMLElement>(".pdf-page");
            const scale = pageElement ? Number.parseFloat(pageElement.style.width) / 600 : 1;
            const left = ((item as { transform?: number[] }).transform?.[4] ?? 10) * scale;
            const top = 10 * scale;
            const width = ((item as { width?: number }).width ?? 0) * scale;
            const height = ((item as { height?: number }).height ?? 10) * scale;
            return {
              left,
              top,
              right: left + width,
              bottom: top + height,
              width,
              height,
              x: left,
              y: top,
              toJSON: () => ({}),
            };
          };
        }
        this.textContentItemsStr.push(item.str);
        this.textDivs.push(span);
        if (item.str) this.container.append(span);
      }
    }

    update() {}
    cancel() {
      void this.reader?.cancel();
    }
  }

  return {
    getDocument: pdfMocks.getDocument,
    GlobalWorkerOptions: { workerSrc: "" },
    AnnotationMode: { ENABLE_STORAGE: 3 },
    PasswordResponses: { NEED_PASSWORD: 1, INCORRECT_PASSWORD: 2 },
    OPS: { setFont: 37, showText: 44, showSpacedText: 45 },
    DrawLayer: MockDrawLayer,
    TextLayer: MockTextLayer,
  };
});
vi.mock("../src/renderer/src/features/files/workspaceFileService", () => fileCommands);
vi.mock("../src/renderer/src/features/files/useFileOpen", () => ({ useFileOpen: () => ({ open: openNote }) }));
vi.mock("../src/renderer/src/features/files/useFileCreate", () => ({
  useFileCreate: () => ({ createNewFile: vi.fn() }),
}));

import { useGlobalShortcuts } from "../src/renderer/src/app/useGlobalShortcuts";
import { saveKeyboardShortcuts } from "../src/renderer/src/shared/keyboardShortcuts";
import { activePaneIdAtom, workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { focusModeLayoutAtom, focusModePaneIdAtom } from "../src/renderer/src/store/focusModeStore";
import { captureWorkspaceViewPositions } from "../src/renderer/src/features/workspace/useWorkspaceViewPosition";
import { PDFViewer } from "../src/renderer/src/features/files/PDFViewer";
import { dispatchPdfDeepLink, parsePdfDeepLink } from "../src/renderer/src/shared/pdfDeepLink";
import * as pdfDeepLinks from "../src/renderer/src/shared/pdfDeepLink";
import { dispatchPdfReferenceHover } from "../src/renderer/src/shared/pdfReferenceHover";
import type { FileItem } from "../src/shared/file-item";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import {
  workspaceViewPositionsAtom,
  workspaceSessionViewPositionsAtom,
} from "../src/renderer/src/store/workspaceViewStateStore";
import { parseWorkspaceSessionViewPositions } from "../src/shared/workspace-session";
import { createFileWorkspaceItemKey } from "../src/shared/workspace";
import { NotificationLevel, notificationsAtom } from "../src/renderer/src/store/NotificationsStore";

const originalRangeClientRects = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
let resizeObserverCallback: ResizeObserverCallback | null = null;
let mockClientWidth = 900;

const file: Extract<FileItem, { isDirectory: false }> = {
  id: "/notes/documents/report.pdf",
  filename: "report.pdf",
  relativePath: "documents/report.pdf",
  path: "/notes/documents/report.pdf",
  isDirectory: false,
  mimeType: "application/pdf",
};

const pdfNavigation = (fragment: string) => {
  const parsed = parsePdfDeepLink(`${file.relativePath}${fragment}`);
  expect(parsed).not.toBeNull();
  return { ...parsed!, path: file.path };
};

type MockTextContent = {
  items: Array<{
    str: string;
    width: number;
    height: number;
    transform: number[];
    fontName?: string;
    dir?: string;
    hasEOL?: boolean;
    mockBounds?: boolean;
  }>;
  styles: Record<string, unknown>;
};
type MockAnnotation = {
  id: string;
  subtype: string;
  rect: number[];
  url?: string;
  dest?: string;
  titleObj?: { str: string };
};
type MockOperatorList = { fnArray: number[]; argsArray: unknown[][] };
const page = (pageNumber: number, width = 600, height = 800) => ({
  userUnit: 1,
  getViewport: ({ scale }: { scale: number }) => ({
    width: width * scale,
    height: height * scale,
    scale,
    rotation: 0,
    rawDims: { pageWidth: width, pageHeight: height, pageX: 0, pageY: 0 },
    convertToViewportPoint: (x: number, y: number) => [x * scale, (height - y) * scale],
    convertToPdfPoint: (x: number, y: number) => [x / scale, height - y / scale],
  }),
  cleanup: vi.fn(),
  getAnnotations: vi.fn<() => Promise<MockAnnotation[]>>(() => Promise.resolve([])),
  getOperatorList: vi.fn<() => Promise<MockOperatorList>>(() => Promise.resolve({ fnArray: [], argsArray: [] })),
  getTextContent: vi.fn<() => Promise<MockTextContent>>(() =>
    Promise.resolve({
      items:
        pageNumber === 1
          ? [{ str: "Quarterly revenue report", width: 120, height: 10, transform: [10, 0, 0, 10, 10, 100] }]
          : [{ str: "Appendix", width: 42, height: 10, transform: [10, 0, 0, 10, 10, 100] }],
      styles: {},
    }),
  ),
  render: pdfMocks.render,
});

const loadingTaskFor = (document: object) => ({
  promise: Promise.resolve(document),
  destroy: pdfMocks.destroy,
  onProgress: null,
  onPassword: null,
});

const openPdfSearch = async () => {
  const viewport = screen.getByLabelText(/PDF pages/);
  fireEvent.keyDown(viewport, { key: "f", ctrlKey: true });
  const searchInput = await screen.findByRole<HTMLInputElement>("searchbox", { name: "Search PDF" });
  await waitFor(() => expect(searchInput.disabled).toBe(false));
  return searchInput;
};

beforeEach(() => {
  mockClientWidth = 900;
  resizeObserverCallback = null;
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      readonly pointerId: number;
      constructor(type: string, options: PointerEventInit = {}) {
        super(type, options);
        this.pointerId = options.pointerId ?? 1;
      }
    },
  );
  window.api = {
    openExternalLink: nativeShortcutMocks.openExternalLink,
    setPdfViewerShortcutFocus: nativeShortcutMocks.setPdfViewerShortcutFocus,
    onPdfZoomShortcut: vi.fn((callback: (shortcut: "in" | "out" | "reset") => void) => {
      nativeShortcutMocks.callback = callback;
      return () => {
        if (nativeShortcutMocks.callback === callback) nativeShortcutMocks.callback = null;
      };
    }),
  } as unknown as Window["api"];
  nativeShortcutMocks.openExternalLink.mockResolvedValue({ success: true });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeObserverCallback = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => window.clearTimeout(handle));
  Object.defineProperties(HTMLElement.prototype, {
    clientWidth: { configurable: true, get: () => mockClientWidth },
    clientHeight: { configurable: true, get: () => 700 },
    scrollWidth: { configurable: true, get: () => 100_000 },
    scrollHeight: { configurable: true, get: () => 1_000_000 },
  });
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value(this: Range) {
      const textDiv = this.startContainer.parentElement;
      const textLayer = textDiv?.closest(".pdf-page-text");
      const pageElement = textDiv?.closest<HTMLElement>(".pdf-page");
      const itemIndex = textLayer && textDiv ? Array.from(textLayer.children).indexOf(textDiv) : 0;
      const scale = pageElement ? Number.parseFloat(pageElement.style.width) / 600 : 1;
      const left = (10 + this.startOffset * 8) * scale;
      const top = (10 + Math.max(0, itemIndex) * 20) * scale;
      const width = Math.max(0, (this.endOffset - this.startOffset) * 8 * scale);
      const height = 16 * scale;
      return [{ left, top, right: left + width, bottom: top + height, width, height }] as unknown as DOMRectList;
    },
  });

  const document = {
    isPureXfa: false,
    numPages: 2,
    getPage: vi.fn((pageNumber: number) => Promise.resolve(page(pageNumber))),
    getDestination: vi.fn(),
    getPageIndex: vi.fn(),
  };
  const task = {
    promise: Promise.resolve(document),
    destroy: pdfMocks.destroy,
    onProgress: null,
    onPassword: null,
  };
  pdfMocks.getDocument.mockReturnValue(task);
  fileCommands.openInDefaultApp.mockResolvedValue({ success: true });
  fileCommands.readBinaryFile.mockResolvedValue({ success: true, content: new Uint8Array([37, 80, 68, 70]) });
  fileCommands.revealInSystemFileManager.mockResolvedValue({ success: true });
  fileCommands.readTextFile.mockResolvedValue({ success: false, error: "No source note" });
  fileCommands.saveFile.mockResolvedValue({ success: true, version: { mtimeMs: 2, sizeBytes: 80 } });
  openNote.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  document.body.classList.remove("pane-resizing");
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  if (originalRangeClientRects) {
    Object.defineProperty(Range.prototype, "getClientRects", originalRangeClientRects);
  } else {
    Reflect.deleteProperty(Range.prototype, "getClientRects");
  }
  Reflect.deleteProperty(window, "api");
});

const mockPdfPageLayout = () => {
  const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    if (!this.matches(".pdf-page")) return 0;
    const previous = Array.from(this.parentElement?.children ?? []).slice(0, Number(this.dataset.pageNumber) - 1);
    return (
      16 + previous.reduce((sum, element) => sum + Number.parseFloat((element as HTMLElement).style.height) + 18, 0)
    );
  });
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return Number.parseFloat(this.style.height) || 700;
  });
  const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return Number.parseFloat(this.style.width) || 900;
  });
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const viewport = this.closest<HTMLElement>(".pdf-viewer-viewport");
    const top = this.matches(".pdf-page") ? this.offsetTop - (viewport?.scrollTop ?? 0) : 0;
    return {
      top,
      left: 0,
      right: this.offsetWidth,
      bottom: top + this.offsetHeight,
      width: this.offsetWidth,
      height: this.offsetHeight,
    } as DOMRect;
  });
  return () => {
    top.mockRestore();
    height.mockRestore();
    width.mockRestore();
    bounds.mockRestore();
  };
};

const selectPdfPassage = async (start = 0, end = 9) => {
  await waitFor(() => expect(document.querySelector(".pdf-page-text span")?.firstChild).toBeTruthy());
  const span = document.querySelector(".pdf-page-text span")!;
  const range = document.createRange();
  range.setStart(span.firstChild!, start);
  range.setEnd(span.firstChild!, end);
  fireEvent.pointerDown(span, { button: 0, clientX: 10, clientY: 10 });
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent.pointerUp(span, { button: 0, clientX: 10, clientY: 10 });
  return { span, range };
};

const savedReferenceFixture = () => {
  const { store } = embeddedReferenceFixture();
  const note = {
    ...file,
    id: "/notes/idea.md",
    path: "/notes/idea.md",
    relativePath: "idea.md",
    filename: "idea",
    mimeType: "text/markdown",
  };
  store.set(fileTreeAtom, [file, note]);
  window.api.queryPdfReferences = vi.fn().mockResolvedValue([
    {
      notePath: note.path,
      noteRelativePath: note.relativePath,
      destination: "documents/report.pdf#page=1&annotation=23R",
      label: "Finding",
      line: 1,
    },
  ]);
  fileCommands.readTextFile.mockResolvedValue({
    success: true,
    content: "[Finding](documents/report.pdf#page=1&annotation=23R)",
    version: { mtimeMs: 1, sizeBytes: 80 },
  });
  return store;
};

const embeddedReferenceFixture = (annotationPage = 1) => {
  const store = createStore();
  store.set(fileTreeAtom, [file]);
  const version = { mtimeMs: 10, sizeBytes: 256 };
  const annotation = {
    annotationId: "23R",
    page: annotationPage,
    quadPoints: [10, 790, 82, 790, 10, 774, 82, 774],
    color: "blue" as const,
    contents: "Quarterly",
  };
  const readPdfAnnotations = vi.fn().mockResolvedValue({
    success: true,
    content: new Uint8Array([37, 80, 68, 70]),
    version,
    annotations: [annotation],
  });
  const savePdfAnnotation = vi.fn().mockResolvedValue({
    success: true,
    version: { mtimeMs: 11, sizeBytes: 300 },
    annotationId: annotation.annotationId,
  });
  window.api.readPdfAnnotations = readPdfAnnotations;
  window.api.savePdfAnnotation = savePdfAnnotation;
  window.api.queryPdfReferences = vi.fn().mockResolvedValue([]);
  return { store, version, annotation, readPdfAnnotations, savePdfAnnotation };
};

describe("PDF-owned annotations", () => {
  it.each([
    "documents/report.pdf#page=2&comment=embedded-highlight",
    "documents/report.pdf#page=2&selection=0,0,0,4&color=blue",
    "/documents/report.pdf#page=2&selection=0,0,0,4&obim-scope=workspace",
    "/documents/report.pdf#page=2&annotation=23R",
    "documents/report.pdf#page=2&annotation=23R&selection=0,0,0,4",
  ])("ignores unsupported indexed PDF reference syntax: %s", async (destination) => {
    const store = createStore();
    const note = {
      ...file,
      id: "/notes/idea.md",
      path: "/notes/idea.md",
      relativePath: "idea.md",
      filename: "idea",
      mimeType: "text/markdown",
    };
    store.set(fileTreeAtom, [file, note]);
    window.api.queryPdfReferences = vi
      .fn()
      .mockResolvedValue([
        { notePath: note.path, noteRelativePath: note.relativePath, destination, label: "Old reference", line: 1 },
      ]);
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelector(".pdf-page-text span")).not.toBeNull());
    expect(parsePdfDeepLink(destination)).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("1");
    expect(document.querySelector(".pdf-reference-highlight")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open PDF highlight actions, annotation 1" })).toBeNull();
  });

  it("copies an Obsidian text-selection link without saving or reloading the PDF", async () => {
    const { store, savePdfAnnotation, readPdfAnnotations } = embeddedReferenceFixture();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await selectPdfPassage();
    expect((await screen.findByLabelText("PDF selection actions")).textContent).toBe("Copy reference");
    fireEvent.click(await screen.findByRole("button", { name: "Copy reference" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("[[documents/report.pdf#page=1&selection=0,0,0,9|report, p. 1]]"),
    );
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    expect(savePdfAnnotation).not.toHaveBeenCalled();
    expect(readPdfAnnotations).toHaveBeenCalledTimes(1);
  });

  it("opens an Obsidian annotation object-reference link on its recorded page", async () => {
    const { store } = embeddedReferenceFixture();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelector(".pdf-native-highlight")).not.toBeNull());
    act(() => dispatchPdfDeepLink(pdfNavigation(`#page=1&annotation=23R`)!));
    await waitFor(() =>
      expect(document.querySelector(".pdf-native-highlight-linked")?.getAttribute("data-annotation-id")).toBe("23R"),
    );
    expect(
      store.get(notificationsAtom).filter((notification) => notification.level === NotificationLevel.ERROR),
    ).toEqual([]);
  });

  it("recolors the existing native highlight when its passage is selected again after reload", async () => {
    const { store, version, savePdfAnnotation } = embeddedReferenceFixture();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await selectPdfPassage();
    fireEvent.click(await screen.findByRole("button", { name: "Highlight in green" }));
    await waitFor(() =>
      expect(savePdfAnnotation).toHaveBeenCalledWith(
        expect.objectContaining({
          path: file.path,
          expectedVersion: version,
          page: 1,
          annotationId: "23R",
          color: "green",
        }),
      ),
    );
    expect(savePdfAnnotation.mock.calls[0][0]).not.toHaveProperty("selection");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("shows a saved highlight's color on its checked swatch without a second action row", async () => {
    const { store, savePdfAnnotation } = embeddedReferenceFixture();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    const picker = await screen.findByLabelText("PDF reference actions");
    expect(screen.getByRole("button", { name: "blue", pressed: true })).toBeTruthy();
    expect(picker.textContent).toBe("Copy reference");
    expect(savePdfAnnotation).not.toHaveBeenCalled();
  });

  const openResizableHighlight = async () => {
    const fixture = embeddedReferenceFixture();
    const first = page(1);
    first.getTextContent.mockResolvedValue({
      items: [
        {
          str: "Quarterly revenue report",
          width: 192,
          height: 16,
          transform: [10, 0, 0, 10, 10, 100],
          mockBounds: true,
        },
      ],
      styles: {},
    });
    const setValue = vi.fn();
    first.getAnnotations.mockResolvedValue([
      { id: "23R", subtype: "Highlight", rect: [10, 774, 82, 790] },
      { id: "26R", subtype: "Ink", rect: [12, 784, 83, 800] },
    ]);
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 1,
        getPage: vi.fn().mockResolvedValue(first),
        annotationStorage: { setValue },
      }),
    );
    const viewer = (version: typeof fixture.version) => (
      <Provider store={fixture.store}>
        <PDFViewer file={{ ...file, version }} />
      </Provider>
    );
    const { rerender } = render(viewer(fixture.version));
    const notifyVersion = (version: typeof fixture.version) => rerender(viewer(version));
    const mark = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    const span = await screen.findByText("Quarterly revenue report");
    const scale = span.getBoundingClientRect().height / 16;
    mark.getBoundingClientRect = () => new DOMRect(10 * scale, 10 * scale, 72 * scale, 16 * scale);
    const point = (offset: number) => ({
      button: 0,
      pointerId: 1,
      clientX: (10 + offset * 8) * scale,
      clientY: 18 * scale,
    });
    fireEvent.pointerDown(span, point(5));
    fireEvent.pointerUp(span, point(5));
    const start = await screen.findByRole("button", { name: "Resize highlight start" });
    const end = screen.getByRole("button", { name: "Resize highlight end" });
    return { ...fixture, start, end, point, span, mark, notifyVersion, setValue, rerender };
  };

  it("a slow resize does not redraw an unrelated file sharing its object IDs", async () => {
    const { savePdfAnnotation, store, end, point, rerender } = await openResizableHighlight();
    const save = Promise.withResolvers();
    savePdfAnnotation.mockReturnValueOnce(save.promise);
    const width = () => document.querySelector<HTMLElement>(".pdf-native-highlight")?.style.width;
    const original = width();
    expect(original).toBeTruthy();
    fireEvent.pointerDown(end, point(9));
    fireEvent.pointerMove(end, point(17));
    await waitFor(() => expect(document.querySelector(".pdf-highlight-selection[data-preview]")).toBeTruthy());
    fireEvent.pointerUp(end, point(17));
    await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
    const resized = width();
    expect(resized).not.toBe(original);
    rerender(
      <Provider store={store}>
        <PDFViewer file={{ ...file, path: "/notes/b.pdf", relativePath: "b.pdf" }} />
      </Provider>,
    );
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
    const mark = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    const otherWidth = width();
    fireEvent.click(mark);
    const copy = await screen.findByRole("button", { name: "Copy reference" });
    const disabled = copy.hasAttribute("disabled");
    await act(async () =>
      save.resolve({ success: true, annotationId: "23R", version: { mtimeMs: 11, sizeBytes: 300 } }),
    );
    expect.soft(otherWidth).toEqual(original);
    expect.soft(disabled).toBe(false);
    expect(width()).toBe(original);
  });
  it("selects the whole mark on one click and commits one geometry-only update when released", async () => {
    const { savePdfAnnotation, version, end, point } = await openResizableHighlight();
    expect(screen.getByRole("button", { name: "Copy reference" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "blue", pressed: true })).toBeTruthy();
    expect(document.querySelectorAll(".pdf-highlight-selection polygon")).toHaveLength(1);
    const labels = createAgent()
      .snapshot()
      .map((entry) => entry.label);
    expect(labels).toEqual(expect.arrayContaining(["Resize highlight start", "Resize highlight end"]));
    fireEvent.pointerDown(end, point(9));
    fireEvent.pointerMove(end, point(12));
    fireEvent.pointerMove(end, point(17));
    await waitFor(() => expect(document.querySelector(".pdf-highlight-selection[data-preview]")).toBeTruthy());
    expect(savePdfAnnotation).not.toHaveBeenCalled();
    fireEvent.pointerUp(end, point(17));
    await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledTimes(1));
    expect(savePdfAnnotation).toHaveBeenCalledWith({
      path: file.path,
      expectedVersion: version,
      page: 1,
      annotationId: "23R",
      quadPoints: [10, 790, 146, 790, 10, 774, 146, 774].map((n) => expect.closeTo(n)),
    });
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
  });

  it.each(["before", "after"])(
    "holds the released range through a slow save and a watcher event %s completion",
    async (timing) => {
      const { savePdfAnnotation, readPdfAnnotations, notifyVersion, span, start, end, point, setValue } =
        await openResizableHighlight();
      const version = { mtimeMs: 11, sizeBytes: 300 };
      const save = Promise.withResolvers<{ success: true; annotationId: string; version: typeof version }>();
      savePdfAnnotation.mockReturnValueOnce(save.promise);
      await waitFor(() => expect(document.querySelector(".pdf-page-canvas canvas")).toBeTruthy());
      const canvas = document.querySelector(".pdf-page-canvas canvas");
      const viewport = screen.getByLabelText(/PDF pages/);
      viewport.scrollTop = 122;
      const points = () => document.querySelector(".pdf-highlight-selection polygon")?.getAttribute("points");
      const before = points();
      expect(setValue).toHaveBeenCalledExactlyOnceWith("23R", { noView: true });
      expect(pdfMocks.render).toHaveBeenCalledWith(expect.objectContaining({ annotationMode: 3 }));
      fireEvent.pointerDown(end, point(9));
      fireEvent.pointerMove(end, point(17));
      await waitFor(() => expect(points()).not.toBe(before));
      const released = points();
      const stable = () => {
        expect(points()).toBe(released);
        expect(start.isConnected && end.isConnected && span.isConnected).toBe(true);
        expect(document.querySelector(".pdf-page-canvas canvas")).toBe(canvas);
        expect(viewport.scrollTop).toBe(122);
        expect(pdfMocks.getDocument).toHaveBeenCalledOnce();
        expect(readPdfAnnotations).toHaveBeenCalledOnce();
      };
      fireEvent.pointerUp(end, point(17));
      await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
      stable();
      if (timing === "before") notifyVersion(version);
      stable();
      await act(async () => save.resolve({ success: true, annotationId: "23R", version }));
      if (timing === "after") notifyVersion(version);
      stable();
      expect(screen.getByRole("button", { name: "Copy reference" }).hasAttribute("disabled")).toBe(false);
      fireEvent.keyDown(start, { key: "ArrowRight" });
      await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledTimes(2));
      expect(savePdfAnnotation.mock.calls[1][0].expectedVersion).toEqual(version);
      notifyVersion({ mtimeMs: 12, sizeBytes: 301 });
      await waitFor(() => expect(readPdfAnnotations).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole("button", { name: "Resize highlight start" })).toBeNull();
    },
  );

  it("keeps the original highlight selected if a resize cannot be saved", async () => {
    const { savePdfAnnotation, start, point } = await openResizableHighlight();
    savePdfAnnotation.mockResolvedValue({ success: false, error: "The file changed." });
    const outline = () => document.querySelector(".pdf-highlight-selection polygon")?.getAttribute("points");
    const original = outline();
    fireEvent.pointerDown(start, point(0));
    fireEvent.pointerMove(start, point(3));
    await waitFor(() => expect(outline()).not.toBe(original));
    fireEvent.pointerUp(start, point(3));
    await waitFor(() => expect(outline()).toBe(original));
    expect(start.isConnected).toBe(true);
    expect(savePdfAnnotation).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "blue", pressed: true })).toBeTruthy();
  });

  it("cancels a handle drag and rejects crossed endpoints without writing", async () => {
    const { savePdfAnnotation, start, point } = await openResizableHighlight();
    fireEvent.pointerDown(start, point(0));
    fireEvent.pointerMove(start, point(5));
    await waitFor(() => expect(document.querySelector(".pdf-highlight-selection[data-preview]")).toBeTruthy());
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.pointerUp(start, point(5));
    expect(document.querySelector(".pdf-highlight-selection[data-preview]")).toBeNull();
    expect(screen.getByRole("button", { name: "Resize highlight start" })).toBe(start);
    fireEvent.pointerDown(start, point(0));
    fireEvent.pointerMove(start, point(12));
    fireEvent.pointerUp(start, point(12));
    expect(savePdfAnnotation).not.toHaveBeenCalled();
  });

  it.each([
    ["start", "ArrowRight", 18, 82],
    ["end", "ArrowLeft", 10, 74],
  ] as const)("moves only the %s boundary with the keyboard", async (edge, key, left, right) => {
    const fixture = await openResizableHighlight();
    const handle = fixture[edge];
    act(() => handle.focus());
    fireEvent.keyDown(handle, { key });
    await waitFor(() => expect(fixture.savePdfAnnotation).toHaveBeenCalledTimes(1));
    expect(fixture.savePdfAnnotation.mock.calls[0][0].quadPoints).toEqual(
      [left, 790, right, 790, left, 774, right, 774].map((n) => expect.closeTo(n)),
    );
  });

  it("uses exact PDF text-item indexes for a selection after empty text items", async () => {
    const { store, version, readPdfAnnotations, savePdfAnnotation } = embeddedReferenceFixture();
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [],
    });
    const firstPage = page(1);
    firstPage.getTextContent.mockResolvedValue({
      items: ["Alpha", "", "Beta"].map((str) => ({
        str,
        width: str.length * 6,
        height: 10,
        transform: [10, 0, 0, 10, 10, 100],
      })),
      styles: {},
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 2,
        getPage: (number: number) => Promise.resolve(number === 1 ? firstPage : page(number)),
      }),
    );
    const note = {
      ...file,
      id: "/notes/idea.md",
      path: "/notes/idea.md",
      relativePath: "idea.md",
      filename: "idea",
      mimeType: "text/markdown",
    };
    const source = "[Beta](documents/report.pdf#page=1&selection=2,0,2,4)";
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, {
      [note.path]: { savedText: source, editorText: source, version: { mtimeMs: 1, sizeBytes: source.length } },
    });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelector('[data-pdf-text-item-index="2"]')).not.toBeNull());
    await waitFor(() =>
      expect(document.querySelector(".pdf-reference-highlight")?.getAttribute("data-search-result-key")).toBe(
        "linked-reference-1-2,0,2,4",
      ),
    );
    const beta = document.querySelector('[data-pdf-text-item-index="2"]')!;
    const range = document.createRange();
    range.setStart(beta.firstChild!, 0);
    range.setEnd(beta.firstChild!, 4);
    fireEvent.pointerDown(beta, { button: 0 });
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.pointerUp(beta, { button: 0 });
    fireEvent.click(await screen.findByRole("button", { name: "Highlight in green" }));
    await waitFor(() =>
      expect(savePdfAnnotation).toHaveBeenCalledWith(
        expect.objectContaining({
          path: file.path,
          expectedVersion: version,
          page: 1,
          contents: "Beta",
          color: "green",
        }),
      ),
    );
    const savedQuadPoints = savePdfAnnotation.mock.calls[0][0].quadPoints;
    expect(savedQuadPoints).toHaveLength(8);
    expect(savedQuadPoints.every(Number.isFinite)).toBe(true);
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
  });

  it("uses the recorded page to select the correct annotation object reference", async () => {
    const { store, annotation, version, readPdfAnnotations } = embeddedReferenceFixture();
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [annotation, { ...annotation, annotationId: "24R", page: 2 }],
    });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelectorAll(".pdf-native-highlight")).toHaveLength(2));
    act(() => dispatchPdfDeepLink(pdfNavigation(`#page=2&annotation=24R`)!));
    await waitFor(() => {
      const selected = document.querySelectorAll(".pdf-native-highlight-linked");
      expect(selected).toHaveLength(1);
      expect(selected[0].closest<HTMLElement>(".pdf-page")?.dataset.pageNumber).toBe("2");
      expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("2");
    });
  });

  it("does not move an annotation link away from its recorded page", async () => {
    const { store } = embeddedReferenceFixture(2);
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelector(".pdf-native-highlight")).not.toBeNull());
    act(() => dispatchPdfDeepLink(pdfNavigation("#page=1&annotation=23R")));
    await waitFor(() => expect(store.get(notificationsAtom).at(-1)?.title).toBe("PDF highlight unavailable"));
    expect(document.querySelector(".pdf-native-highlight-linked")).toBeNull();
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("1");
  });

  it("loads an embedded highlight without a source note and copies its persistent annotation target", async () => {
    const { store, readPdfAnnotations, savePdfAnnotation } = embeddedReferenceFixture();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const highlight = await waitFor(() => {
      const element = document.querySelector<HTMLButtonElement>(".pdf-native-highlight");
      expect(element).not.toBeNull();
      return element!;
    });
    expect(readPdfAnnotations).toHaveBeenCalledWith(file.path);
    expect(fileCommands.readBinaryFile).not.toHaveBeenCalled();
    fireEvent.click(highlight);
    fireEvent.click(await screen.findByRole("button", { name: "Copy reference" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("[[documents/report.pdf#page=1&annotation=23R|report, p. 1]]"),
    );
    await waitFor(() => expect(screen.queryByLabelText("PDF reference actions")).toBeNull());
    expect(savePdfAnnotation).not.toHaveBeenCalled();
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
  });

  it("keeps saved-reference actions open when copying its link fails", async () => {
    const { store } = embeddedReferenceFixture();
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard unavailable."));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const highlight = await waitFor(() => {
      const element = document.querySelector<HTMLButtonElement>(".pdf-native-highlight");
      expect(element).not.toBeNull();
      return element!;
    });
    fireEvent.click(highlight);
    fireEvent.click(await screen.findByRole("button", { name: "Copy reference" }));
    await waitFor(() =>
      expect(
        store
          .get(notificationsAtom)
          .some(
            (notification) =>
              notification.level === NotificationLevel.ERROR &&
              notification.message?.includes("Clipboard unavailable."),
          ),
      ).toBe(true),
    );
    expect((screen.getByLabelText("Reference to copy") as HTMLInputElement).value).toBe(
      "[[documents/report.pdf#page=1&annotation=23R|report, p. 1]]",
    );
    expect(screen.getByLabelText("PDF reference actions").dataset.state).toBe("open");
    expect(screen.getByRole("button", { name: "Copy reference" })).toBeTruthy();
  });

  it("cycles overlapping highlights smallest first and keeps actions on the selected mark", async () => {
    const { store, annotation, version, readPdfAnnotations, savePdfAnnotation } = embeddedReferenceFixture();
    const note = {
      ...file,
      path: "/notes/idea.md",
      id: "/notes/idea.md",
      relativePath: "idea.md",
      mimeType: "text/markdown",
    };
    store.set(fileTreeAtom, [file, note]);
    window.api.queryPdfReferences = vi.fn().mockResolvedValue([
      {
        notePath: note.path,
        noteRelativePath: note.relativePath,
        label: "Idea",
        line: 1,
        destination: "documents/report.pdf#page=1&annotation=23R",
      },
    ]);
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [
        annotation,
        {
          ...annotation,
          annotationId: "24R",
          color: "red",
          contents: "or",
          quadPoints: [26, 790, 66, 790, 26, 774, 66, 774],
        },
      ],
    });
    const user = userEvent.setup();
    render(
      <Provider store={store}>
        <PDFViewer file={file} initialViewState={{ scale: 1, zoomMode: "custom" }} />
      </Provider>,
    );
    const first = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    const second = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 2" });
    first.getBoundingClientRect = () => new DOMRect(10, 10, 72, 16);
    second.getBoundingClientRect = () => new DOMRect(26, 10, 40, 16);
    const span = await screen.findByText("Quarterly revenue report");
    const click = (clientX: number, detail = 1) => {
      const point = { button: 0, pointerId: 1, clientX, clientY: 18, detail };
      fireEvent.pointerDown(span, point);
      fireEvent.mouseDown(span, point);
      fireEvent.pointerUp(span, point);
      fireEvent.click(span, point);
      if (detail === 2) fireEvent.doubleClick(span, point);
    };
    window.getSelection()!.removeAllRanges();
    click(44);
    const picker = await screen.findByLabelText("PDF reference actions");
    expect(picker.textContent).toBe("Copy reference1 of 2");
    expect(screen.getByRole("button", { name: "red", pressed: true })).toBeTruthy();
    const outline = () => document.querySelector(".pdf-highlight-selection polygon")?.getAttribute("points");
    const smaller = outline();
    expect(smaller).toBeTruthy();
    click(44, 2);
    expect(screen.getByText("2 of 2")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open idea" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "blue", pressed: true })).toBeTruthy();
    expect(outline()).not.toBe(smaller);
    click(44);
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(outline()).toBe(smaller);
    expect(screen.queryByRole("button", { name: "Open idea" })).toBeNull();
    const prev = screen.getByRole("button", { name: "Previous overlapping highlight" });
    const next = screen.getByRole("button", { name: "Next overlapping highlight" });
    expect(
      createAgent()
        .snapshot()
        .map((entry) => entry.label),
    ).toEqual(expect.arrayContaining(["Previous overlapping highlight", "Next overlapping highlight"]));
    prev.focus();
    await user.keyboard("{Enter}");
    expect(screen.getByText("2 of 2")).toBeTruthy();
    fireEvent.click(next);
    expect(screen.getByText("1 of 2")).toBeTruthy();
    click(15);
    expect(screen.queryByRole("button", { name: "Next overlapping highlight" })).toBeNull();
    expect(screen.getByRole("button", { name: "blue", pressed: true })).toBeTruthy();
    click(44);
    expect(screen.getByText("1 of 2")).toBeTruthy();
    expect(savePdfAnnotation).not.toHaveBeenCalled();
    savePdfAnnotation.mockResolvedValue({
      success: true,
      annotationId: "24R",
      version: { mtimeMs: 11, sizeBytes: 300 },
    });
    fireEvent.click(screen.getByRole("button", { name: "green" }));
    await screen.findByRole("button", { name: "green", pressed: true });
    expect(savePdfAnnotation).toHaveBeenCalledWith(expect.objectContaining({ annotationId: "24R", color: "green" }));
    expect(screen.getByText("1 of 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next overlapping highlight" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous overlapping highlight" }));
    expect(screen.getByRole("button", { name: "green", pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    expect(await navigator.clipboard.readText()).toContain("annotation=24R");
  });

  it("switches saved annotations through a complete click on the underlying PDF text", async () => {
    const { store, annotation, version, readPdfAnnotations } = embeddedReferenceFixture();
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [annotation, { ...annotation, annotationId: "24R", color: "red" }],
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelectorAll(".pdf-native-highlight")).toHaveLength(2));
    const first = document.querySelector<HTMLButtonElement>('.pdf-native-highlight[data-annotation-id="23R"]')!;
    const second = document.querySelector<HTMLButtonElement>('.pdf-native-highlight[data-annotation-id="24R"]')!;
    Object.defineProperty(first, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 10, top: 10, right: 100, bottom: 30, width: 90, height: 20 }) as DOMRect,
    });
    Object.defineProperty(second, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 120, top: 10, right: 210, bottom: 30, width: 90, height: 20 }) as DOMRect,
    });
    fireEvent.click(first);
    await screen.findByLabelText("PDF reference actions");
    // Radix installs its outside-pointer listener after the opening event finishes.
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    const span = document.querySelector(".pdf-page-text span")!;
    window.getSelection()!.removeAllRanges();
    fireEvent.pointerDown(span, { button: 0, clientX: 150, clientY: 20 });
    fireEvent.pointerUp(span, { button: 0, clientX: 150, clientY: 20 });
    fireEvent.click(span, { button: 0, clientX: 150, clientY: 20 });
    await waitFor(() => expect(screen.getByLabelText("PDF reference actions").dataset.state).toBe("open"));
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("annotation=24R")));
  });

  it("recolors the PDF with its loaded version and leaves source Markdown unchanged", async () => {
    const { store, version, savePdfAnnotation } = embeddedReferenceFixture();
    const note = {
      ...file,
      id: "/notes/idea.md",
      path: "/notes/idea.md",
      relativePath: "idea.md",
      filename: "idea",
      mimeType: "text/markdown",
    };
    const source = "[Finding](documents/report.pdf#page=1&annotation=23R)";
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, {
      [note.path]: { savedText: source, editorText: source, version: { mtimeMs: 1, sizeBytes: source.length } },
    });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const highlight = await waitFor(() => {
      const element = document.querySelector<HTMLButtonElement>(".pdf-native-highlight");
      expect(element).not.toBeNull();
      return element!;
    });
    fireEvent.click(highlight);
    fireEvent.click(await screen.findByRole("button", { name: "red" }));
    await waitFor(() =>
      expect(savePdfAnnotation).toHaveBeenCalledWith(
        expect.objectContaining({
          path: file.path,
          expectedVersion: version,
          page: 1,
          annotationId: "23R",
          color: "red",
        }),
      ),
    );
    expect(store.get(fileBuffersByPathAtom)[note.path].editorText).toBe(source);
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
    expect(fileCommands.readTextFile).not.toHaveBeenCalled();
  });

  it("keeps the PDF highlight when its last Markdown reference is removed", async () => {
    const { store, savePdfAnnotation } = embeddedReferenceFixture();
    const note = {
      ...file,
      id: "/notes/idea.md",
      path: "/notes/idea.md",
      relativePath: "idea.md",
      filename: "idea",
      mimeType: "text/markdown",
    };
    const source = "[Finding](documents/report.pdf#page=1&annotation=23R)";
    const version = { mtimeMs: 1, sizeBytes: source.length };
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, { [note.path]: { savedText: source, editorText: source, version } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelectorAll(".pdf-native-highlight")).toHaveLength(1));
    fireEvent.click(document.querySelector<HTMLButtonElement>(".pdf-native-highlight")!);
    await screen.findByRole("button", { name: "Open idea" });
    act(() =>
      store.set(fileBuffersByPathAtom, {
        [note.path]: { savedText: source, editorText: "A note without a reference.", version },
      }),
    );
    await waitFor(() => expect(screen.queryByRole("button", { name: "Open idea" })).toBeNull());
    await waitFor(() => expect(document.querySelectorAll(".pdf-native-highlight")).toHaveLength(1));
    expect(savePdfAnnotation).not.toHaveBeenCalled();
  });

  it("saves a newly selected highlight without changing the clipboard", async () => {
    const { store, version, readPdfAnnotations, savePdfAnnotation } = embeddedReferenceFixture();
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [],
    });
    savePdfAnnotation.mockResolvedValue({
      success: true,
      version: { mtimeMs: 11, sizeBytes: 300 },
      annotationId: "25R",
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await selectPdfPassage();
    fireEvent.click(await screen.findByRole("button", { name: "Highlight in green" }));
    await waitFor(() =>
      expect(savePdfAnnotation).toHaveBeenCalledWith(
        expect.objectContaining({
          path: file.path,
          expectedVersion: version,
          page: 1,
          color: "green",
          quadPoints: expect.arrayContaining([10, 790]),
        }),
      ),
    );
    expect(writeText).not.toHaveBeenCalled();
  });

  it("keeps the saved color and copies only the committed annotation without reloading on save or watcher echo", async () => {
    const { store, version, annotation, readPdfAnnotations, savePdfAnnotation } = embeddedReferenceFixture();
    const savedVersion = { mtimeMs: 11, sizeBytes: 300 };
    const content = new Uint8Array([37, 80, 68, 70]);
    readPdfAnnotations.mockResolvedValueOnce({ success: true, content, version, annotations: [] }).mockResolvedValue({
      success: true,
      content,
      version: savedVersion,
      annotations: [{ ...annotation, annotationId: "25R", color: "green" }],
    });
    savePdfAnnotation.mockResolvedValue({ success: true, version: savedVersion, annotationId: "25R" });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const viewer = (v: typeof version) => (
      <Provider store={store}>
        <PDFViewer file={{ ...file, version: v }} />
      </Provider>
    );
    const { rerender } = render(viewer(version));
    await selectPdfPassage();
    fireEvent.click(await screen.findByRole("button", { name: "Highlight in green" }));
    await screen.findByRole("button", { name: "green", pressed: true });
    expect(readPdfAnnotations).toHaveBeenCalledTimes(1);
    rerender(viewer(savedVersion));
    expect(readPdfAnnotations).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "green" }).getAttribute("aria-pressed")).toBe("true");
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("[[documents/report.pdf#page=1&annotation=25R|report, p. 1]]"),
    );
    await waitFor(() => expect(screen.queryByLabelText("PDF reference actions")).toBeNull());
    expect(savePdfAnnotation).toHaveBeenCalledOnce();
  });

  it("copies a reference from Highlights without opening the picker or rewriting the PDF", async () => {
    const { store, savePdfAnnotation } = embeddedReferenceFixture();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    fireEvent.click(screen.getByRole("button", { name: "Highlights" }));
    fireEvent.click(await screen.findByRole("button", { name: "Copy reference to Quarterly on page 1" }));
    expect(writeText).toHaveBeenCalledWith("[[documents/report.pdf#page=1&annotation=23R|report, p. 1]]");
    expect(savePdfAnnotation).not.toHaveBeenCalled();
  });

  it("copies a page link when a direct dictionary has no recoverable text", async () => {
    const { store, annotation, readPdfAnnotations, savePdfAnnotation, version } = embeddedReferenceFixture();
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [{ ...annotation, annotationId: "pdfobj:page:1:0" }],
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    await waitFor(() => expect(store.get(notificationsAtom).at(-1)?.title).toBe("Page link copied"));
    expect(writeText).toHaveBeenCalledWith("[[documents/report.pdf#page=1|report, p. 1]]");
    expect(savePdfAnnotation).not.toHaveBeenCalled();
  });

  it("does not copy a new reference when saving the PDF fails", async () => {
    const { store, version, readPdfAnnotations, savePdfAnnotation } = embeddedReferenceFixture();
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [],
    });
    savePdfAnnotation.mockResolvedValue({ success: false, error: "The PDF changed in another editor." });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await selectPdfPassage();
    fireEvent.click(await screen.findByRole("button", { name: "Highlight in yellow" }));
    await waitFor(() =>
      expect(
        store
          .get(notificationsAtom)
          .some(
            (notification) =>
              notification.level === NotificationLevel.ERROR &&
              notification.message?.includes("The PDF changed in another editor."),
          ),
      ).toBe(true),
    );
    expect(savePdfAnnotation).toHaveBeenCalledOnce();
    expect(writeText).not.toHaveBeenCalled();
    expect(document.querySelector(".pdf-native-highlight")).toBeNull();
  });

  it("displays a newly saved PDF highlight without reloading when the clipboard is unavailable", async () => {
    const { store, version, annotation, readPdfAnnotations, savePdfAnnotation } = embeddedReferenceFixture();
    readPdfAnnotations
      .mockResolvedValueOnce({ success: true, content: new Uint8Array([37, 80, 68, 70]), version, annotations: [] })
      .mockResolvedValue({
        success: true,
        content: new Uint8Array([37, 80, 68, 70]),
        version: { mtimeMs: 11, sizeBytes: 300 },
        annotations: [{ ...annotation, annotationId: "25R", color: "green" }],
      });
    savePdfAnnotation.mockResolvedValue({
      success: true,
      version: { mtimeMs: 11, sizeBytes: 300 },
      annotationId: "25R",
    });
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard unavailable."));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await selectPdfPassage();
    fireEvent.click(await screen.findByRole("button", { name: "Highlight in green" }));
    expect(writeText).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.querySelector('.pdf-native-highlight[data-annotation-id="25R"]')).not.toBeNull(),
    );
    expect(readPdfAnnotations).toHaveBeenCalledTimes(1);
    expect(savePdfAnnotation).toHaveBeenCalledOnce();
  });
});

describe("PDFViewer", () => {
  it("restores serialized restart zoom and within-page anchor, clamping a shortened PDF", async () => {
    const resetLayout = mockPdfPageLayout();
    const store = createStore();
    const key = createFileWorkspaceItemKey(file.path);
    store.set(workspaceTabsByIdAtom, { a: createEditorTab("a", key) });
    const stored = {
      [key]: {
        kind: "pdf",
        page: 37,
        scale: 2,
        zoomMode: "custom",
        spreadMode: "none",
        anchor: { pageNumber: 37, pageX: 0.5, pageY: 0.6, localX: 450, localY: 350 },
      },
    };
    store.set(workspaceSessionViewPositionsAtom, {
      a: parseWorkspaceSessionViewPositions(JSON.parse(JSON.stringify(stored)), [key])!,
    });
    try {
      render(
        <Provider store={store}>
          <PDFViewer tabId="a" file={file} />
        </Provider>,
      );
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.height).toBe("1600px"));
      await waitFor(() =>
        expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("2"),
      );
      const lastPage = document.querySelector<HTMLElement>('[data-page-number="2"]')!;
      await waitFor(() =>
        expect((screen.getByLabelText(/PDF pages/) as HTMLElement).scrollTop).toBeCloseTo(
          lastPage.offsetTop + 1600 * 0.6 - 350,
        ),
      );
    } finally {
      cleanup();
      resetLayout();
    }
  });
  it("restores each PDF tab's page, within-page position and zoom independently", async () => {
    const resetLayout = mockPdfPageLayout();
    const store = createStore();
    const key = createFileWorkspaceItemKey(file.path);
    store.set(workspaceTabsByIdAtom, { a: createEditorTab("a", key), b: createEditorTab("b", key) });
    const content = (tabId: string, scale?: number) => (
      <Provider store={store}>
        <PDFViewer
          key={tabId}
          tabId={tabId}
          file={file}
          initialViewState={scale ? { scale, zoomMode: "custom" } : undefined}
        />
      </Provider>
    );
    try {
      const { rerender } = render(content("a", 2));
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.height).toBe("1600px"));
      // Navigation establishes that initial restoration has completed.
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
      const scrollA = document.querySelector<HTMLElement>('[data-page-number="2"]')!.offsetTop + 200;
      viewport.scrollTop = scrollA;
      fireEvent.scroll(viewport);
      expect(viewport.hasAttribute("data-scrollbar-active")).toBe(true);
      rerender(content("b", 1));
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.height).toBe("800px"));
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      const scrollB = document.querySelector<HTMLElement>('[data-page-number="2"]')!.offsetTop + 50;
      (screen.getByLabelText(/PDF pages/) as HTMLElement).scrollTop = scrollB;
      rerender(content("a"));
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.height).toBe("1600px"));
      await waitFor(() =>
        expect((screen.getByLabelText(/PDF pages/) as HTMLElement).scrollTop).toBeCloseTo(scrollA, 4),
      );
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2");
      rerender(content("b"));
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.height).toBe("800px"));
      await waitFor(() =>
        expect((screen.getByLabelText(/PDF pages/) as HTMLElement).scrollTop).toBeCloseTo(scrollB, 4),
      );
    } finally {
      cleanup();
      resetLayout();
    }
  });

  it("lets an explicit PDF link override a tab's saved reading position", async () => {
    const resetLayout = mockPdfPageLayout();
    const store = createStore();
    const key = createFileWorkspaceItemKey(file.path);
    store.set(workspaceTabsByIdAtom, { a: createEditorTab("a", key) });
    store.set(workspaceViewPositionsAtom, {
      a: {
        [key]: {
          kind: "pdf",
          page: 2,
          anchor: { pageNumber: 2, pageX: 0.5, pageY: 0.5, localX: 450, localY: 350 },
          scale: 1,
          zoomMode: "custom",
          spreadMode: "none",
        },
      },
    });
    dispatchPdfDeepLink({ path: file.path, readerId: "reader-a", page: 1 });
    try {
      render(
        <Provider store={store}>
          <PDFViewer tabId="a" readerId="reader-a" file={file} />
        </Provider>,
      );
      await waitFor(() =>
        expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("1"),
      );
      await waitFor(() => expect((screen.getByLabelText(/PDF pages/) as HTMLElement).scrollTop).toBe(0));
    } finally {
      cleanup();
      resetLayout();
    }
  });

  it("preserves the viewport anchor when changed PDF bytes reload the same file", async () => {
    const resetLayout = mockPdfPageLayout();
    pdfMocks.getDocument.mockImplementation(() =>
      loadingTaskFor({ numPages: 30, getPage: (number: number) => Promise.resolve(page(number)) }),
    );
    const view = { scale: 0.25, zoomMode: "custom" as const, spreadMode: "none" as const };
    try {
      const { rerender } = render(<PDFViewer file={file} initialViewState={view} />);
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.height).toBe("200px"));
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 20));
      });
      const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
      const targetScroll = 16 + 12 * 218 + 30;
      viewport.scrollTop = targetScroll;
      fireEvent.scroll(viewport);
      await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 20));
      });
      rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 200 } }} initialViewState={view} />);
      await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect((screen.getByLabelText(/PDF pages/) as HTMLElement).scrollTop).toBeCloseTo(targetScroll, 4),
      );
    } finally {
      resetLayout();
    }
  });
  it("keeps the same page canvas and search visible until a refreshed page finishes painting", async () => {
    const resetLayout = mockPdfPageLayout();
    try {
      const view = { scale: 1, zoomMode: "custom" as const };
      const { rerender } = render(<PDFViewer file={file} initialViewState={view} />);
      await waitFor(() => expect(document.querySelector(".pdf-page-canvas canvas")).toBeTruthy());
      const originalPage = document.querySelector(".pdf-page")!;
      const originalCanvas = originalPage.querySelector("canvas")!;
      const search = await openPdfSearch();
      fireEvent.change(search, { target: { value: "revenue" } });
      await screen.findByText("1 / 1");
      await waitFor(() => expect(document.querySelector(".pdf-search-highlight-active")).toBeTruthy());
      const viewport = screen.getByLabelText(/PDF pages/);
      viewport.scrollTop = 123;

      let finishRead!: (value: { success: true; content: Uint8Array }) => void;
      fileCommands.readBinaryFile.mockReturnValueOnce(
        new Promise((resolve) => {
          finishRead = resolve;
        }),
      );
      let finishPaint!: () => void;
      const paint = new Promise<void>((resolve) => {
        finishPaint = resolve;
      });
      const nextPage = { ...page(1), render: vi.fn(() => ({ promise: paint, cancel: vi.fn() })) };
      pdfMocks.getDocument.mockReturnValue(
        loadingTaskFor({ numPages: 2, getPage: (n: number) => Promise.resolve(n === 1 ? nextPage : page(n)) }),
      );
      rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 200 } }} initialViewState={view} />);

      expect(document.querySelector(".pdf-page")).toBe(originalPage);
      expect(originalCanvas.isConnected).toBe(true);
      expect(screen.queryByText("Opening PDF…")).toBeNull();
      expect(screen.getByRole<HTMLInputElement>("searchbox", { name: "Search PDF" }).value).toBe("revenue");
      expect(pdfMocks.destroy).not.toHaveBeenCalled();
      await act(async () => finishRead({ success: true, content: new Uint8Array([37, 80, 68, 70, 2]) }));
      await waitFor(() => expect(nextPage.render).toHaveBeenCalled());
      expect(originalCanvas.isConnected).toBe(true);
      expect(screen.queryByText("Rendering page 1…")).toBeNull();
      await act(async () => finishPaint());
      await waitFor(() => expect(originalCanvas.isConnected).toBe(false));
      expect(document.querySelector(".pdf-page")).toBe(originalPage);
      expect(originalPage.querySelector("canvas")).toBeTruthy();
      expect(viewport.scrollTop).toBe(123);
      expect((originalPage as HTMLElement).style.width).toBe("600px");
      expect(screen.getByRole<HTMLInputElement>("searchbox", { name: "Search PDF" }).value).toBe("revenue");
    } finally {
      resetLayout();
    }
  });

  it("retains readable pages after refresh failure and retries without blanking them", async () => {
    const { rerender } = render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector(".pdf-page-canvas canvas")).toBeTruthy());
    const canvas = document.querySelector(".pdf-page-canvas canvas")!;
    fileCommands.readBinaryFile.mockResolvedValueOnce({ success: false, error: "Read failed" });
    rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 200 } }} />);
    await screen.findByText("Read failed");
    expect(canvas.isConnected).toBe(true);
    expect(screen.queryByText("Opening PDF…")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry refresh" }));
    await waitFor(() => expect(fileCommands.readBinaryFile).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.queryByText("Read failed")).toBeNull());
    expect(document.querySelector(".pdf-page-canvas canvas")).toBeTruthy();
  });

  it("does not retain a previous file's page while a different file loads", async () => {
    const { rerender } = render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector(".pdf-page-canvas canvas")).toBeTruthy());
    const canvas = document.querySelector(".pdf-page-canvas canvas")!;
    fileCommands.readBinaryFile.mockReturnValueOnce(new Promise(() => undefined));
    rerender(<PDFViewer file={{ ...file, path: "/notes/other.pdf", filename: "other.pdf" }} />);
    await screen.findByText("Opening PDF…");
    expect(canvas.isConnected).toBe(false);
    expect(pdfMocks.destroy).toHaveBeenCalled();
  });

  it("cancels superseded refreshes and releases each document task exactly once", async () => {
    const firstDestroy = vi.fn(),
      pendingDestroy = vi.fn(),
      lastDestroy = vi.fn();
    const doc = { numPages: 1, getPage: (n: number) => Promise.resolve(page(n)) };
    pdfMocks.getDocument.mockReturnValueOnce({ ...loadingTaskFor(doc), destroy: firstDestroy });
    const { rerender, unmount } = render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector("canvas")).toBeTruthy());
    let finishOld!: (value: typeof doc) => void;
    pdfMocks.getDocument.mockReturnValueOnce({
      ...loadingTaskFor(doc),
      promise: new Promise((resolve) => {
        finishOld = resolve;
      }),
      destroy: pendingDestroy,
    });
    rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 200 } }} />);
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
    expect(firstDestroy).not.toHaveBeenCalled();
    const latestPage = { ...page(1), render: vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() })) };
    pdfMocks.getDocument.mockReturnValueOnce({
      ...loadingTaskFor({ ...doc, getPage: () => Promise.resolve(latestPage) }),
      destroy: lastDestroy,
    });
    rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 3, sizeBytes: 201 } }} />);
    await waitFor(() => expect(latestPage.render).toHaveBeenCalled());
    const canvas = document.querySelector("canvas");
    await act(async () => finishOld(doc));
    expect(document.querySelector("canvas")).toBe(canvas);
    expect(pendingDestroy).toHaveBeenCalledTimes(1);
    expect(firstDestroy).toHaveBeenCalledTimes(1);
    expect(lastDestroy).not.toHaveBeenCalled();
    unmount();
    expect(lastDestroy).toHaveBeenCalledTimes(1);
  });

  it("preserves the selected search occurrence while the refreshed document is reindexed", async () => {
    const doc = { numPages: 3, getPage: (n: number) => Promise.resolve(page(n)) };
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor(doc));
    const { rerender } = render(<PDFViewer file={file} />);
    const search = await openPdfSearch();
    fireEvent.change(search, { target: { value: "Appendix" } });
    await screen.findByText("1 / 2");
    fireEvent.keyDown(search, { key: "Enter" });
    await screen.findByText("2 / 2");
    let finishText!: (value: Awaited<ReturnType<ReturnType<typeof page>["getTextContent"]>>) => void;
    const text = new Promise<Awaited<ReturnType<ReturnType<typeof page>["getTextContent"]>>>((resolve) => {
      finishText = resolve;
    });
    pdfMocks.getDocument.mockReturnValueOnce(
      loadingTaskFor({
        ...doc,
        getPage: (n: number) => Promise.resolve(n === 3 ? { ...page(n), getTextContent: () => text } : page(n)),
      }),
    );
    rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 200 } }} />);
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
    expect(screen.getByText("2 / 2")).toBeTruthy();
    await act(async () => finishText(await page(3).getTextContent()));
    expect(screen.getByText("2 / 2")).toBeTruthy();
  });

  it("keeps the previous page visible while a background refresh requests a password", async () => {
    const { rerender } = render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector("canvas")).toBeTruthy());
    const canvas = document.querySelector("canvas")!;
    const doc = { numPages: 1, getPage: (n: number) => Promise.resolve(page(n)) };
    let finish!: (document: typeof doc) => void;
    const task = {
      ...loadingTaskFor(doc),
      promise: new Promise((resolve) => {
        finish = resolve;
      }),
      onPassword: null as null | ((callback: (password: string | Error) => void, reason: number) => void),
    };
    pdfMocks.getDocument.mockReturnValueOnce(task);
    rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 200 } }} />);
    await waitFor(() => expect(task.onPassword).toBeTypeOf("function"));
    const unlock = vi.fn((password: string | Error) => {
      if (password === "test password") finish(doc);
    });
    await act(async () => task.onPassword!(unlock, 1));
    expect(canvas.isConnected).toBe(true);
    fireEvent.change(screen.getByLabelText("PDF password"), { target: { value: "test password" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlock PDF" }));
    await waitFor(() => expect(screen.queryByLabelText("PDF password")).toBeNull());
    expect(unlock).toHaveBeenCalledWith("test password");
    expect(document.querySelector("canvas")).toBeTruthy();
  });
  it("lets a new page destination override a page whose geometry is still loading", async () => {
    const resetLayout = mockPdfPageLayout();
    let finishPage!: (value: ReturnType<typeof page>) => void;
    const delayed = new Promise<ReturnType<typeof page>>((resolve) => {
      finishPage = resolve;
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        numPages: 20,
        getPage: (number: number) => (number === 13 ? delayed : Promise.resolve(page(number))),
      }),
    );
    try {
      render(<PDFViewer file={file} initialPage={13} initialViewState={{ scale: 1, zoomMode: "custom" }} />);
      await waitFor(() => expect(document.querySelector('[data-page-number="14"]')).not.toBeNull());
      act(() => dispatchPdfDeepLink({ path: file.path, page: 14 }));
      await waitFor(() => expect(screen.queryByText("Opening the linked page…")).toBeNull());
      await act(async () => finishPage(page(13)));
      const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
      await waitFor(() => expect(viewport.scrollTop).toBeCloseTo(13 * 818));
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("14");
    } finally {
      cleanup();
      resetLayout();
    }
  });

  it("delivers a queued destination to only the chosen reader after mounting and consumes it once", async () => {
    dispatchPdfDeepLink({ path: file.path, page: 2, readerId: "embedded-reader" });
    const { rerender } = render(
      <>
        <PDFViewer file={file} readerId="other-reader" />
        <PDFViewer file={file} readerId="embedded-reader" />
      </>,
    );
    const inputs = await screen.findAllByRole<HTMLInputElement>("textbox", { name: "Page number" });
    await waitFor(() => expect(inputs.map((input) => input.value)).toEqual(["1", "2"]));
    fireEvent.change(inputs[1], { target: { value: "1" } });
    fireEvent.keyDown(inputs[1], { key: "Enter" });
    rerender(
      <>
        <PDFViewer file={{ ...file }} readerId="other-reader" />
        <PDFViewer file={{ ...file }} readerId="embedded-reader" />
      </>,
    );
    await act(async () => new Promise((resolve) => window.setTimeout(resolve, 20)));
    expect(inputs.map((input) => input.value)).toEqual(["1", "1"]);
  });

  it("zooms a dense annotation page without allocating a viewport for each mark", async () => {
    const { store, annotation, version, readPdfAnnotations } = embeddedReferenceFixture();
    const loadedPage = page(1);
    const getViewport = vi.fn(loadedPage.getViewport);
    loadedPage.getViewport = getViewport;
    const annotations = Array.from({ length: 100 }, (_, index) => ({
      ...annotation,
      annotationId: `${index + 1}R`,
      quadPoints: annotation.quadPoints.map((value, coordinate) => (coordinate % 2 ? value - index : value)),
    }));
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations,
    });
    pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor({ numPages: 1, getPage: async () => loadedPage }));
    render(
      <Provider store={store}>
        <PDFViewer file={file} initialViewState={{ scale: 1, zoomMode: "custom" }} />
      </Provider>,
    );
    await screen.findByText("Quarterly revenue report");
    const marks = () => document.querySelectorAll<HTMLElement>(".pdf-native-highlight");
    await waitFor(() => expect(marks()).toHaveLength(annotations.length));
    await act(async () => {});
    expect(getViewport.mock.calls.length).toBeLessThan(annotations.length);
    const width = Number.parseFloat(marks()[0].style.width);
    getViewport.mockClear();
    fireEvent.wheel(screen.getByLabelText(/PDF pages/), { deltaY: -150, ctrlKey: true });
    await waitFor(() => expect(Number.parseFloat(marks()[0].style.width)).toBeGreaterThan(width));
    await act(async () => {});
    expect(marks()).toHaveLength(annotations.length);
    expect(marks()[99].dataset.annotationId).toBe("100R");
    expect(getViewport.mock.calls.length).toBeLessThan(annotations.length);
  });

  it("keeps a pre-mount request through a replayed effect setup", async () => {
    dispatchPdfDeepLink({ path: file.path, page: 2 });
    render(
      <StrictMode>
        <PDFViewer file={file} />
      </StrictMode>,
    );
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );
  });

  it("retains a pending claim after StrictMode replay and finishes it after real dismissal", async () => {
    pdfMocks.getDocument.mockReturnValue({ ...loadingTaskFor({}), promise: new Promise(() => {}) });
    const request = dispatchPdfDeepLink({ path: file.path, page: 2 });
    const claims = vi.spyOn(pdfDeepLinks, "claimPdfDeepLink");
    try {
      const { unmount } = render(
        <StrictMode>
          <PDFViewer file={file} />
        </StrictMode>,
      );
      await act(async () => {});
      const owner = claims.mock.calls.at(-1)?.[2];
      expect(owner).toBeDefined();
      expect(pdfDeepLinks.claimPdfDeepLink(file.path, undefined, owner!)).toEqual(request);
      unmount();
      await act(async () => {});
      expect(pdfDeepLinks.claimPdfDeepLink(file.path, undefined, owner!)).toBeNull();
    } finally {
      claims.mockRestore();
    }
  });

  it("waits for the PDF document promise before applying a queued destination", async () => {
    let finishDocument!: (value: object) => void;
    pdfMocks.getDocument.mockReturnValue({
      ...loadingTaskFor({}),
      promise: new Promise((resolve) => {
        finishDocument = resolve;
      }),
    });
    render(<PDFViewer file={file} initialPage={1} />);
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledOnce());
    act(() => dispatchPdfDeepLink({ path: file.path, page: 2 }));
    await act(async () => finishDocument({ numPages: 2, getPage: (number: number) => Promise.resolve(page(number)) }));
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );
  });

  it("waits for a requested page and lets a newer destination supersede the delayed result", async () => {
    let finishPage!: (value: ReturnType<typeof page>) => void;
    const pendingPage = new Promise<ReturnType<typeof page>>((resolve) => {
      finishPage = resolve;
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        numPages: 2,
        getPage: (number: number) => (number === 2 ? pendingPage : Promise.resolve(page(number))),
      }),
    );
    render(<PDFViewer file={file} />);
    act(() => dispatchPdfDeepLink({ path: file.path, page: 2 }));
    await screen.findByLabelText("Page 1");
    await screen.findByText("Opening the linked page…");
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("1");
    act(() => dispatchPdfDeepLink({ path: file.path, page: 1 }));
    await waitFor(() => expect(screen.queryByText("Opening the linked page…")).toBeNull());
    await act(async () => finishPage(page(2)));
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("1");
  });

  it("retains a destination through failed document loading and retry, then clamps to known bounds", async () => {
    fileCommands.readBinaryFile.mockResolvedValueOnce({ success: false, error: "Read failed" });
    dispatchPdfDeepLink({ path: file.path, page: 99 });
    render(<PDFViewer file={file} />);
    await screen.findByText("Read failed");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );
  });

  it("offers a retry when the destination page fails and finishes after its page becomes available", async () => {
    let readable = false;
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        numPages: 2,
        getPage: (number: number) =>
          number === 2 && !readable ? Promise.reject(new Error("Page unavailable")) : Promise.resolve(page(number)),
      }),
    );
    render(<PDFViewer file={file} />);
    act(() => dispatchPdfDeepLink({ path: file.path, page: 2 }));
    await screen.findByText(/The linked page could not be opened/);
    readable = true;
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry link" }));
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );
    await waitFor(() => expect(screen.queryByText(/The linked page could not be opened/)).toBeNull());
  });

  it("does not deliver an old document's pending link after switching PDFs", async () => {
    let finish!: (value: unknown) => void;
    fileCommands.readBinaryFile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { rerender } = render(<PDFViewer file={file} />);
    act(() => dispatchPdfDeepLink({ path: file.path, page: 2 }));
    const other = { ...file, path: "/notes/other.pdf", filename: "other.pdf", id: "other" };
    rerender(<PDFViewer file={other} />);
    await screen.findByLabelText("Page 1");
    await act(async () => finish({ success: true, content: new Uint8Array([37, 80, 68, 70]) }));
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("1");
    expect(pdfMocks.getDocument).toHaveBeenCalledOnce();
  });

  it("opens missing annotation targets at their recorded page without waiting for highlights", async () => {
    render(<PDFViewer file={file} />);
    act(() => dispatchPdfDeepLink(pdfNavigation(`#page=2&annotation=23R`)!));
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );
    await waitFor(() => expect(screen.queryByText("Opening the linked page…")).toBeNull());
  });

  it("keeps selection references available in a read-only reader", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const store = createStore();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() =>
      expect(document.querySelector(".pdf-page-text span")?.textContent).toBe("Quarterly revenue report"),
    );
    const textNode = document.querySelector(".pdf-page-text span")!.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 9);
    const selection = window.getSelection()!;
    fireEvent.pointerDown(range.startContainer.parentElement!, { button: 0 });
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerUp(textNode.parentElement!);
    expect(screen.queryByRole("list", { name: "Referenced in" })).toBeNull();
    const blue = await screen.findByRole("button", { name: "Highlight in blue" });
    expect(blue.getAttribute("aria-pressed")).toBe("false");
    expect((blue as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("[[documents/report.pdf#page=1&selection=0,0,0,9|report, p. 1]]"),
    );
    expect(document.querySelectorAll(".pdf-reference-highlight")).toHaveLength(0);
    selection.removeAllRanges();
  });

  it("retains the compact selection layout and anchor until its closing animation finishes", async () => {
    const originalComputedStyle = getComputedStyle;
    // Radix retains a live computed style during animation; jsdom normally
    // snapshots it, so reproduce the browser's animation-name updates here.
    const computedStyle = vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) => {
      const style = originalComputedStyle(element, pseudo);
      if (element.matches(".pdf-viewer-reference-popover"))
        Object.defineProperty(style, "animationName", {
          get: () => (element.getAttribute("data-state") === "closed" ? "picker-close" : "picker-open"),
        });
      return style;
    });
    vi.stubGlobal("CSS", { ...globalThis.CSS, escape: (value: string) => value });
    try {
      render(<PDFViewer file={file} />);
      await waitFor(() => expect(document.querySelector(".pdf-page-text span")?.firstChild).toBeTruthy());
      const textNode = document.querySelector(".pdf-page-text span")!.firstChild!;
      const range = document.createRange();
      range.setStart(textNode, 0);
      range.setEnd(textNode, 9);
      const selection = window.getSelection()!;
      fireEvent.pointerDown(range.startContainer.parentElement!, { button: 0 });
      selection.removeAllRanges();
      selection.addRange(range);
      fireEvent.pointerUp(textNode.parentElement!);
      const picker = await screen.findByLabelText("PDF selection actions");
      const position = picker.parentElement!.style.transform;
      expect(picker.hasAttribute("data-selection-only")).toBe(true);
      fireEvent.keyDown(picker, { key: "Escape" });
      await waitFor(() => expect(picker.dataset.state).toBe("closed"));
      expect(picker.isConnected).toBe(true);
      expect(picker.hasAttribute("data-selection-only")).toBe(true);
      expect(picker.parentElement!.style.transform).toBe(position);
      expect(picker.querySelector(".pdf-viewer-reference-copy")).toBeTruthy();
      const animationEnd = new Event("animationend", { bubbles: true });
      Object.defineProperty(animationEnd, "animationName", { value: "picker-close" });
      fireEvent(picker, animationEnd);
      await waitFor(() => expect(picker.isConnected).toBe(false));
      selection.removeAllRanges();
    } finally {
      computedStyle.mockRestore();
    }
  });

  it("stays dismissed when a page click retains the old selection, then opens for a new selection", async () => {
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector(".pdf-page-text span")?.firstChild).toBeTruthy());
    const textNode = document.querySelector(".pdf-page-text span")!.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 9);
    const selection = window.getSelection()!;
    fireEvent.pointerDown(textNode.parentElement!, { button: 0 });
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerUp(textNode.parentElement!);
    await screen.findByLabelText("PDF selection actions");
    // Allow Radix's outside-pointer listener to attach.
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
    const blankPage = document.querySelector(".pdf-page-text")!;
    // Keep the native pre-click state too: Electron still has the selection
    // while the picker has focus, whereas jsdom clears it on focus changes.
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerDown(blankPage, { button: 0 });
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    // jsdom's focus restoration clears the range; Electron retains it in the
    // reported dismissal sequence, so reproduce that pointerup state explicitly.
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerUp(blankPage);
    expect(screen.queryByLabelText("PDF selection actions")).toBeNull();

    fireEvent.pointerDown(textNode.parentElement!, { button: 0 });
    const nextRange = document.createRange();
    nextRange.setStart(textNode, 10);
    nextRange.setEnd(textNode, 17);
    selection.removeAllRanges();
    selection.addRange(nextRange);
    fireEvent.pointerUp(textNode.parentElement!);
    expect((await screen.findByLabelText("PDF selection actions")).dataset.state).toBe("open");
    selection.removeAllRanges();
  });

  it("allows dragging and double-clicking the same passage after dismissal", async () => {
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector(".pdf-page-text span")?.firstChild).toBeTruthy());
    const text = document.querySelector(".pdf-page-text span")!;
    const textNode = text.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 9);
    const selection = window.getSelection()!;
    const restoreRange = () => {
      selection.removeAllRanges();
      selection.addRange(range);
    };
    fireEvent.pointerDown(text, { button: 0 });
    restoreRange();
    fireEvent.pointerUp(text);
    fireEvent.keyDown(await screen.findByLabelText("PDF selection actions"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    restoreRange();
    fireEvent.pointerDown(text, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(text, { clientX: 90, clientY: 10 });
    restoreRange();
    fireEvent.pointerUp(text, { clientX: 90, clientY: 10 });
    fireEvent.keyDown(await screen.findByLabelText("PDF selection actions"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    restoreRange();
    fireEvent.pointerDown(text, { button: 0 });
    restoreRange();
    fireEvent.pointerUp(text);
    expect(screen.queryByLabelText("PDF selection actions")).toBeNull();
    fireEvent.doubleClick(text);
    expect((await screen.findByLabelText("PDF selection actions")).dataset.state).toBe("open");
    selection.removeAllRanges();
  });

  it("does not open from an unmatched or canceled pointer gesture and still captures keyboard selection", async () => {
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector(".pdf-page-text span")?.firstChild).toBeTruthy());
    const text = document.querySelector(".pdf-page-text span")!;
    const range = document.createRange();
    range.setStart(text.firstChild!, 0);
    range.setEnd(text.firstChild!, 9);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerUp(text);
    expect(screen.queryByLabelText("PDF selection actions")).toBeNull();
    fireEvent.pointerDown(text, { button: 0 });
    fireEvent.pointerCancel(text);
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerUp(text);
    expect(screen.queryByLabelText("PDF selection actions")).toBeNull();
    fireEvent.keyUp(text, { key: "ArrowRight", shiftKey: true });
    expect((await screen.findByLabelText("PDF selection actions")).dataset.state).toBe("open");
    selection.removeAllRanges();
  });

  it("does not dismiss a newer PDF selection when an earlier copy completes", async () => {
    let finishCopy!: () => void;
    const writeText = vi.fn(() => new Promise<void>((resolve) => (finishCopy = resolve)));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector(".pdf-page-text span")?.firstChild).toBeTruthy());
    const textNode = document.querySelector(".pdf-page-text span")!.firstChild!;
    const selection = window.getSelection()!;
    const select = (start: number, end: number) => {
      const range = document.createRange();
      range.setStart(textNode, start);
      range.setEnd(textNode, end);
      fireEvent.pointerDown(range.startContainer.parentElement!, { button: 0 });
      selection.removeAllRanges();
      selection.addRange(range);
      fireEvent.pointerUp(textNode.parentElement!);
    };
    select(0, 9);
    fireEvent.click(await screen.findByRole("button", { name: "Copy reference" }));
    select(10, 17);
    await act(async () => finishCopy());
    expect(screen.getByRole("button", { name: "Copy reference" })).toBeTruthy();
    expect(screen.getByLabelText("PDF selection actions").dataset.state).toBe("open");
    selection.removeAllRanges();
  });

  it("keeps selection actions open when clipboard copying fails", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("Clipboard denied"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const store = createStore();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelector(".pdf-page-text span")?.firstChild).toBeTruthy());
    const textNode = document.querySelector(".pdf-page-text span")!.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 9);
    const selection = window.getSelection()!;
    fireEvent.pointerDown(range.startContainer.parentElement!, { button: 0 });
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerUp(textNode.parentElement!);
    fireEvent.click(await screen.findByRole("button", { name: "Copy reference" }));
    await waitFor(() => expect(store.get(notificationsAtom).at(-1)?.title).toBe("Could not copy PDF reference"));
    expect(screen.getByRole("button", { name: "Copy reference" })).toBeTruthy();
    expect(store.get(notificationsAtom).at(-1)?.level).toBe(NotificationLevel.ERROR);
    selection.removeAllRanges();
  });

  it("shows repeated Markdown ranges as one yellow highlight until the last link is removed", async () => {
    const note = {
      ...file,
      id: "/notes/notes/idea.md",
      path: "/notes/notes/idea.md",
      filename: "idea",
      relativePath: "notes/idea.md",
      mimeType: "text/markdown",
    };
    const store = createStore();
    const destination = "../documents/report.pdf#page=1&selection=0,0,0,9";
    const one = `[Key finding](${destination})`;
    const two = one + "\nA second thought: " + one;
    store.set(fileTreeAtom, [file, note]);
    window.api.queryPdfReferences = vi
      .fn()
      .mockResolvedValue([
        { notePath: note.path, noteRelativePath: note.relativePath, destination, label: "Key finding", line: 1 },
      ]);
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const painted = () => document.querySelectorAll(".pdf-reference-highlight[data-reference-index]");
    await waitFor(() => expect(painted()).toHaveLength(1));
    const edit = (source: string) =>
      act(() =>
        store.set(fileBuffersByPathAtom, {
          [note.path]: { savedText: one, editorText: source, version: { mtimeMs: 1, sizeBytes: one.length } },
        }),
      );
    const mark = painted()[0] as HTMLElement;
    expect(mark.style.backgroundColor).toBe("rgba(255, 217, 51, 0.35)");
    edit(two);
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    expect(screen.getByRole("button", { name: "yellow", pressed: true })).toBeTruthy();
    expect(document.querySelector(".pdf-highlight-selection svg")?.getAttribute("fill")).toBe("rgb(255 217 51 / 0.35)");
    expect(document.querySelector(".pdf-reference-caption")?.textContent ?? "").not.toContain("Cited");
    await screen.findByText("Line 2");
    expect(painted()).toHaveLength(1);
    act(() => dispatchPdfDeepLink({ ...parsePdfDeepLink(destination)!, path: file.path }));
    await waitFor(() => expect(screen.queryByText("Opening the linked page…")).toBeNull());
    edit(one);
    await waitFor(() => expect(painted()).toHaveLength(1));
    edit("Revised thought.");
    await waitFor(() => expect(document.querySelector(".pdf-reference-highlight")).toBeNull());
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
    expect(fileCommands.readTextFile).not.toHaveBeenCalled();
  });

  it("gives a multiline Markdown highlight a single keyboard action and leaves page links unmarked", async () => {
    const note = { ...file, path: "/notes/idea.md", relativePath: "idea.md", mimeType: "text/markdown" };
    const store = createStore();
    const source = "[Result](documents/report.pdf#page=1&selection=0,0,1,5) [Page](documents/report.pdf#page=2)";
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, {
      [note.path]: { savedText: source, editorText: source, version: { mtimeMs: 1, sizeBytes: source.length } },
    });
    const first = page(1);
    first.getTextContent.mockResolvedValue({
      items: ["Quarterly", "rates"].map((str) => ({ str, width: 60, height: 10, transform: [10, 0, 0, 10, 10, 100] })),
      styles: {},
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({ isPureXfa: false, numPages: 2, getPage: async (n: number) => (n === 1 ? first : page(n)) }),
    );
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() => expect(document.querySelectorAll(".pdf-reference-highlight")).toHaveLength(2));
    expect(document.querySelectorAll("button.pdf-reference-highlight")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Highlights" }));
    expect(screen.getAllByText("Highlight · p. 1")).toHaveLength(1);
    expect(screen.queryByText("Highlight · p. 2")).toBeNull();
  });

  it("recolors a yellow highlight from an explicit wikilink without rewriting the note or duplicating the mark", async () => {
    const { store, annotation, readPdfAnnotations, savePdfAnnotation, version } = embeddedReferenceFixture();
    const content = new Uint8Array([37, 80, 68, 70]);
    const savedVersion = { mtimeMs: 11, sizeBytes: 300 };
    readPdfAnnotations.mockResolvedValueOnce({ success: true, content, version, annotations: [] }).mockResolvedValue({
      success: true,
      content,
      version: savedVersion,
      annotations: [{ ...annotation, color: "green" }],
    });
    savePdfAnnotation.mockResolvedValue({ success: true, version: savedVersion, annotationId: "23R" });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const note = {
      ...file,
      id: "/notes/idea.md",
      path: "/notes/idea.md",
      relativePath: "idea.md",
      filename: "idea",
      mimeType: "text/markdown",
    };
    const source = "[[documents/report.pdf#page=1&selection=0,0,0,9|Quarterly]]";
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, {
      [note.path]: { savedText: source, editorText: source, version: { mtimeMs: 1, sizeBytes: source.length } },
    });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    expect(screen.getByRole("button", { name: "yellow", pressed: true })).toBeTruthy();
    expect(document.querySelector(".pdf-reference-caption")).toBeNull();
    expect(savePdfAnnotation).not.toHaveBeenCalled();
    expect(
      createAgent()
        .snapshot()
        .map((entry) => entry.label),
    ).toContain("Open PDF highlight actions, annotation 1");
    fireEvent.click(screen.getByRole("button", { name: "green" }));
    await screen.findByRole("button", { name: "green", pressed: true });
    expect(document.querySelectorAll(".pdf-reference-highlight")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Open idea" })).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("[[documents/report.pdf#page=1&annotation=23R|report, p. 1]]"),
    );
    expect(savePdfAnnotation).toHaveBeenCalledOnce();
    expect(store.get(fileBuffersByPathAtom)[note.path]?.editorText).toBe(source);
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
  });

  it("keeps the saved color and merges both backlinks when a Markdown range matches a PDF highlight", async () => {
    const { store, savePdfAnnotation } = embeddedReferenceFixture();
    const note = {
      ...file,
      id: "/notes/idea.md",
      path: "/notes/idea.md",
      relativePath: "idea.md",
      filename: "idea",
      mimeType: "text/markdown",
    };
    const source =
      "[[documents/report.pdf#page=1&selection=0,0,0,9|Quarterly]]\n[Also](documents/report.pdf#page=1&annotation=23R)";
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, {
      [note.path]: { savedText: source, editorText: source, version: { mtimeMs: 1, sizeBytes: source.length } },
    });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const mark = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    await waitFor(() => expect(mark.dataset.searchResultKey).toBe("linked-reference-1-0,0,0,9"));
    expect(document.querySelectorAll(".pdf-reference-highlight")).toHaveLength(1);
    fireEvent.click(mark);
    expect(screen.getByRole("button", { name: "blue", pressed: true })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next overlapping highlight" })).toBeNull();
    expect(screen.getByText("Line 1")).toBeTruthy();
    expect(screen.getByText("Line 2")).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText("PDF reference actions"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Highlights" }));
    expect(screen.getAllByText("Highlight · p. 1")).toHaveLength(1);
    expect(document.querySelectorAll(".pdf-highlight-row .pdf-backlink")).toHaveLength(2);
    act(() =>
      store.set(fileBuffersByPathAtom, {
        [note.path]: { savedText: source, editorText: "", version: { mtimeMs: 1, sizeBytes: source.length } },
      }),
    );
    await waitFor(() => expect(document.querySelectorAll(".pdf-reference-highlight")).toHaveLength(1));
    expect(document.querySelector(".pdf-native-highlight")).not.toBeNull();
    expect(savePdfAnnotation).not.toHaveBeenCalled();
  });

  it("recolors one PDF annotation without rewriting any referring notes", async () => {
    const { store, version, savePdfAnnotation } = embeddedReferenceFixture();
    const firstNote = {
      ...file,
      id: "/notes/notes/idea.md",
      path: "/notes/notes/idea.md",
      filename: "idea",
      relativePath: "notes/idea.md",
      mimeType: "text/markdown",
    };
    const secondNote = {
      ...firstNote,
      id: "/notes/notes/review.md",
      path: "/notes/notes/review.md",
      filename: "review",
      relativePath: "notes/review.md",
    };
    const destination = "../documents/report.pdf#page=1&annotation=23R";
    const firstSource = `[A](${destination})\n[B](${destination})`;
    const secondSource = `[C](${destination})`;
    store.set(fileTreeAtom, [file, firstNote, secondNote]);
    store.set(fileBuffersByPathAtom, {
      [firstNote.path]: {
        savedText: firstSource,
        editorText: firstSource,
        version: { mtimeMs: 1, sizeBytes: firstSource.length },
      },
      [secondNote.path]: {
        savedText: secondSource,
        editorText: secondSource,
        version: { mtimeMs: 1, sizeBytes: secondSource.length },
      },
    });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    expect(screen.getByRole("button", { name: "Open review" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Open idea,/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "green" }));
    await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
    expect(savePdfAnnotation).toHaveBeenCalledWith(
      expect.objectContaining({
        path: file.path,
        expectedVersion: version,
        page: 1,
        annotationId: "23R",
        color: "green",
      }),
    );
    expect(store.get(fileBuffersByPathAtom)[firstNote.path].editorText).toBe(firstSource);
    expect(store.get(fileBuffersByPathAtom)[secondNote.path].editorText).toBe(secondSource);
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
    expect(fileCommands.readTextFile).not.toHaveBeenCalled();
  });

  it("reports a PDF recolor conflict without changing its referring notes", async () => {
    const { store, savePdfAnnotation } = embeddedReferenceFixture();
    const note = {
      ...file,
      id: "/notes/notes/idea.md",
      path: "/notes/notes/idea.md",
      filename: "idea",
      relativePath: "notes/idea.md",
      mimeType: "text/markdown",
    };
    const source = "[Passage](../documents/report.pdf#page=1&annotation=23R)";
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, {
      [note.path]: { savedText: source, editorText: source, version: { mtimeMs: 1, sizeBytes: source.length } },
    });
    savePdfAnnotation.mockResolvedValue({ success: false, error: "Version conflict" });
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    fireEvent.click(screen.getByRole("button", { name: "purple" }));
    await waitFor(() =>
      expect(store.get(notificationsAtom).at(-1)).toMatchObject({
        level: NotificationLevel.ERROR,
        title: "Could not change PDF reference color",
        message: "Version conflict",
      }),
    );
    expect(screen.getByLabelText("PDF reference actions").dataset.state).toBe("open");
    expect(store.get(fileBuffersByPathAtom)[note.path].editorText).toBe(source);
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
  });

  it("opens a backlink in one click and shows line numbers only for repeated mentions", async () => {
    const firstNote = {
      ...file,
      id: "/notes/notes/idea.md",
      path: "/notes/notes/idea.md",
      filename: "idea",
      relativePath: "notes/idea.md",
      mimeType: "text/markdown",
    };
    const secondNote = {
      ...firstNote,
      id: "/notes/notes/review.md",
      path: "/notes/notes/review.md",
      filename: "review",
      relativePath: "notes/review.md",
    };
    const otherNote = {
      ...firstNote,
      id: "/notes/notes/other.md",
      path: "/notes/notes/other.md",
      filename: "other",
      relativePath: "notes/other.md",
    };
    const { store } = embeddedReferenceFixture();
    store.set(fileTreeAtom, [file, firstNote, secondNote, otherNote]);
    window.api.queryPdfReferences = vi.fn().mockResolvedValue([
      {
        notePath: firstNote.path,
        noteRelativePath: firstNote.relativePath,
        destination: "../documents/report.pdf#page=1&annotation=23R",
        label: "A",
        line: 1,
      },
      {
        notePath: firstNote.path,
        noteRelativePath: firstNote.relativePath,
        destination: "../documents/report.pdf#page=1&annotation=23R",
        label: "B",
        line: 2,
      },
      {
        notePath: secondNote.path,
        noteRelativePath: secondNote.relativePath,
        destination: "../documents/report.pdf#page=1&annotation=23R",
        label: "C",
        line: 3,
      },
      {
        notePath: otherNote.path,
        noteRelativePath: otherNote.relativePath,
        destination: "../documents/report.pdf#page=1&annotation=24R",
        label: "Other range",
        line: 4,
      },
    ]);
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    const links = screen.getByRole("list", { name: "Referenced in" });
    expect(links.querySelectorAll("button")).toHaveLength(3);
    expect(links.querySelector("[title]")).toBeNull();
    expect(screen.getByRole("button", { name: "Open idea, Line 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open idea, Line 2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open other" })).toBeNull();
    const review = screen.getByRole("button", { name: "Open review" });
    expect(review.textContent).toBe("review");
    expect(
      createAgent()
        .snapshot()
        .map((entry) => entry.label),
    ).toContain("Open review");
    fireEvent.click(review);
    await waitFor(() =>
      expect(openNote).toHaveBeenCalledWith(
        secondNote,
        expect.objectContaining({ openInNewTab: true, focusEditor: true }),
      ),
    );
  });

  it("distinguishes notes with identical names and mentions on the same line", async () => {
    const { store } = embeddedReferenceFixture();
    const notes = ["journal", "research"].map((folder) => ({
      ...file,
      path: `/notes/${folder}/review.md`,
      id: folder,
      relativePath: `${folder}/review.md`,
      filename: "review",
      mimeType: "text/markdown",
    }));
    const link = "[A](../documents/report.pdf#page=1&annotation=23R)";
    store.set(fileTreeAtom, [file, ...notes]);
    store.set(
      fileBuffersByPathAtom,
      Object.fromEntries(
        notes.map((note, i) => {
          const source = i ? link : link + "\n" + link + " " + link;
          return [
            note.path,
            { savedText: source, editorText: source, version: { mtimeMs: 1, sizeBytes: source.length } },
          ];
        }),
      ),
    );
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    expect(screen.getByRole("button", { name: "Open research/review" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open journal/review, Line 2 · 1" })).toBeTruthy();
    const second = screen.getByRole("button", { name: "Open journal/review, Line 2 · 2" });
    second.focus();
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() => expect(openNote).toHaveBeenCalledWith(notes[0], expect.anything()));
  });

  it("emphasizes only the hovered note link's native annotation without navigating", async () => {
    const note = {
      ...file,
      id: "/notes/idea.md",
      path: "/notes/idea.md",
      filename: "idea",
      relativePath: "idea.md",
      mimeType: "text/markdown",
    };
    const first = "documents/report.pdf#page=1&annotation=23R";
    const second = "documents/report.pdf#page=1&annotation=24R";
    const otherPage = "documents/report.pdf#page=2&annotation=25R";
    const { store, annotation, version, readPdfAnnotations } = embeddedReferenceFixture();
    readPdfAnnotations.mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version,
      annotations: [
        annotation,
        { ...annotation, annotationId: "24R" },
        { ...annotation, annotationId: "25R", page: 2 },
      ],
    });
    store.set(fileTreeAtom, [file, note]);
    window.api.queryPdfReferences = vi.fn().mockResolvedValue(
      [first, second, otherPage].map((destination, index) => ({
        notePath: note.path,
        noteRelativePath: note.relativePath,
        destination,
        label: `Range ${index + 1}`,
        line: index + 1,
      })),
    );
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() =>
      expect(
        document.querySelectorAll('.pdf-page[data-page-number="1"] .pdf-reference-highlight[data-reference-index]'),
      ).toHaveLength(2),
    );
    const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
    const scrollTop = viewport.scrollTop;
    act(() => dispatchPdfReferenceHover({ owner: "note-1", notePath: note.path, destination: first }));
    await waitFor(() =>
      expect(
        document.querySelector(".pdf-reference-highlight-linked-hover")?.getAttribute("data-reference-index"),
      ).toBe("0"),
    );
    act(() => dispatchPdfReferenceHover({ owner: "note-1", notePath: note.path, destination: second }));
    await waitFor(() =>
      expect(
        document.querySelector(".pdf-reference-highlight-linked-hover")?.getAttribute("data-reference-index"),
      ).toBe("1"),
    );
    expect(document.querySelectorAll(".pdf-reference-highlight-linked-hover")).toHaveLength(1);
    act(() => dispatchPdfReferenceHover({ owner: "note-1", notePath: note.path, destination: otherPage }));
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("1");
    expect(viewport.scrollTop).toBe(scrollTop);
    act(() => dispatchPdfReferenceHover({ owner: "note-2", notePath: note.path, destination: first }));
    act(() => dispatchPdfReferenceHover({ owner: "note-1", notePath: note.path, destination: null }));
    expect(document.querySelector(".pdf-reference-highlight-linked-hover")?.getAttribute("data-reference-index")).toBe(
      "0",
    );
    expect(viewport.scrollTop).toBe(scrollTop);
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("1");
    act(() => dispatchPdfReferenceHover({ owner: "note-2", notePath: note.path, destination: null }));
    await waitFor(() => expect(document.querySelectorAll(".pdf-reference-highlight-linked-hover")).toHaveLength(0));
  });

  it.each([false, true])(
    "paints all four indexed root-level selection references (handler present: %s)",
    async (handlerPresent) => {
      const rootPdf = {
        ...file,
        id: "/notes/Principles.pdf",
        path: "/notes/Principles.pdf",
        filename: "Principles",
        relativePath: "Principles.pdf",
      };
      const note = {
        ...file,
        id: "/notes/Untitled 1.md",
        path: "/notes/Untitled 1.md",
        filename: "Untitled 1",
        relativePath: "Untitled 1.md",
        mimeType: "text/markdown",
      };
      const source = [
        "[Principles, p. 1](Principles.pdf#page=1&selection=0,4,0,21)",
        "[Principles, p. 1](Principles.pdf#page=1&selection=10,0,12,19)",
        "[Principles, p. 1](Principles.pdf#page=1&selection=0,4,0,19)",
        "[Principles, p. 1](Principles.pdf#page=1&selection=0,4,0,14)",
      ].join("\n");
      const firstPage = page(1);
      firstPage.getTextContent.mockResolvedValue({
        items: [
          "The Principles of Diffusion Models",
          "",
          "Chieh-Hsin Lai",
          "",
          "Sony AI",
          "",
          "Yang Song",
          "",
          "OpenAI",
          "",
          "Dongjun Kim",
          "",
          "Stanford University",
        ].map((str) => ({
          str,
          width: str.length * 6,
          height: 10,
          transform: [10, 0, 0, 10, 10, 100],
          mockBounds: true,
        })),
        styles: {},
      });
      pdfMocks.getDocument.mockReturnValue(
        loadingTaskFor({ isPureXfa: false, numPages: 1, getPage: () => Promise.resolve(firstPage) }),
      );
      const store = createStore();
      store.set(fileTreeAtom, [rootPdf, note]);
      window.api.readIndexedDocuments = vi.fn().mockResolvedValue([{ file: note, source, modifiedAtMs: 1 }]);
      if (handlerPresent) window.api.queryPdfReferences = vi.fn().mockRejectedValue(new Error("No handler registered"));
      render(
        <Provider store={store}>
          <PDFViewer file={rootPdf} />
        </Provider>,
      );
      await waitFor(() => expect(window.api.readIndexedDocuments).toHaveBeenCalled());
      await waitFor(() => expect(document.querySelector(".pdf-page-text span")).not.toBeNull());
      await waitFor(() => expect(document.querySelectorAll("button.pdf-reference-highlight")).toHaveLength(4));
      act(() =>
        dispatchPdfDeepLink({ ...parsePdfDeepLink("Principles.pdf#page=1&selection=0,4,0,21")!, path: rootPdf.path }),
      );
      await waitFor(() => expect(document.querySelector(".pdf-reference-highlight")).not.toBeNull());
      expect(document.querySelector(".pdf-native-highlight")).toBeNull();
      expect(screen.queryByRole("button", { name: "Show PDF references" })).toBeNull();
    },
  );

  it("recolors a PDF annotation without changing an unsaved referring note", async () => {
    const note = {
      ...file,
      id: "/notes/notes/draft.md",
      path: "/notes/notes/draft.md",
      filename: "draft",
      relativePath: "notes/draft.md",
      mimeType: "text/markdown",
    };
    const source = "A draft\n[Passage](../documents/report.pdf#page=1&annotation=23R)";
    const { store, savePdfAnnotation } = embeddedReferenceFixture();
    store.set(fileTreeAtom, [file, note]);
    store.set(fileBuffersByPathAtom, {
      [note.path]: { savedText: "A draft", editorText: source, version: { mtimeMs: 1, sizeBytes: 7 } },
    });
    window.api.queryPdfReferences = vi.fn().mockResolvedValue([]);
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    await waitFor(() =>
      expect(document.querySelector(".pdf-reference-highlight[data-reference-index]")).not.toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
    expect(screen.getByRole("button", { name: "Open draft" }).textContent).toBe("draft");
    fireEvent.click(screen.getByRole("button", { name: "red" }));
    await waitFor(() =>
      expect(savePdfAnnotation).toHaveBeenCalledWith(expect.objectContaining({ annotationId: "23R", color: "red" })),
    );
    expect(store.get(fileBuffersByPathAtom)[note.path].editorText).toBe(source);
    expect(fileCommands.readTextFile).not.toHaveBeenCalled();
    expect(fileCommands.saveFile).not.toHaveBeenCalled();
  });

  it("copies and reopens ranges after empty PDF text items", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const firstPage = page(1);
    firstPage.getTextContent.mockResolvedValue({
      items: [
        ...[
          "The Principles of Diffusion Models",
          "",
          "Chieh-Hsin Lai",
          "",
          "Sony AI",
          "",
          "Yang Song",
          "",
          "OpenAI",
          "",
        ].map((str) => ({ str, width: str.length * 6, height: 10, transform: [10, 0, 0, 10, 10, 100] })),
        { str: "Dongjun Kim", width: 64, height: 10, transform: [10, 0, 0, 10, 10, 100] },
        { str: "", width: 0, height: 10, transform: [10, 0, 0, 10, 10, 100] },
        { str: "Stanford University", width: 110, height: 10, transform: [10, 0, 0, 10, 10, 120] },
      ],
      styles: {},
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 2,
        getPage: (number: number) => Promise.resolve(number === 1 ? firstPage : page(number)),
      }),
    );
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector('[data-pdf-text-item-index="10"]')).not.toBeNull());
    const author = document.querySelector<HTMLElement>('[data-pdf-text-item-index="10"]')!;
    const institution = document.querySelector<HTMLElement>('[data-pdf-text-item-index="12"]')!;
    const range = document.createRange();
    range.setStart(author.firstChild!, 0);
    range.setEnd(institution.firstChild!, 19);
    const selection = window.getSelection()!;
    fireEvent.pointerDown(range.startContainer.parentElement!, { button: 0 });
    selection.removeAllRanges();
    selection.addRange(range);
    fireEvent.pointerUp(institution);
    fireEvent.click(await screen.findByRole("button", { name: "Copy reference" }));
    const markdown = "[[documents/report.pdf#page=1&selection=10,0,12,19|report, p. 1]]";
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(markdown));
    selection.removeAllRanges();
    act(() => dispatchPdfDeepLink(pdfNavigation(`#page=1&selection=10,0,12,19`)!));
    await waitFor(() => expect(document.querySelectorAll(".pdf-reference-highlight")).toHaveLength(2));
    expect(document.querySelectorAll("button.pdf-reference-highlight")).toHaveLength(0);
    act(() => dispatchPdfDeepLink(pdfNavigation(`#page=1&selection=5,0,6,19`)!));
    await waitFor(() => expect(document.querySelectorAll(".pdf-reference-highlight")).toHaveLength(0));
  });

  it("emphasizes the text range reached through a Markdown PDF link", async () => {
    render(<PDFViewer file={file} />);
    act(() => dispatchPdfDeepLink(pdfNavigation(`#page=2&selection=0,0,0,4`)!));
    await waitFor(() => expect(document.querySelectorAll(".pdf-reference-highlight").length).toBeGreaterThan(0));
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2");
    act(() => dispatchPdfDeepLink(pdfNavigation(`#page=2&selection=0,0,0,200`)!));
    await waitFor(() => expect(document.querySelectorAll(".pdf-reference-highlight").length).toBe(0));
  });

  it.each([false, true])(
    "retains a linked page while binary loading is delayed (annotation: %s)",
    async (annotation) => {
      let finish!: (value: unknown) => void;
      fileCommands.readBinaryFile.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      render(<PDFViewer file={file} />);
      act(() => dispatchPdfDeepLink(pdfNavigation(`#page=2${annotation ? "&annotation=23R" : ""}`)!));
      await act(async () => finish({ success: true, content: new Uint8Array([37, 80, 68, 70]) }));
      await waitFor(() =>
        expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
      );
    },
  );

  it("preserves custom zoom on resize outside a reading session", async () => {
    const onViewStateChange = vi.fn();
    render(
      <PDFViewer
        file={file}
        initialViewState={{ scale: 2.23, zoomMode: "custom" }}
        onViewStateChange={onViewStateChange}
      />,
    );
    await waitFor(() => expect(document.querySelector(".pdf-page")).not.toBeNull());
    mockClientWidth = 500;
    act(() => resizeObserverCallback?.([], {} as ResizeObserver));
    expect(onViewStateChange.mock.calls.at(-1)?.[0]).toMatchObject({ scale: 2.23, zoomMode: "custom" });
  });

  it("defers expensive fit-zoom recalculation until a horizontal resize finishes", async () => {
    const onViewStateChange = vi.fn();
    render(<PDFViewer file={file} onViewStateChange={onViewStateChange} />);

    await waitFor(() =>
      expect(onViewStateChange.mock.calls.at(-1)?.[0]).toMatchObject({ scale: expect.any(Number), zoomMode: "width" }),
    );
    await waitFor(() => expect(onViewStateChange.mock.calls.at(-1)?.[0].scale).toBeGreaterThan(1.3));

    mockClientWidth = 500;
    act(() => resizeObserverCallback?.([], {} as ResizeObserver));
    expect(onViewStateChange.mock.calls.at(-1)?.[0].scale).toBeGreaterThan(1.3);

    act(() => window.dispatchEvent(new Event("resize")));
    await waitFor(() => expect(onViewStateChange.mock.calls.at(-1)?.[0].scale).toBeLessThan(1));
  });

  it("keeps the PDF render stable throughout animated sidebar resize notifications", async () => {
    const onViewStateChange = vi.fn();
    render(<PDFViewer file={file} onViewStateChange={onViewStateChange} />);
    await waitFor(() => expect(onViewStateChange.mock.calls.at(-1)?.[0].scale).toBeGreaterThan(1.3));
    await waitFor(() => expect(pdfMocks.render).toHaveBeenCalled());
    const originalScale = onViewStateChange.mock.calls.at(-1)?.[0].scale;
    const renderCount = pdfMocks.render.mock.calls.length;

    vi.useFakeTimers();
    try {
      for (const width of [850, 800, 750, 700, 650, 600, 550, 500]) {
        mockClientWidth = width;
        act(() => {
          resizeObserverCallback?.([], {} as ResizeObserver);
          vi.advanceTimersByTime(40);
        });
        expect(onViewStateChange.mock.calls.at(-1)?.[0].scale).toBe(originalScale);
        expect(pdfMocks.render).toHaveBeenCalledTimes(renderCount);
      }
      await act(async () => {
        vi.advanceTimersByTime(100);
      });
      expect(onViewStateChange.mock.calls.at(-1)?.[0].scale).toBeLessThan(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the embedded document outline as a collapsible left sidebar", async () => {
    const getDestination = vi.fn(async (destination: string) => (destination === "methods" ? [1] : [0]));
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 2,
        getPage: vi.fn((pageNumber: number) => Promise.resolve(page(pageNumber))),
        getOutline: vi.fn(async () => [
          { title: "Introduction", dest: "intro", items: [] },
          { title: "Methods", dest: "methods", items: [{ title: "Evaluation", dest: "methods", items: [] }] },
        ]),
        getDestination,
        getPageIndex: vi.fn(),
      }),
    );
    const user = userEvent.setup();

    render(<PDFViewer file={file} />);

    const showOutline = await screen.findByRole("button", { name: "Show document outline" });
    expect(screen.queryByRole("complementary", { name: "Document outline" })).toBeNull();
    await user.click(showOutline);
    const outline = screen.getByRole("complementary", { name: "Document outline" });
    expect(
      outline.compareDocumentPosition(screen.getByLabelText(/PDF pages/)) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Methods" }));
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );

    await user.click(screen.getByRole("button", { name: "Close document outline" }));
    expect(screen.queryByRole("complementary", { name: "Document outline" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Show document outline" }));
    expect(screen.getByRole("complementary", { name: "Document outline" })).toBeTruthy();
  });

  it("restores a last-viewed page and reports subsequent page changes", async () => {
    const onPageChange = vi.fn();
    render(<PDFViewer file={file} initialPage={2} onPageChange={onPageChange} />);

    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );
    expect(onPageChange).toHaveBeenLastCalledWith(2);

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(onPageChange).toHaveBeenLastCalledWith(1));
  });

  it("leaves file actions to the pane header", async () => {
    render(<PDFViewer file={file} />);

    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "PDF options" })).toBeNull();
  });

  it("keeps reading actions visible and groups zoom and layout in View settings", async () => {
    const user = userEvent.setup();
    render(<PDFViewer file={file} />);

    const searchButton = await screen.findByRole("button", { name: "Search document" });
    await waitFor(() => expect((searchButton as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByRole("button", { name: "No document contents" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "No document contents" }).parentElement?.title).toBe(
      "No contents in this PDF",
    );

    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    expect(screen.getByRole("menuitemradio", { name: "Fit width" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Fit page" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Actual size" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "No spreads" }).getAttribute("data-state")).toBe("checked");
    expect(screen.getByRole("menuitemradio", { name: "Odd spreads" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Even spreads" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Zoom in" }));
    expect(screen.getByRole("menuitem", { name: "Zoom in" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Zoom in" }));
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("button", { name: "PDF options" })).toBeNull();

    await user.click(searchButton);
    const searchInput = screen.getByRole("searchbox", { name: "Search PDF" });
    expect(document.activeElement).toBe(searchInput);
    searchInput.blur();
    await user.click(screen.getByRole("button", { name: "Focus document search" }));
    expect(document.activeElement).toBe(searchInput);
  });

  it("paints native text selection through a persistent PDF.js draw layer", async () => {
    const user = userEvent.setup();
    const result = render(<PDFViewer file={file} />);

    await waitFor(() => expect(document.querySelector(".pdf-page-text.selectionRendering")).toBeTruthy());
    const firstTextLayer = document.querySelector<HTMLElement>('[data-page-number="1"] .pdf-page-text');
    const firstSelectionHost = document.querySelector<HTMLElement>('[data-page-number="1"] .pdf-page-selection');
    const selectionOverlay = firstSelectionHost?.querySelector(".selection");
    expect(firstTextLayer).toBeTruthy();
    expect(selectionOverlay).toBeTruthy();
    expect(pdfMocks.drawLayerConstructor).toHaveBeenCalledWith({ pageIndex: 0, textLayer: firstTextLayer });
    expect(pdfMocks.drawLayerSetParent).toHaveBeenCalledWith(firstSelectionHost);

    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    await user.click(screen.getByRole("menuitem", { name: "Zoom in" }));
    await waitFor(() => expect(firstSelectionHost?.querySelector(".selection")).toBe(selectionOverlay));

    result.unmount();
    expect(pdfMocks.drawLayerDestroy).toHaveBeenCalled();
    expect(selectionOverlay?.isConnected).toBe(false);
  });

  it("makes each finished text batch selectable while the rest of the page is pending", async () => {
    const tasks: Array<() => void> = [];
    vi.stubGlobal("scheduler", {
      postTask: (run: () => void) =>
        new Promise<void>((resolve) => {
          tasks.push(() => {
            run();
            resolve();
          });
        }),
    });
    const densePage = page(1);
    densePage.getTextContent.mockResolvedValue({
      items: Array.from({ length: 9 }, (_, index) => ({
        str: `Label ${index}`,
        width: 40,
        height: 10,
        transform: [10, 0, 0, 10, 10, 100 - index * 10],
      })),
      styles: {},
    });
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor({ numPages: 1, getPage: () => Promise.resolve(densePage) }));

    render(<PDFViewer file={file} />);
    await waitFor(() => expect(tasks).toHaveLength(1));
    await act(async () => tasks.shift()?.());
    expect(document.querySelector('[data-pdf-text-item-index="7"]')?.textContent).toBe("Label 7");
    expect(document.querySelector('[data-pdf-text-item-index="8"]')).toBeNull();

    await act(async () => tasks.shift()?.());
    expect(document.querySelector('[data-pdf-text-item-index="8"]')?.textContent).toBe("Label 8");
  });

  it("loads pages, zooms with controls and Ctrl+wheel, and searches indexed text", async () => {
    const user = userEvent.setup();
    render(<PDFViewer file={file} />);

    expect(screen.getByRole("status").textContent).toContain("Opening PDF");
    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
    expect(fileCommands.readBinaryFile).toHaveBeenCalledWith(file.path);
    expect(pdfMocks.getDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        data: new Uint8Array([37, 80, 68, 70]),
        cMapPacked: true,
        enableXfa: true,
      }),
    );
    expect(screen.queryByRole("searchbox", { name: "Search PDF" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    expect(screen.getByRole("menuitemradio", { name: "Fit width" })).toBeTruthy();
    expect(screen.getByRole("menuitemradio", { name: "Fit page" })).toBeTruthy();
    await user.keyboard("{Escape}");

    const pages = document.querySelector<HTMLElement>(".pdf-viewer-pages");
    const singlePageScale = Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10);
    expect(pages?.dataset.spreadMode).toBe("none");
    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    await user.click(screen.getByRole("menuitemradio", { name: "Odd spreads" }));
    await waitFor(() => expect(pages?.dataset.spreadMode).toBe("odd"));
    expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBeLessThan(singlePageScale);
    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    await user.click(screen.getByRole("menuitemradio", { name: "Even spreads" }));
    await waitFor(() => expect(pages?.dataset.spreadMode).toBe("even"));
    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    await user.click(screen.getByRole("menuitemradio", { name: "No spreads" }));
    await waitFor(() => expect(pages?.dataset.spreadMode).toBe("none"));

    const zoomBefore = Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10);
    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    await user.click(screen.getByRole("menuitem", { name: "Zoom in" }));
    const zoomAfterButton = Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10);
    expect(zoomAfterButton).toBeGreaterThan(zoomBefore);

    const viewport = screen.getByLabelText(/PDF pages/);
    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -100, clientX: 200, clientY: 200 });
    await waitFor(() => {
      expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBeGreaterThan(zoomAfterButton);
    });

    await user.type(await openPdfSearch(), "revenue");
    await waitFor(() => expect(screen.getByText("1 / 1")).toBeTruthy());
    expect(document.querySelector(".pdf-search-highlight-active")).toBeTruthy();
    expect(document.querySelector(".pdf-page-text")?.textContent).toContain("revenue");
    expect(document.querySelector(".pdf-page-text mark")).toBeNull();
  });

  it("removes prefix highlights that no longer match as a search query is refined", async () => {
    const firstPage = page(1);
    const secondPage = page(2);
    firstPage.getTextContent.mockResolvedValue({
      items: [{ str: "A useful model", width: 72, height: 10, transform: [10, 0, 0, 10, 10, 100] }],
      styles: {},
    });
    secondPage.getTextContent.mockResolvedValue({
      items: [{ str: "Modern architecture", width: 96, height: 10, transform: [10, 0, 0, 10, 10, 100] }],
      styles: {},
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 2,
        getPage: vi.fn((pageNumber: number) => Promise.resolve(pageNumber === 1 ? firstPage : secondPage)),
        getDestination: vi.fn(),
        getPageIndex: vi.fn(),
      }),
    );

    const user = userEvent.setup();
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
    await user.type(await openPdfSearch(), "model");

    await waitFor(() => expect(screen.getByText("1 / 1")).toBeTruthy());
    const highlights = Array.from(document.querySelectorAll<HTMLElement>(".pdf-search-highlight"));
    expect(highlights).toHaveLength(1);
    const widthBeforeZoom = Number.parseFloat(highlights[0].style.width);
    const firstPageElement = document.querySelector<HTMLElement>('[data-page-number="1"]');
    expect(widthBeforeZoom).toBeCloseTo(40 * (Number.parseFloat(firstPageElement?.style.width ?? "600") / 600), 5);
    expect(document.querySelector('[data-page-number="1"] .pdf-page-text')?.textContent).toBe("A useful model");
    expect(document.querySelector(".pdf-page-text mark")).toBeNull();
    expect(document.querySelector('[data-page-number="2"] .pdf-search-highlight')).toBeNull();

    fireEvent.wheel(screen.getByLabelText(/PDF pages/), {
      ctrlKey: true,
      deltaY: -100,
      clientX: 200,
      clientY: 200,
    });
    await waitFor(() =>
      expect(
        Number.parseFloat(document.querySelector<HTMLElement>(".pdf-search-highlight")?.style.width ?? "0"),
      ).toBeGreaterThan(widthBeforeZoom),
    );
  });

  it("uses PDF glyph advances for a match inside a combined dotted-leader item", async () => {
    const firstPage = page(1);
    const text = "The Logistic Model . . .";
    firstPage.getTextContent.mockResolvedValue({
      items: [
        {
          str: text,
          fontName: "regular",
          width: 103.72,
          height: 10,
          transform: [10, 0, 0, 10, 10, 100],
          mockBounds: true,
        },
      ],
      styles: {},
    });
    const glyph = (unicode: string, width: number) => ({ unicode, width });
    firstPage.getOperatorList.mockResolvedValue({
      fnArray: [37, 44, 44],
      argsArray: [
        ["regular", 10],
        [
          [
            glyph("T", 722),
            glyph("h", 556),
            glyph("e", 444),
            -333,
            glyph("L", 625),
            glyph("o", 500),
            glyph("g", 500),
            glyph("i", 278),
            glyph("s", 394),
            glyph("t", 389),
            glyph("i", 278),
            glyph("c", 444),
            -333,
            glyph("M", 917),
            glyph("o", 500),
            -28,
            glyph("d", 556),
            glyph("e", 444),
            glyph("l", 278),
          ],
        ],
        [[-468.8, glyph(".", 278), -499, glyph(".", 278), -500, glyph(".", 278)]],
      ],
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 1,
        getPage: vi.fn(() => Promise.resolve(firstPage)),
        getDestination: vi.fn(),
        getPageIndex: vi.fn(),
      }),
    );

    const user = userEvent.setup();
    render(<PDFViewer file={file} />);
    await user.type(await openPdfSearch(), "Model");

    await waitFor(() => {
      const highlight = document.querySelector<HTMLElement>(".pdf-search-highlight");
      const pageElement = document.querySelector<HTMLElement>('[data-page-number="1"]');
      const scale = Number.parseFloat(pageElement?.style.width ?? "600") / 600;
      expect(Number.parseFloat(highlight?.style.width ?? "0")).toBeCloseTo(27.23 * scale, 1);
    });
  });

  it("falls back to DOM range geometry for non-monotonic table text", async () => {
    const firstPage = page(1);
    const text = "-0.536953";
    firstPage.getTextContent.mockResolvedValue({
      items: [
        {
          str: text,
          dir: "ltr",
          fontName: "table",
          width: 42,
          height: 8,
          transform: [8, 0, 0, 8, 10, 100],
          mockBounds: true,
        },
      ],
      styles: {},
    });
    const glyph = (unicode: string) => ({ unicode, width: 500 });
    const entries: Array<ReturnType<typeof glyph> | number> = [];
    for (const character of text) {
      if (entries.length) entries.push(1_000);
      entries.push(glyph(character));
    }
    firstPage.getOperatorList.mockResolvedValue({
      fnArray: [37, 44],
      argsArray: [["table", 8], [entries]],
    });
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 1,
        getPage: vi.fn(() => Promise.resolve(firstPage)),
        getDestination: vi.fn(),
        getPageIndex: vi.fn(),
      }),
    );

    const user = userEvent.setup();
    render(<PDFViewer file={file} />);
    await user.type(await openPdfSearch(), text);

    await waitFor(() => {
      const highlight = document.querySelector<HTMLElement>(".pdf-search-highlight");
      const pageElement = document.querySelector<HTMLElement>('[data-page-number="1"]');
      const scale = Number.parseFloat(pageElement?.style.width ?? "600") / 600;
      expect(Number.parseFloat(highlight?.style.width ?? "0")).toBeCloseTo(text.length * 8 * scale, 5);
    });
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "lets focus mode's Shift+F chord pass through the PDF viewer (%o)",
    async (modifiers) => {
      render(<PDFViewer file={file} />);
      await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
      const viewport = screen.getByLabelText(/PDF pages/);
      viewport.focus();
      const unhandled = fireEvent.keyDown(viewport, { key: "F", shiftKey: true, ...modifiers });
      expect(screen.queryByRole("searchbox", { name: "Search PDF" })).toBeNull();
      expect(unhandled).toBe(true);
    },
  );

  it.each([
    [false, "active-pane"],
    [false, "all-panes"],
    [true, "active-pane"],
    [true, "all-panes"],
  ] as const)("toggles focus from the PDF on macOS=%s with %s and preserves normal Find", async (isMacOS, layout) => {
    const originalConfig = window.config;
    Object.defineProperty(window, "config", { configurable: true, writable: true, value: { isMacOS } });
    const store = createStore();
    store.set(focusModeLayoutAtom, layout);
    store.set(activePaneIdAtom, "pdf-pane");
    store.set(workspacePanesAtom, [{ id: "pdf-pane", tabs: ["pdf-tab"], activeTabId: "pdf-tab", size: 1 }]);
    store.set(workspaceTabsByIdAtom, { "pdf-tab": createEditorTab("pdf-tab", createFileWorkspaceItemKey(file.path)) });
    const Harness = () => {
      useGlobalShortcuts();
      return <PDFViewer file={file} />;
    };
    try {
      render(
        <Provider store={store}>
          <Harness />
        </Provider>,
      );
      await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
      const viewport = screen.getByLabelText(/PDF pages/);
      const modifiers = isMacOS ? { metaKey: true } : { ctrlKey: true };
      act(() => viewport.focus());
      fireEvent.keyDown(viewport, { key: "F", shiftKey: true, ...modifiers });
      expect(store.get(focusModePaneIdAtom)).toBe("pdf-pane");
      expect(screen.queryByRole("searchbox", { name: "Search PDF" })).toBeNull();
      fireEvent.keyDown(viewport, { key: "f", ...modifiers });
      const findInput = await screen.findByRole("searchbox", { name: "Search PDF" });
      fireEvent.change(findInput, { target: { value: "revenue" } });
      fireEvent.keyDown(findInput, { key: "f", ...modifiers });
      expect(screen.queryByRole("searchbox", { name: "Search PDF" })).toBeNull();
      await waitFor(() => expect(document.activeElement).toBe(viewport));
      expect(store.get(focusModePaneIdAtom)).toBe("pdf-pane");
      fireEvent.keyDown(viewport, { key: "F", shiftKey: true, ...modifiers });
      expect(store.get(focusModePaneIdAtom)).toBeNull();
      fireEvent.keyDown(viewport, { key: "f", ...modifiers });
      expect(await screen.findByRole("searchbox", { name: "Search PDF" })).toBeTruthy();
      // Toggle also closes when focus has moved back to the PDF viewport.
      act(() => viewport.focus());
      fireEvent.keyDown(viewport, { key: "f", ...modifiers });
      expect(screen.queryByRole("searchbox", { name: "Search PDF" })).toBeNull();
      fireEvent.keyDown(viewport, { key: "F", shiftKey: true, ...modifiers });
      expect(store.get(focusModePaneIdAtom)).toBe("pdf-pane");
      fireEvent.keyDown(viewport, { key: "Escape" });
      expect(store.get(focusModePaneIdAtom)).toBe("pdf-pane");
      fireEvent.keyDown(viewport, { key: "Escape" });
      expect(store.get(focusModePaneIdAtom)).toBeNull();
    } finally {
      window.config = originalConfig;
    }
  });

  it("reserves a remapped focus shortcut before PDF-local zoom handling", async () => {
    const originalConfig = window.config;
    Object.defineProperty(window, "config", {
      configurable: true,
      writable: true,
      value: { isMacOS: false, updateConfig: vi.fn().mockResolvedValue(undefined) },
    });
    const store = createStore();
    store.set(activePaneIdAtom, "pdf-pane");
    store.set(workspacePanesAtom, [{ id: "pdf-pane", tabs: ["pdf-tab"], activeTabId: "pdf-tab", size: 1 }]);
    store.set(workspaceTabsByIdAtom, { "pdf-tab": createEditorTab("pdf-tab", createFileWorkspaceItemKey(file.path)) });
    const Harness = () => {
      useGlobalShortcuts();
      return <PDFViewer file={file} />;
    };
    try {
      await saveKeyboardShortcuts({ "focus-mode": ["Mod+Equal"] });
      render(
        <Provider store={store}>
          <Harness />
        </Provider>,
      );
      await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
      const viewport = screen.getByLabelText(/PDF pages/);
      const scale = screen.getByText(/%$/u).textContent;
      fireEvent.keyDown(viewport, { key: "=", ctrlKey: true });
      expect(store.get(focusModePaneIdAtom)).toBe("pdf-pane");
      expect(screen.getByText(/%$/u).textContent).toBe(scale);
    } finally {
      await saveKeyboardShortcuts({});
      window.config = originalConfig;
    }
  });

  it("exposes keyboard-first page, search, and zoom navigation", async () => {
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
    expect(screen.queryByRole("searchbox", { name: "Search PDF" })).toBeNull();

    const viewport = screen.getByLabelText(/PDF pages/);
    expect(screen.getByRole("button", { name: "Previous page" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next page" })).toBeTruthy();
    viewport.focus();
    fireEvent.keyDown(viewport, { key: "f", ctrlKey: true });
    const searchInput = await screen.findByRole("searchbox", { name: "Search PDF" });
    await waitFor(() => expect(document.activeElement).toBe(searchInput));
    fireEvent.keyDown(searchInput, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("searchbox", { name: "Search PDF" })).toBeNull());

    fireEvent.keyDown(viewport, { key: "+" });
    expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBeGreaterThan(0);
    expect((screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2");

    fireEvent.keyDown(viewport, { key: "ArrowLeft" });
    expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("1");
  });

  it("routes native primary-modifier zoom shortcuts to the focused PDF viewer", async () => {
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
    // The page count is available before the actual page size replaces the fallback fit scale.
    await waitFor(() => expect(pdfMocks.render).toHaveBeenCalled());

    const viewport = screen.getByLabelText(/PDF pages/);
    const pages = document.querySelector<HTMLElement>(".pdf-viewer-pages");
    expect(pages).toBeTruthy();
    if (!pages) return;

    const fitWidthScale = Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10);
    fireEvent.pointerDown(pages);
    expect(nativeShortcutMocks.setPdfViewerShortcutFocus).toHaveBeenLastCalledWith(true);
    expect(document.activeElement).toBe(viewport);

    act(() => nativeShortcutMocks.callback?.("in"));
    expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBeGreaterThan(fitWidthScale);

    act(() => nativeShortcutMocks.callback?.("reset"));
    expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBe(fitWidthScale);

    act(() => nativeShortcutMocks.callback?.("out"));
    expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBeLessThan(fitWidthScale);

    fireEvent.pointerDown(document.body);
    expect(nativeShortcutMocks.setPdfViewerShortcutFocus).toHaveBeenLastCalledWith(false);
  });

  it("keeps the point under the cursor anchored when zooming deep into a document", async () => {
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());

    const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
    const secondPage = document.querySelector<HTMLElement>('[data-page-number="2"]');
    expect(secondPage).toBeTruthy();
    if (!secondPage) return;

    Object.defineProperties(secondPage, {
      offsetLeft: { configurable: true, get: () => 24 },
      offsetTop: {
        configurable: true,
        get: () => 16 + 80 * (Number.parseFloat(secondPage.style.height) + 18),
      },
      offsetWidth: { configurable: true, get: () => Number.parseFloat(secondPage.style.width) },
      offsetHeight: { configurable: true, get: () => Number.parseFloat(secondPage.style.height) },
    });

    const previousElementFromPoint = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      value: () => secondPage,
    });

    try {
      const localY = 260;
      const pointWithinPage = 420;
      viewport.scrollTop = secondPage.offsetTop + pointWithinPage - localY;
      const relativePoint = pointWithinPage / secondPage.offsetHeight;
      const zoomBefore = Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10);

      const zoomEvent = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: -100,
        clientX: 300,
        clientY: localY,
      });
      expect(viewport.dispatchEvent(zoomEvent)).toBe(false);
      expect(zoomEvent.defaultPrevented).toBe(true);
      await waitFor(() =>
        expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBeGreaterThan(zoomBefore),
      );

      const anchoredPoint = viewport.scrollTop + localY - secondPage.offsetTop;
      expect(anchoredPoint).toBeCloseTo(secondPage.offsetHeight * relativePoint, 5);
    } finally {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: previousElementFromPoint,
      });
    }
  });

  it("uses the nearest page as a bounded zoom anchor when the pointer is between pages", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    const pageCount = 80;
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: pageCount,
        getPage: vi.fn((pageNumber: number) => Promise.resolve(page(pageNumber))),
        getDestination: vi.fn(),
        getPageIndex: vi.fn(),
      }),
    );
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText(`/ ${pageCount}`)).toBeTruthy());

    const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
    const pages = document.querySelector<HTMLElement>(".pdf-viewer-pages");
    const pageElements = Array.from(document.querySelectorAll<HTMLElement>("[data-page-number]"));
    expect(pages).toBeTruthy();
    expect(pageElements).toHaveLength(pageCount);
    if (!pages) return;

    Object.defineProperty(viewport, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 }) as DOMRect,
    });
    pageElements.forEach((element, index) => {
      Object.defineProperties(element, {
        offsetLeft: { configurable: true, get: () => 24 },
        offsetTop: {
          configurable: true,
          get: () => 16 + index * (Number.parseFloat(element.style.height) + 18),
        },
        offsetWidth: { configurable: true, get: () => Number.parseFloat(element.style.width) },
        offsetHeight: { configurable: true, get: () => Number.parseFloat(element.style.height) },
        getBoundingClientRect: {
          configurable: true,
          value: () => {
            const top = element.offsetTop - viewport.scrollTop;
            const left = element.offsetLeft - viewport.scrollLeft;
            return {
              left,
              top,
              right: left + element.offsetWidth,
              bottom: top + element.offsetHeight,
              width: element.offsetWidth,
              height: element.offsetHeight,
            } as DOMRect;
          },
        },
      });
    });

    const anchorPage = pageElements[59];
    const localY = 300;
    viewport.scrollTop = anchorPage.offsetTop + anchorPage.offsetHeight + 9 - localY;
    const originalElementFromPoint = document.elementFromPoint;
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => pages });

    try {
      fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -100, clientX: 300, clientY: localY });
      await waitFor(() =>
        expect(viewport.scrollTop).toBeCloseTo(anchorPage.offsetTop + anchorPage.offsetHeight - localY, 4),
      );
    } finally {
      Object.defineProperty(document, "elementFromPoint", {
        configurable: true,
        value: originalElementFromPoint,
      });
    }
  });

  it("does not turn passive page tracking into an automatic scroll loop at minimum zoom", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    const pageCount = 30;
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: pageCount,
        getPage: vi.fn((pageNumber: number) => Promise.resolve(page(pageNumber))),
        getDestination: vi.fn(),
        getPageIndex: vi.fn(),
      }),
    );
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText(`/ ${pageCount}`)).toBeTruthy());

    const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
    const pages = document.querySelector<HTMLElement>(".pdf-viewer-pages");
    const pageElements = Array.from(document.querySelectorAll<HTMLElement>("[data-page-number]"));
    expect(pages).toBeTruthy();
    if (!pages) return;

    fireEvent.pointerDown(pages);
    act(() => {
      for (let index = 0; index < 20; index += 1) nativeShortcutMocks.callback?.("out");
    });
    await waitFor(() => expect(screen.getByText("25%")).toBeTruthy());

    pageElements.forEach((element, index) => {
      Object.defineProperties(element, {
        offsetTop: {
          configurable: true,
          get: () => 16 + index * (Number.parseFloat(element.style.height) + 18),
        },
        offsetHeight: { configurable: true, get: () => Number.parseFloat(element.style.height) },
      });
    });

    const requestedScrollTop = pageElements[12].offsetTop + 30;
    viewport.scrollTop = requestedScrollTop;
    fireEvent.scroll(viewport);

    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).not.toBe("1"),
    );
    expect(viewport.scrollTop).toBe(requestedScrollTop);
  });

  it("coalesces passive page tracking while the viewport keeps scrolling", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    const pageCount = 40;
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: pageCount,
        getPage: vi.fn((pageNumber: number) => Promise.resolve(page(pageNumber))),
        getDestination: vi.fn(),
        getPageIndex: vi.fn(),
      }),
    );
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText(`/ ${pageCount}`)).toBeTruthy());

    // Establish navigation before measuring scroll tracking, independently of async restoration.
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Page number" })).toHaveProperty("value", "2"));

    const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;
    const pageElements = Array.from(document.querySelectorAll<HTMLElement>("[data-page-number]"));
    let offsetTopReads = 0;
    pageElements.forEach((element, index) => {
      Object.defineProperties(element, {
        offsetTop: {
          configurable: true,
          get: () => {
            offsetTopReads += 1;
            return 16 + index * 818;
          },
        },
        offsetHeight: { configurable: true, get: () => 800 },
      });
    });

    offsetTopReads = 0;
    viewport.scrollTop = 16 + 20 * 818;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      for (let index = 0; index < 6; index += 1) {
        fireEvent.scroll(viewport);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5);
        });
      }
      expect(offsetTopReads).toBe(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(screen.getByRole("textbox", { name: "Page number" })).toHaveProperty("value", "21");
      expect(offsetTopReads).toBeLessThan(35);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reveals an active search fragment outside the viewport", async () => {
    const originalBounds = HTMLElement.prototype.getBoundingClientRect;
    Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
      configurable: true,
      value(this: HTMLElement) {
        if (this.classList.contains("pdf-viewer-viewport")) {
          return { left: 0, top: 100, right: 900, bottom: 800, width: 900, height: 700 } as DOMRect;
        }
        if (this.classList.contains("pdf-search-highlight-active")) {
          return { left: 40, top: 820, right: 100, bottom: 840, width: 60, height: 20 } as DOMRect;
        }
        return originalBounds.call(this);
      },
    });

    try {
      const user = userEvent.setup();
      render(<PDFViewer file={file} />);
      await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
      const viewport = screen.getByLabelText(/PDF pages/) as HTMLElement;

      await user.type(await openPdfSearch(), "revenue");
      await waitFor(() => expect(viewport.scrollTop).toBe(380));
    } finally {
      Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", {
        configurable: true,
        value: originalBounds,
      });
    }
  });

  it("does not index document text until search is used, then indexes pages sequentially", async () => {
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    const firstPage = page(1);
    const secondPage = page(2);
    const document = {
      isPureXfa: false,
      numPages: 2,
      getPage: vi.fn((pageNumber: number) => Promise.resolve(pageNumber === 1 ? firstPage : secondPage)),
      getDestination: vi.fn(),
      getPageIndex: vi.fn(),
    };
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor(document));
    const user = userEvent.setup();
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());

    expect(firstPage.getTextContent).not.toHaveBeenCalled();
    expect(secondPage.getTextContent).not.toHaveBeenCalled();
    expect(screen.queryByText(/Indexing text/)).toBeNull();

    await user.type(await openPdfSearch(), "missing");
    await waitFor(() => expect(secondPage.getTextContent).toHaveBeenCalledTimes(1));
    expect(firstPage.getTextContent).toHaveBeenCalledTimes(1);
    expect(firstPage.getTextContent.mock.invocationCallOrder[0]).toBeLessThan(
      secondPage.getTextContent.mock.invocationCallOrder[0],
    );
  });

  it("fits the current page dimensions when a document mixes portrait and landscape pages", async () => {
    const document = {
      isPureXfa: false,
      numPages: 2,
      getPage: vi.fn((pageNumber: number) =>
        Promise.resolve(pageNumber === 1 ? page(1, 600, 800) : page(2, 1_200, 600)),
      ),
      getDestination: vi.fn(),
      getPageIndex: vi.fn(),
    };
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor(document));
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(screen.getByText("/ 2")).toBeTruthy());
    const portraitScale = Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10);

    fireEvent.keyDown(screen.getByLabelText(/PDF pages/), { key: "ArrowRight" });
    await waitFor(() =>
      expect(Number.parseInt(screen.getByText(/%$/u).textContent ?? "0", 10)).toBeLessThan(portraitScale),
    );
  });

  it("uses the nested PDF viewport as the page visibility root", async () => {
    let observedRoot: Element | Document | null | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        private callback: IntersectionObserverCallback;
        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          this.callback = callback;
          observedRoot = options?.root;
        }
        observe(element: Element) {
          window.setTimeout(
            () =>
              this.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], this as never),
            0,
          );
        }
        disconnect() {}
        unobserve() {}
      },
    );

    render(<PDFViewer file={file} />);
    const viewport = screen.getByLabelText(/PDF pages/);
    await waitFor(() => expect(observedRoot).toBe(viewport));
  });

  it("paints one page at a time, follows the viewport, and releases a paint superseded by zoom", async () => {
    const resetLayout = mockPdfPageLayout();
    const firstPaint = Promise.withResolvers<void>();
    const thirdPaint = Promise.withResolvers<void>();
    const cancelThirdPaint = vi.fn(() => thirdPaint.reject(new Error("Render cancelled")));
    const firstRender = vi.fn(() => ({ promise: firstPaint.promise, cancel: firstPaint.resolve }));
    const secondRender = vi.fn(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
    const thirdRender = vi.fn<(options: { canvas: HTMLCanvasElement }) => ReturnType<typeof secondRender>>(() => ({
      promise: Promise.resolve(),
      cancel: vi.fn(),
    }));
    thirdRender.mockReturnValueOnce({ promise: thirdPaint.promise, cancel: cancelThirdPaint });
    const pages = [firstRender, secondRender, thirdRender].map((render, index) => ({
      ...page(index + 1),
      render,
    }));
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({ numPages: 3, getPage: (pageNumber: number) => Promise.resolve(pages[pageNumber - 1]) }),
    );

    try {
      render(<PDFViewer file={file} initialViewState={{ scale: 1, zoomMode: "custom" }} />);
      const viewport = screen.getByLabelText(/PDF pages/);
      const thirdPage = await waitFor(() => {
        const element = viewport.querySelector<HTMLElement>('[data-page-number="3"]');
        expect(element?.querySelector(".pdf-page-text span")).toBeTruthy();
        expect(firstRender).toHaveBeenCalledTimes(1);
        return element!;
      });
      expect(secondRender).not.toHaveBeenCalled();
      expect(thirdRender).not.toHaveBeenCalled();

      viewport.scrollTop = thirdPage.offsetTop;
      fireEvent.scroll(viewport);
      await act(async () => firstPaint.resolve());
      await waitFor(() => expect(thirdRender).toHaveBeenCalledTimes(1));
      expect(secondRender).not.toHaveBeenCalled();
      const abandonedCanvas = thirdRender.mock.calls[0][0].canvas;

      fireEvent.keyDown(viewport, { key: "+" });
      await waitFor(() => {
        const canvas = thirdPage.querySelector("canvas");
        expect(canvas?.width).toBe(Math.floor(600 * 1.15));
        expect(cancelThirdPaint).toHaveBeenCalledTimes(1);
        expect([abandonedCanvas.width, abandonedCanvas.height]).toEqual([0, 0]);
      });
    } finally {
      cleanup();
      resetLayout();
    }
  });

  it("renders PDF hyperlinks and routes external URLs through the safe application handler", async () => {
    const firstPage = page(1);
    firstPage.getAnnotations.mockResolvedValue([
      { id: "link-1", subtype: "Link", rect: [10, 700, 150, 730], url: "https://example.com/preface" },
      { id: "link-2", subtype: "Link", rect: [10, 650, 150, 680], dest: "appendix", titleObj: { str: "Appendix" } },
    ]);
    const document = {
      isPureXfa: false,
      numPages: 2,
      getPage: vi.fn((pageNumber: number) => Promise.resolve(pageNumber === 1 ? firstPage : page(2))),
      getDestination: vi.fn(() => Promise.resolve([1])),
      getPageIndex: vi.fn(),
    };
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor(document));
    render(<PDFViewer file={file} />);

    const link = await screen.findByRole("link", { name: "Open https://example.com/preface" });
    fireEvent.click(link);
    expect(nativeShortcutMocks.openExternalLink).toHaveBeenCalledWith("https://example.com/preface");

    fireEvent.click(screen.getByRole("link", { name: "Appendix" }));
    await waitFor(() =>
      expect((screen.getByRole("textbox", { name: "Page number" }) as HTMLInputElement).value).toBe("2"),
    );
  });

  it("shows a recoverable document-level fallback for pure XFA PDFs", async () => {
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({ isPureXfa: true, numPages: 1, getPage: vi.fn(() => Promise.resolve(page(1))) }),
    );
    render(<PDFViewer file={file} />);

    expect((await screen.findByRole("alert")).textContent).toContain("pure XFA form");
    expect(screen.getByRole("button", { name: "Open externally" })).toBeTruthy();
  });

  it("shows a page-level retry when rendering fails", async () => {
    pdfMocks.render.mockImplementationOnce(() => ({
      promise: Promise.reject(new Error("Canvas failed")),
      cancel: vi.fn(),
    }));
    render(<PDFViewer file={file} />);

    const retry = await screen.findByRole("button", { name: "Retry page" });
    const renderCount = pdfMocks.render.mock.calls.length;
    fireEvent.click(retry);
    await waitFor(() => expect(pdfMocks.render.mock.calls.length).toBeGreaterThan(renderCount));
  });

  it("dismisses a selection picker on either scroll axis and ignores its stale pointerup", async () => {
    render(<PDFViewer file={file} />);
    const { span, range } = await selectPdfPassage();
    await screen.findByLabelText("PDF selection actions");
    const viewport = screen.getByLabelText(/PDF pages/);
    fireEvent.pointerDown(span, { button: 0 });
    viewport.scrollLeft = 100;
    fireEvent.scroll(viewport);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.pointerUp(span);
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    await selectPdfPassage(10, 17);
    await screen.findByLabelText("PDF selection actions");
    viewport.scrollTop = 100;
    fireEvent.scroll(viewport);
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    window.getSelection()!.removeAllRanges();
  });

  it("returns Escape focus to the viewer without moving the reading position", async () => {
    render(<PDFViewer file={file} />);
    await selectPdfPassage();
    const picker = await screen.findByLabelText("PDF selection actions");
    const viewport = screen.getByLabelText(/PDF pages/);
    viewport.scrollTop = 250;
    fireEvent.keyDown(picker, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(viewport));
    expect(viewport.scrollTop).toBe(250);
    window.getSelection()!.removeAllRanges();
  });

  it("preserves an outside focus destination when dismissing the picker", async () => {
    render(
      <>
        <PDFViewer file={file} />
        <button type="button">Other pane</button>
      </>,
    );
    await selectPdfPassage();
    await screen.findByLabelText("PDF selection actions");
    const outside = screen.getByRole("button", { name: "Other pane" });
    fireEvent.pointerDown(outside, { button: 0 });
    outside.focus();
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    expect(document.activeElement).toBe(outside);
    window.getSelection()!.removeAllRanges();
  });

  it("keeps a keyboard-captured logical range while picker focus collapses native selection", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<PDFViewer file={file} />);
    const { span, range } = await selectPdfPassage();
    fireEvent.keyDown(await screen.findByLabelText("PDF selection actions"), { key: "Escape" });
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.keyUp(span, { key: "ArrowRight", shiftKey: true });
    const copy = await screen.findByRole("button", { name: "Copy reference" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy reference" })));
    window.getSelection()!.removeAllRanges();
    fireEvent(document, new Event("selectionchange"));
    expect(screen.getByLabelText("PDF selection actions").dataset.state).toBe("open");
    fireEvent.click(copy);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("selection=0,0,0,9")));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/PDF pages/)));
  });

  it("invalidates the picker on resize, zoom, refresh and pane deactivation", async () => {
    const store = createStore();
    store.set(workspacePanesAtom, [
      { id: "pane-1", activeTabId: "pdf-tab", tabs: ["pdf-tab"], size: 1 },
      { id: "pane-2", activeTabId: null, tabs: [], size: 1 },
    ]);
    const view = render(
      <Provider store={store}>
        <PDFViewer file={file} tabId="pdf-tab" />
      </Provider>,
    );
    await selectPdfPassage();
    await screen.findByLabelText("PDF selection actions");
    fireEvent(window, new Event("resize"));
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    await selectPdfPassage(10, 17);
    await screen.findByLabelText("PDF selection actions");
    fireEvent.wheel(screen.getByLabelText(/PDF pages/), { ctrlKey: true, deltaY: -100 });
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    await selectPdfPassage();
    await screen.findByLabelText("PDF selection actions");
    view.rerender(
      <Provider store={store}>
        <PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 200 } }} tabId="pdf-tab" />
      </Provider>,
    );
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    await selectPdfPassage(10, 17);
    await screen.findByLabelText("PDF selection actions");
    act(() => store.set(activePaneIdAtom, "pane-2"));
    await waitFor(() => expect(screen.queryByLabelText("PDF selection actions")).toBeNull());
    window.getSelection()!.removeAllRanges();
  });

  it("routes a deliberate text click to passive highlight paint and restores its keyboard action", async () => {
    const store = savedReferenceFixture();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const action = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    const span = document.querySelector(".pdf-page-text span")!;
    Object.defineProperty(action, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 10, top: 10, right: 100, bottom: 30, width: 90, height: 20 }) as DOMRect,
    });
    window.getSelection()!.removeAllRanges();
    fireEvent.pointerDown(span, { button: 0, clientX: 50, clientY: 20 });
    fireEvent.pointerUp(span, { button: 0, clientX: 50, clientY: 20 });
    expect((await screen.findByLabelText("PDF reference actions")).dataset.state).toBe("open");
    fireEvent.keyDown(screen.getByLabelText("PDF reference actions"), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(action));
    fireEvent.click(action, { detail: 0 });
    await screen.findByLabelText("PDF reference actions");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy reference" })));
  });

  it("tracks saved-reference hover through the text layer and clears it on leaving, scrolling and dragging", async () => {
    const store = savedReferenceFixture();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const action = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    Object.defineProperty(action, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 10, top: 10, right: 100, bottom: 30, width: 90, height: 20 }) as DOMRect,
    });
    const viewer = screen.getByLabelText(`PDF viewer for ${file.filename}`);
    const viewport = screen.getByLabelText(/PDF pages/);
    const span = document.querySelector(".pdf-page-text span")!;
    window.getSelection()!.removeAllRanges();
    fireEvent.pointerMove(span, { clientX: 50, clientY: 20 });
    expect(viewer.hasAttribute("data-reference-hover")).toBe(true);
    fireEvent.pointerMove(span, { clientX: 110, clientY: 40 });
    expect(viewer.hasAttribute("data-reference-hover")).toBe(false);
    fireEvent.pointerMove(span, { clientX: 50, clientY: 20 });
    expect(viewer.hasAttribute("data-reference-hover")).toBe(true);
    fireEvent.pointerLeave(viewer);
    expect(viewer.hasAttribute("data-reference-hover")).toBe(false);
    fireEvent.pointerMove(span, { clientX: 50, clientY: 20 });
    expect(viewer.hasAttribute("data-reference-hover")).toBe(true);
    fireEvent.scroll(viewport);
    expect(viewer.hasAttribute("data-reference-hover")).toBe(false);
    fireEvent.pointerMove(span, { clientX: 50, clientY: 20 });
    expect(viewer.hasAttribute("data-reference-hover")).toBe(true);
    fireEvent.pointerDown(span, { button: 0, clientX: 50, clientY: 20 });
    fireEvent.pointerMove(span, { clientX: 65, clientY: 20 });
    expect(viewer.hasAttribute("data-reference-hover")).toBe(false);
    const range = document.createRange();
    range.setStart(span.firstChild!, 0);
    range.setEnd(span.firstChild!, 17);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    expect(window.getSelection()!.toString()).toBe("Quarterly revenue");
    fireEvent.pointerUp(span, { button: 0, clientX: 150, clientY: 20 });
    expect((await screen.findByLabelText("PDF selection actions")).dataset.state).toBe("open");
    expect(screen.queryByLabelText("PDF reference actions")).toBeNull();
    window.getSelection()!.removeAllRanges();
  });

  it("lets dragging from a saved highlight create a fresh selection instead of saved actions", async () => {
    const store = savedReferenceFixture();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const action = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    Object.defineProperty(action, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ left: 10, top: 10, right: 100, bottom: 30, width: 90, height: 20 }) as DOMRect,
    });
    const span = document.querySelector(".pdf-page-text span")!;
    const range = document.createRange();
    range.setStart(span.firstChild!, 0);
    range.setEnd(span.firstChild!, 17);
    window.getSelection()!.removeAllRanges();
    fireEvent.pointerDown(span, { button: 0, clientX: 50, clientY: 20 });
    fireEvent.pointerMove(span, { clientX: 150, clientY: 20 });
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.pointerUp(span, { button: 0, clientX: 150, clientY: 20 });
    expect((await screen.findByLabelText("PDF selection actions")).dataset.state).toBe("open");
    expect(screen.queryByLabelText("PDF reference actions")).toBeNull();
    window.getSelection()!.removeAllRanges();
  });

  it("keeps a newer saved-reference picker open when an older copy finishes", async () => {
    let finish!: () => void;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(
          () =>
            new Promise<void>((resolve) => {
              finish = resolve;
            }),
        ),
      },
    });
    const store = savedReferenceFixture();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const action = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    fireEvent.click(action);
    fireEvent.click(screen.getByRole("button", { name: "Copy reference" }));
    fireEvent.keyDown(screen.getByLabelText("PDF reference actions"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("PDF reference actions")).toBeNull());
    fireEvent.click(action);
    await screen.findByLabelText("PDF reference actions");
    await act(async () => finish());
    expect(screen.getByLabelText("PDF reference actions").dataset.state).toBe("open");
    expect(screen.getByRole("button", { name: "Copy reference" }).textContent).toBe("Copy reference");
  });

  it("fits a shorter current page without using the first page height", async () => {
    const onViewStateChange = vi.fn();
    pdfMocks.getDocument.mockReturnValue(
      loadingTaskFor({
        isPureXfa: false,
        numPages: 2,
        getPage: vi.fn((number: number) => Promise.resolve(number === 1 ? page(1, 600, 1600) : page(2, 600, 400))),
      }),
    );
    render(
      <PDFViewer
        file={file}
        initialPage={2}
        initialViewState={{ zoomMode: "page" }}
        onViewStateChange={onViewStateChange}
      />,
    );
    await waitFor(() => expect(document.querySelectorAll(".pdf-page-text span").length).toBe(2));
    await waitFor(() => expect(onViewStateChange.mock.calls.at(-1)?.[0].scale).toBeCloseTo(1.42, 2));
  });

  it.each(["annotation=23R", "selection=0,10,0,17"])(
    "keeps a visible %s stationary across repeated clicks and returns after scrolling away",
    async (locator) => {
      const { store } = embeddedReferenceFixture();
      const note = { ...file, id: "/notes/n.md", path: "/notes/n.md", relativePath: "n.md", mimeType: "text/markdown" };
      const destination = "documents/report.pdf#page=1&" + locator;
      store.set(fileTreeAtom, [file, note]);
      window.api.queryPdfReferences = vi
        .fn()
        .mockResolvedValue([
          { notePath: note.path, noteRelativePath: note.relativePath, destination, label: "Result", line: 1 },
        ]);
      render(
        <Provider store={store}>
          <PDFViewer file={file} initialViewState={{ scale: 2, zoomMode: "custom" }} />
        </Provider>,
      );
      const mark = await screen.findByRole("button", {
        name: "Open PDF highlight actions, annotation " + (locator.startsWith("annotation") ? 1 : 2),
      });
      const viewport = screen.getByLabelText(/PDF pages/);
      const measured = vi
        .spyOn(mark, "getBoundingClientRect")
        .mockImplementation(() => new DOMRect(700 - viewport.scrollLeft, 800 - viewport.scrollTop, 60, 20));
      viewport.scrollLeft = 83;
      viewport.scrollTop = 618;
      const visit = async () => {
        measured.mockClear();
        act(() => dispatchPdfDeepLink({ ...parsePdfDeepLink(destination)!, path: file.path }));
        expect(screen.queryByText("Opening the linked page…")).toBeNull();
        await waitFor(() => expect(measured).toHaveBeenCalled());
      };
      for (let i = 0; i < 3; i++) {
        await visit();
        expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([83, 618]);
      }
      viewport.scrollTop = 0;
      await visit();
      expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([83, 460]);
    },
  );

  it("reveals search and note fragments on both axes after horizontal panning", async () => {
    const originalBounds = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("pdf-viewer-viewport"))
        return { left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 } as DOMRect;
      if (this.classList.contains("pdf-search-highlight")) {
        const viewport = this.closest(".pdf-viewer-viewport")!;
        return {
          left: 700 - viewport.scrollLeft,
          top: 800 - viewport.scrollTop,
          right: 760 - viewport.scrollLeft,
          bottom: 820 - viewport.scrollTop,
          width: 60,
          height: 20,
        } as DOMRect;
      }
      return originalBounds.call(this);
    });
    try {
      render(<PDFViewer file={file} initialViewState={{ scale: 3, zoomMode: "custom" }} />);
      await waitFor(() => expect(document.querySelectorAll(".pdf-page-text span").length).toBe(2));
      const viewport = screen.getByLabelText(/PDF pages/);
      viewport.scrollLeft = 1000;
      await userEvent.setup().type(await openPdfSearch(), "revenue");
      await waitFor(() => expect(viewport.scrollLeft).toBe(280));
      expect(viewport.scrollTop).toBe(460);
      fireEvent.keyDown(screen.getByRole("searchbox", { name: "Search PDF" }), { key: "Escape" });
      viewport.scrollLeft = 1000;
      const destination = parsePdfDeepLink("documents/report.pdf#page=1&selection=0,0,0,9")!;
      act(() => dispatchPdfDeepLink({ ...destination, path: file.path }));
      await waitFor(() => expect(viewport.scrollLeft).toBe(280));
      expect(viewport.scrollTop).toBe(460);
    } finally {
      bounds.mockRestore();
    }
  });

  it("does not reveal a pending search after manual scrolling", async () => {
    let finish!: (value: MockOperatorList) => void;
    const first = page(1);
    first.getOperatorList.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor({ numPages: 1, getPage: vi.fn(() => Promise.resolve(first)) }));
    const originalBounds = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("pdf-viewer-viewport"))
        return { left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 } as DOMRect;
      if (this.classList.contains("pdf-search-highlight")) {
        const viewport = this.closest(".pdf-viewer-viewport")!;
        return {
          left: 700 - viewport.scrollLeft,
          top: 800 - viewport.scrollTop,
          right: 760 - viewport.scrollLeft,
          bottom: 820 - viewport.scrollTop,
          width: 60,
          height: 20,
        } as DOMRect;
      }
      return originalBounds.call(this);
    });
    try {
      render(<PDFViewer file={file} />);
      await userEvent.setup().type(await openPdfSearch(), "revenue");
      await waitFor(() => expect(first.getOperatorList).toHaveBeenCalled());
      const viewport = screen.getByLabelText(/PDF pages/);
      viewport.scrollLeft = 1000;
      fireEvent.wheel(viewport, { deltaY: 100 });
      await act(async () => finish({ fnArray: [], argsArray: [] }));
      await waitFor(() => expect(document.querySelector(".pdf-search-highlight-active")).toBeTruthy());
      expect(viewport.scrollLeft).toBe(1000);
    } finally {
      bounds.mockRestore();
    }
  });

  it("abandons a delayed deep-link page when manual navigation supersedes it", async () => {
    let finish!: (value: ReturnType<typeof page>) => void;
    const getPage = vi.fn((number: number) =>
      number === 1
        ? Promise.resolve(page(1))
        : new Promise<ReturnType<typeof page>>((resolve) => {
            finish = resolve;
          }),
    );
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor({ numPages: 2, getPage }));
    render(<PDFViewer file={file} />);
    await waitFor(() => expect(document.querySelector(".pdf-page-text span")).toBeTruthy());
    act(() => dispatchPdfDeepLink({ path: file.path, page: 2 }));
    await waitFor(() => expect(getPage).toHaveBeenCalledWith(2));
    fireEvent.wheel(screen.getByLabelText(/PDF pages/), { deltaY: 100 });
    await act(async () => finish(page(2)));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("1");
    expect(screen.queryByText("Opening linked page…")).toBeNull();
  });

  it("reveals a fragment whose geometry becomes ready after the former two-second deadline", async () => {
    let finish!: (value: MockOperatorList) => void;
    const first = page(1);
    first.getOperatorList.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    pdfMocks.getDocument.mockReturnValue(loadingTaskFor({ numPages: 1, getPage: vi.fn(() => Promise.resolve(first)) }));
    const originalBounds = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("pdf-viewer-viewport"))
        return { left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 } as DOMRect;
      if (this.classList.contains("pdf-search-highlight")) {
        const viewport = this.closest(".pdf-viewer-viewport")!;
        return {
          left: 700 - viewport.scrollLeft,
          top: 800 - viewport.scrollTop,
          right: 760 - viewport.scrollLeft,
          bottom: 820 - viewport.scrollTop,
          width: 60,
          height: 20,
        } as DOMRect;
      }
      return originalBounds.call(this);
    });
    try {
      render(<PDFViewer file={file} />);
      const search = await openPdfSearch();
      await waitFor(() => expect(document.querySelector(".pdf-page-text span")).toBeTruthy());
      const viewport = screen.getByLabelText(/PDF pages/);
      viewport.scrollLeft = 1000;
      fireEvent.change(search, { target: { value: "revenue" } });
      await waitFor(() => expect(first.getOperatorList).toHaveBeenCalled());
      vi.useFakeTimers();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500);
      });
      expect(document.querySelector(".pdf-search-highlight-active")).toBeNull();
      await act(async () => finish({ fnArray: [], argsArray: [] }));
      expect(document.querySelector(".pdf-search-highlight-active")).toBeTruthy();
      expect(viewport.scrollLeft).toBe(280);
      expect(viewport.scrollTop).toBe(460);
    } finally {
      vi.useRealTimers();
      bounds.mockRestore();
    }
  });

  it("keeps saved actions open while focus and scrolling stay inside its portal", async () => {
    const store = savedReferenceFixture();
    render(
      <Provider store={store}>
        <PDFViewer file={file} />
      </Provider>,
    );
    const action = await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    fireEvent.click(action);
    const picker = await screen.findByLabelText("PDF reference actions");
    const copy = screen.getByRole("button", { name: "Copy reference" });
    fireEvent.pointerDown(copy, { button: 0 });
    copy.focus();
    window.getSelection()!.removeAllRanges();
    fireEvent(document, new Event("selectionchange"));
    fireEvent.scroll(picker);
    expect(picker.dataset.state).toBe("open");
    expect(nativeShortcutMocks.setPdfViewerShortcutFocus.mock.calls.at(-1)?.[0]).toBe(true);
  });

  it("reveals a sole search result again after manually scrolling away", async () => {
    const originalBounds = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("pdf-viewer-viewport"))
        return { left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 } as DOMRect;
      if (this.classList.contains("pdf-search-highlight")) {
        const viewport = this.closest(".pdf-viewer-viewport")!;
        return {
          left: 700 - viewport.scrollLeft,
          top: 800 - viewport.scrollTop,
          right: 760 - viewport.scrollLeft,
          bottom: 820 - viewport.scrollTop,
          width: 60,
          height: 20,
        } as DOMRect;
      }
      return originalBounds.call(this);
    });
    try {
      render(<PDFViewer file={file} initialViewState={{ scale: 3, zoomMode: "custom" }} />);
      await waitFor(() => expect(document.querySelectorAll(".pdf-page-text span").length).toBe(2));
      const viewport = screen.getByLabelText(/PDF pages/);
      const search = await openPdfSearch();
      viewport.scrollLeft = 1000;
      fireEvent.change(search, { target: { value: "revenue" } });
      await screen.findByText("1 / 1");
      await waitFor(() => expect(viewport.scrollLeft).toBe(280));
      fireEvent.wheel(viewport, { deltaY: 100 });
      viewport.scrollLeft = 1000;
      viewport.scrollTop = 0;
      fireEvent.click(screen.getByRole("button", { name: "Next search result" }));
      await waitFor(() => expect(viewport.scrollLeft).toBe(280));
      expect(viewport.scrollTop).toBe(460);
      fireEvent.wheel(viewport, { deltaY: 100 });
      viewport.scrollLeft = 1000;
      viewport.scrollTop = 0;
      fireEvent.keyDown(search, { key: "Enter", shiftKey: true });
      await waitFor(() => expect(viewport.scrollLeft).toBe(280));
      expect(viewport.scrollTop).toBe(460);
    } finally {
      bounds.mockRestore();
    }
  });
});

it.each(["rejection", "xfa"])("releases unusable task while fallback remains (%s)", async (kind) => {
  const destroy = vi.fn(async () => {});
  const reply = Promise.withResolvers<object>();
  const task = { ...loadingTaskFor({}), promise: reply.promise, destroy };
  pdfMocks.getDocument.mockReturnValueOnce(task);
  const { unmount } = render(<PDFViewer file={file} />);
  await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledOnce());
  await act(async () => {
    if (kind === "rejection") reply.reject(new Error("broken PDF"));
    else reply.resolve({ isPureXfa: true, numPages: 1 });
  });
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(destroy).toHaveBeenCalledOnce();
  unmount();
  expect(destroy).toHaveBeenCalledOnce();
});
it.each(
  (["unmount", "path change", "refresh"] as const).flatMap((cancellation) =>
    (["failure", "throw"] as const).map((outcome) => ({ cancellation, outcome })),
  ),
)("does not fall back after cancelled annotation $outcome on $cancellation", async ({ cancellation, outcome }) => {
  const read = Promise.withResolvers<{ success: false; error: string }>();
  const annotations = vi
    .fn()
    .mockImplementationOnce(() => read.promise)
    .mockResolvedValue({
      success: true,
      content: new Uint8Array([37, 80, 68, 70]),
      version: { mtimeMs: 2, sizeBytes: 4 },
      annotations: [],
    });
  window.api.readPdfAnnotations = annotations;
  const { unmount, rerender } = render(<PDFViewer file={file} />);
  await waitFor(() => expect(annotations).toHaveBeenCalledOnce());
  if (cancellation === "unmount") unmount();
  else {
    const next =
      cancellation === "path change"
        ? { ...file, path: "/notes/next.pdf", filename: "next.pdf", relativePath: "next.pdf" }
        : { ...file, version: { mtimeMs: 2, sizeBytes: 4 } };
    rerender(<PDFViewer file={next} />);
    await waitFor(() => expect(annotations).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledOnce());
  }
  await act(async () => {
    if (outcome === "throw") read.reject(new Error("cancelled"));
    else read.resolve({ success: false, error: "cancelled" });
  });
  expect(fileCommands.readBinaryFile).not.toHaveBeenCalled();
  expect(pdfMocks.getDocument).toHaveBeenCalledTimes(cancellation === "unmount" ? 0 : 1);
});
it("ignores late password after failed load", async () => {
  const reply = Promise.withResolvers<object>();
  const task = {
    ...loadingTaskFor({}),
    promise: reply.promise,
    onPassword: null as PDFDocumentLoadingTask["onPassword"] | null,
  };
  pdfMocks.getDocument.mockReturnValueOnce(task);
  const { unmount } = render(<PDFViewer file={file} />);
  await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledOnce());
  const latePassword = task.onPassword!;
  expect(latePassword).toBeTypeOf("function");
  await act(async () => {
    reply.reject(new Error("broken PDF"));
  });
  expect(await screen.findByRole("alert")).toBeTruthy();
  await act(async () => {
    latePassword(vi.fn(), 1);
  });
  expect(screen.queryByLabelText("PDF password")).toBeNull();
  unmount();
});
it("an old indexing job cannot publish into a different file", async () => {
  const text = Promise.withResolvers<MockTextContent>();
  const oldPage = page(1);
  oldPage.getTextContent.mockImplementation(() => text.promise);
  const first = { numPages: 1, getPage: async () => oldPage };
  const second = { numPages: 1, getPage: async () => page(2) };
  pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor(first)).mockReturnValueOnce(loadingTaskFor(second));
  const { rerender } = render(<PDFViewer file={file} />);
  const search = await openPdfSearch();
  fireEvent.change(search, { target: { value: "revenue" } });
  await screen.findByText("Searching…");
  await waitFor(() => expect(oldPage.getTextContent).toHaveBeenCalled());
  rerender(<PDFViewer file={{ ...file, path: "/notes/next.pdf", filename: "next.pdf", relativePath: "next.pdf" }} />);
  await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole("searchbox")).toBeNull();
  const next = await openPdfSearch();
  expect(next.value).toBe("");
  fireEvent.change(next, { target: { value: "revenue" } });
  await screen.findByText("No results");
  await act(async () => {
    text.resolve(await page(1).getTextContent());
  });
  expect(screen.getByText("No results")).toBeTruthy();
  fireEvent.change(next, { target: { value: "Appendix" } });
  await screen.findByText("1 / 1");
});
it("failed replacement and late task callbacks cannot displace the displayed page", async () => {
  const visibleDestroy = vi.fn(async () => {});
  const doc = { numPages: 1, getPage: async () => page(1) };
  pdfMocks.getDocument.mockReturnValueOnce({ ...loadingTaskFor(doc), destroy: visibleDestroy });
  const { rerender, unmount } = render(<PDFViewer file={file} />);
  await waitFor(() => expect(document.querySelector(".pdf-page-canvas canvas")).toBeTruthy());
  const canvas = document.querySelector(".pdf-page-canvas canvas")!;
  const next = Promise.withResolvers<object>();
  const failedDestroy = vi.fn(async () => {});
  const task = {
    ...loadingTaskFor({}),
    promise: next.promise,
    destroy: failedDestroy,
    onPassword: null as PDFDocumentLoadingTask["onPassword"] | null,
    onProgress: null as PDFDocumentLoadingTask["onProgress"] | null,
  };
  pdfMocks.getDocument.mockReturnValueOnce(task);
  rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 2, sizeBytes: 8 } }} />);
  await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
  const latePassword = task.onPassword!;
  const lateProgress = task.onProgress!;
  expect(latePassword).toBeTypeOf("function");
  expect(lateProgress).toBeTypeOf("function");
  await act(async () => {
    next.reject(new Error("Cannot open replacement"));
  });
  await screen.findByText("Cannot open replacement");
  expect(failedDestroy).toHaveBeenCalledOnce();
  await act(async () => {
    latePassword(vi.fn(), 1);
    lateProgress({ loaded: 1, total: 99 });
  });
  expect(screen.queryByLabelText("PDF password")).toBeNull();
  expect(screen.getByText("Cannot open replacement")).toBeTruthy();
  expect(canvas.isConnected).toBe(true);
  expect(visibleDestroy).not.toHaveBeenCalled();
  unmount();
  expect(visibleDestroy).toHaveBeenCalledOnce();
  expect(failedDestroy).toHaveBeenCalledOnce();
});
it("deduplicates reads and reuses an index until document changes", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const first = page(1),
    second = page(2);
  const getPage = vi.fn(async (n: number) => (n === 1 ? first : second));
  const oldDoc = { numPages: 2, getPage };
  pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor(oldDoc));
  const { rerender } = render(<PDFViewer file={file} />);
  await screen.findByText("/ 2");
  const search = await openPdfSearch();
  fireEvent.change(search, { target: { value: "revenue" } });
  await screen.findByText("1 / 1");
  fireEvent.change(search, { target: { value: "Appendix" } });
  await screen.findByText("1 / 1");
  expect(first.getTextContent).toHaveBeenCalledOnce();
  expect(second.getTextContent).toHaveBeenCalledOnce();
  expect(getPage.mock.calls.map(([n]) => n)).toEqual([1, 2]);
  const newer = page(1);
  pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor({ numPages: 1, getPage: async () => newer }));
  rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 5, sizeBytes: 100 } }} />);
  await screen.findByText("No results");
  expect(search.value).toBe("Appendix");
  expect(newer.getTextContent).toHaveBeenCalledOnce();
});
it("pending password request is cancelled once on switching files", async () => {
  const pending = Promise.withResolvers<object>();
  const destroy = vi.fn(async () => {});
  const unlock = vi.fn();
  const task = {
    ...loadingTaskFor({}),
    promise: pending.promise,
    destroy,
    onPassword: null as PDFDocumentLoadingTask["onPassword"] | null,
  };
  pdfMocks.getDocument.mockReturnValueOnce(task);
  const { rerender, unmount } = render(<PDFViewer file={file} />);
  await waitFor(() => expect(task.onPassword).toBeTypeOf("function"));
  await act(async () => {
    task.onPassword!(unlock, 1);
  });
  await screen.findByLabelText("PDF password");
  rerender(<PDFViewer file={{ ...file, path: "/notes/next.pdf", filename: "next.pdf", relativePath: "next.pdf" }} />);
  await screen.findByText("/ 2");
  expect(unlock).toHaveBeenCalledExactlyOnceWith(expect.any(Error));
  expect(destroy).toHaveBeenCalledOnce();
  await act(async () => {
    pending.reject(new Error("superseded"));
  });
  expect(screen.queryByLabelText("PDF password")).toBeNull();
  expect(screen.queryByText("superseded")).toBeNull();
  unmount();
  expect(destroy).toHaveBeenCalledOnce();
});

it("changing paths after search does not start another read from the previous PDF", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const first = page(1),
    second = page(2);
  pdfMocks.getDocument
    .mockReturnValueOnce(loadingTaskFor({ numPages: 1, getPage: async () => first }))
    .mockReturnValueOnce(loadingTaskFor({ numPages: 1, getPage: async () => second }));
  const { rerender } = render(<PDFViewer file={file} />);
  const search = await openPdfSearch();
  fireEvent.change(search, { target: { value: "revenue" } });
  await screen.findByText("1 / 1");
  expect(first.getTextContent).toHaveBeenCalledOnce();
  rerender(<PDFViewer file={{ ...file, path: "/notes/new.pdf", filename: "new.pdf", relativePath: "new.pdf" }} />);
  await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
  expect(first.getTextContent).toHaveBeenCalledOnce();
  expect(second.getTextContent).not.toHaveBeenCalled();
});

it("ignores password callbacks after successful adoption", async () => {
  const reply = Promise.withResolvers<object>();
  const task = {
    ...loadingTaskFor({}),
    promise: reply.promise,
    onPassword: null as PDFDocumentLoadingTask["onPassword"] | null,
  };
  pdfMocks.getDocument.mockReturnValueOnce(task);
  render(<PDFViewer file={file} />);
  await waitFor(() => expect(task.onPassword).toBeTypeOf("function"));
  const latePassword = task.onPassword!;
  await act(async () => {
    reply.resolve({ numPages: 1, getPage: async () => page(1) });
  });
  await screen.findByText("/ 1");
  await act(async () => {
    latePassword(vi.fn(), 1);
  });
  expect(screen.queryByLabelText("PDF password")).toBeNull();
});

const otherFile = {
  ...file,
  filename: "other.pdf",
  relativePath: "other.pdf",
  path: "/notes/other.pdf",
  id: "/notes/other.pdf",
};
const openMark = async () =>
  fireEvent.click(await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" }));
const colorButton = (name: string) => screen.findByRole("button", { name });
const savedMark = (n: number) => ({ success: true, annotationId: "23R", version: { mtimeMs: n, sizeBytes: 299 + n } });
it.each(["A first", "B first", "A rejects", "return to A"])(
  "isolates overlapping highlight saves (%s)",
  async (order) => {
    const { store, savePdfAnnotation, readPdfAnnotations, version } = embeddedReferenceFixture();
    const a = Promise.withResolvers(),
      b = Promise.withResolvers();
    savePdfAnnotation.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    const viewer = (f: typeof file) => (
      <Provider store={store}>
        <PDFViewer file={f} />
      </Provider>
    );
    const { rerender } = render(viewer(file));
    await openMark();
    fireEvent.click(await colorButton("green"));
    await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
    rerender(viewer(otherFile));
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
    if (order === "return to A") {
      rerender(viewer(file));
      await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(3));
    }
    await openMark();
    const purple = await colorButton("purple");
    expect(purple.hasAttribute("disabled")).toBe(false);
    fireEvent.click(purple);
    await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledTimes(2));
    expect(savePdfAnnotation.mock.calls[1][0]).toMatchObject({
      path: order === "return to A" ? file.path : otherFile.path,
      expectedVersion: version,
      color: "purple",
    });
    if (order === "B first") {
      await act(async () => b.resolve(savedMark(12)));
      await act(async () => a.resolve(savedMark(11)));
    } else {
      await act(async () => (order === "A rejects" ? a.reject(new Error("A failed")) : a.resolve(savedMark(11))));
      expect((await colorButton("Copy reference")).hasAttribute("disabled")).toBe(true);
      await act(async () => b.resolve(savedMark(12)));
    }
    expect((await colorButton("purple")).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(await colorButton("red"));
    await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledTimes(3));
    expect(savePdfAnnotation.mock.calls[2][0].expectedVersion).toEqual(savedMark(12).version);
    expect(readPdfAnnotations).toHaveBeenCalledTimes(order === "return to A" ? 3 : 2);
  },
);
it.each(["success", "failure"])("watcher reports external edit during save - %s", async (outcome) => {
  const { store, savePdfAnnotation, readPdfAnnotations, version } = embeddedReferenceFixture();
  const saving = Promise.withResolvers();
  savePdfAnnotation.mockReturnValueOnce(saving.promise);
  const viewer = (v: typeof version) => (
    <Provider store={store}>
      <PDFViewer file={{ ...file, version: v }} />
    </Provider>
  );
  const { rerender } = render(viewer(version));
  await openMark();
  fireEvent.click(await colorButton("green"));
  await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
  rerender(viewer(savedMark(99).version));
  expect(readPdfAnnotations).toHaveBeenCalledOnce();
  await act(async () => saving.resolve(outcome === "failure" ? { success: false, error: "error" } : savedMark(11)));
  await waitFor(() => expect(readPdfAnnotations).toHaveBeenCalledTimes(2));
  expect(screen.queryByLabelText("PDF reference actions")).toBeNull();
});
it("delayed save leaves a newer selection alone", async () => {
  const { store, savePdfAnnotation } = embeddedReferenceFixture();
  const saving = Promise.withResolvers();
  savePdfAnnotation.mockReturnValueOnce(saving.promise);
  render(
    <Provider store={store}>
      <PDFViewer file={file} />
    </Provider>,
  );
  await openMark();
  fireEvent.click(await colorButton("green"));
  await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
  await selectPdfPassage(10, 17);
  await screen.findByLabelText("PDF selection actions");
  await act(async () => saving.resolve(savedMark(11)));
  expect(screen.getByLabelText("PDF selection actions").dataset.state).toBe("open");
  expect(window.getSelection()?.toString()).toEqual("revenue");
});

it.each(["switch", "round trip", "unmount"])("aborts text preparation after viewer %s", async (mode) => {
  const { store, savePdfAnnotation } = embeddedReferenceFixture();
  const first = page(1),
    content = await first.getTextContent();
  const reading = Promise.withResolvers<MockTextContent>();
  pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor({ numPages: 1, getPage: vi.fn().mockResolvedValue(first) }));
  const viewer = (f: typeof file) => (
    <Provider store={store}>
      <PDFViewer file={f} />
    </Provider>
  );
  const { rerender, unmount } = render(viewer(file));
  await selectPdfPassage(10, 17);
  const button = await colorButton("Highlight in green");
  const spy = vi.fn(() => reading.promise);
  first.getTextContent.mockImplementationOnce(spy);
  fireEvent.click(button);
  await waitFor(() => expect(spy).toHaveBeenCalledOnce());
  if (mode === "unmount") unmount();
  else {
    rerender(viewer(otherFile));
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
    if (mode === "round trip") {
      rerender(viewer(file));
      await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(3));
    }
  }
  await act(async () => reading.resolve(content));
  expect(savePdfAnnotation).not.toHaveBeenCalled();
});

it.each(["mark", "selection"])(
  "retires a %s picker from retained pages when a replacement is adopted",
  async (kind) => {
    const { store, savePdfAnnotation, readPdfAnnotations, version, annotation } = embeddedReferenceFixture();
    const read = Promise.withResolvers();
    const viewer = (v: typeof version) => (
      <Provider store={store}>
        <PDFViewer file={{ ...file, version: v }} />
      </Provider>
    );
    const { rerender } = render(viewer(version));
    await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
    readPdfAnnotations.mockReturnValueOnce(read.promise);
    rerender(viewer(savedMark(99).version));
    await waitFor(() => expect(readPdfAnnotations).toHaveBeenCalledTimes(2));
    if (kind === "mark") await openMark();
    else await selectPdfPassage(10, 17);
    const color = await colorButton(kind === "mark" ? "green" : "Highlight in green");
    expect(color.hasAttribute("disabled")).toBe(true);
    await act(async () =>
      read.resolve({
        success: true,
        content: new Uint8Array([37, 80, 68, 70]),
        version: savedMark(99).version,
        annotations: [
          { ...annotation, color: "red", contents: "Other text", quadPoints: [11, 730, 82, 730, 11, 714, 82, 714] },
        ],
      }),
    );
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByLabelText(kind === "mark" ? "PDF reference actions" : "PDF selection actions")).toBeNull(),
    );
    fireEvent.click(color);
    expect(savePdfAnnotation).not.toHaveBeenCalled();
  },
);

it.each(["page", "text"])("removes stale selection text while replacement %s is delayed", async (mode) => {
  const { store, savePdfAnnotation, readPdfAnnotations, version } = embeddedReferenceFixture();
  const viewer = (v: typeof version) => (
    <Provider store={store}>
      <PDFViewer file={{ ...file, version: v }} />
    </Provider>
  );
  const { rerender } = render(viewer(version));
  const old = await screen.findByText("Quarterly revenue report");
  const newPage = page(1),
    content = await newPage.getTextContent();
  content.items[0].str = "Something entirely new here";
  const deferredPage = Promise.withResolvers<ReturnType<typeof page>>();
  const deferredText = Promise.withResolvers<MockTextContent>();
  newPage.getTextContent.mockResolvedValue(content);
  if (mode === "text") newPage.getTextContent.mockReturnValueOnce(deferredText.promise);
  const replacement = {
    numPages: 1,
    getPage: vi.fn(() => (mode === "page" ? deferredPage.promise : Promise.resolve(newPage))),
  };
  pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor(replacement));
  readPdfAnnotations.mockResolvedValueOnce({
    success: true,
    content: new Uint8Array([37, 80, 68, 70]),
    version: savedMark(99).version,
    annotations: [],
  });
  rerender(viewer(savedMark(99).version));
  await waitFor(() => expect(mode === "page" ? replacement.getPage : newPage.getTextContent).toHaveBeenCalled());
  expect(old.isConnected).toBe(false);
  expect(screen.queryByLabelText("PDF selection actions")).toBeNull();
  await act(async () => {
    deferredPage.resolve(newPage);
    deferredText.resolve(content);
  });
  await screen.findByText("Something entirely new here");
  expect(savePdfAnnotation).not.toHaveBeenCalled();
});

it("failed refresh preserves copy-only interactions on the previously committed mark", async () => {
  const { store, savePdfAnnotation, version } = embeddedReferenceFixture();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const viewer = (v: typeof version) => (
    <Provider store={store}>
      <PDFViewer file={{ ...file, version: v }} />
    </Provider>
  );
  const { rerender } = render(viewer(version));
  await screen.findByRole("button", { name: "Open PDF highlight actions, annotation 1" });
  pdfMocks.getDocument.mockReturnValueOnce({
    promise: Promise.reject(new Error("Cannot open replacement")),
    destroy: pdfMocks.destroy,
  });
  rerender(viewer(savedMark(99).version));
  await screen.findByText("Cannot open replacement");
  await openMark();
  expect((await colorButton("green")).hasAttribute("disabled")).toBe(true);
  fireEvent.click(await colorButton("Copy reference"));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("annotation=23R")));
  expect(savePdfAnnotation).not.toHaveBeenCalled();
});
it("dismissed while save resolves must not change a newer selection", async () => {
  const { store, savePdfAnnotation } = embeddedReferenceFixture();
  const saving = Promise.withResolvers();
  savePdfAnnotation.mockReturnValueOnce(saving.promise);
  render(
    <Provider store={store}>
      <PDFViewer file={file} />
    </Provider>,
  );
  await selectPdfPassage(10, 17);
  fireEvent.click(await colorButton("Highlight in green"));
  await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
  await selectPdfPassage(18, 24);
  await screen.findByLabelText("PDF selection actions");
  await act(async () => saving.resolve(savedMark(11)));
  expect(screen.getByLabelText("PDF selection actions").dataset.state).toBe("open");
  expect(window.getSelection()?.toString()).toEqual("report");
});

it("document remains editable after a sibling suspends and resumes", async () => {
  const { store } = embeddedReferenceFixture();
  const blocked = Promise.withResolvers<void>();
  let pending = false;
  function Sibling() {
    if (pending) throw blocked.promise;
    return null;
  }
  const viewer = () => (
    <Provider store={store}>
      <Suspense fallback={<div>Loading sibling</div>}>
        <PDFViewer file={file} />
        <Sibling />
      </Suspense>
    </Provider>
  );
  const { rerender } = render(viewer());
  await screen.findByText("Quarterly revenue report");
  pending = true;
  rerender(viewer());
  await screen.findByText("Loading sibling");
  pending = false;
  await act(async () => blocked.resolve());
  await openMark();
  expect((await colorButton("green")).hasAttribute("disabled")).toBe(false);
});

it.each(["idle", "saving"])(
  "keeps the committed annotation session after a discarded transition (%s)",
  async (mode) => {
    const { store, savePdfAnnotation, version } = embeddedReferenceFixture();
    const blocked = Promise.withResolvers<void>();
    const saving = Promise.withResolvers<ReturnType<typeof savedMark>>();
    const siblingRender = vi.fn();
    function Sibling({ pending }: { pending: boolean }) {
      if (pending) {
        siblingRender();
        throw blocked.promise;
      }
      return null;
    }
    const viewer = (target: typeof file) => (
      <Provider store={store}>
        <Suspense fallback={<div>Loading sibling</div>}>
          <PDFViewer file={target} />
          <Sibling pending={target === otherFile} />
        </Suspense>
      </Provider>
    );
    const { rerender } = render(viewer(file));
    await screen.findByText("Quarterly revenue report");
    await openMark();
    if (mode === "saving") {
      savePdfAnnotation.mockReturnValueOnce(saving.promise);
      fireEvent.click(await colorButton("green"));
      await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledOnce());
    }
    await act(async () => startTransition(() => rerender(viewer(otherFile))));
    expect(siblingRender).toHaveBeenCalled();
    expect(screen.queryByText("Loading sibling")).toBeNull();
    expect(pdfMocks.getDocument).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("PDF reference actions").dataset.state).toBe("open");
    rerender(viewer({ ...file }));
    await act(async () => blocked.resolve());
    if (mode === "saving") await act(async () => saving.resolve(savedMark(12)));
    expect((await colorButton(mode === "saving" ? "green" : "blue")).getAttribute("aria-pressed")).toBe("true");
    expect((await colorButton("red")).hasAttribute("disabled")).toBe(false);
    fireEvent.click(await colorButton("red"));
    await waitFor(() => expect(savePdfAnnotation).toHaveBeenCalledTimes(mode === "saving" ? 2 : 1));
    expect(savePdfAnnotation.mock.calls.at(-1)![0]).toMatchObject({
      path: file.path,
      expectedVersion: mode === "saving" ? savedMark(12).version : version,
      color: "red",
    });
    expect(pdfMocks.getDocument).toHaveBeenCalledOnce();
  },
);

describe("committed PDF viewport ownership", () => {
  const view = { scale: 1, zoomMode: "custom", spreadMode: "none" } as const;
  const key = createFileWorkspaceItemKey(file.path);
  const otherKey = createFileWorkspaceItemKey(otherFile.path);
  const positionStore = () => {
    const store = createStore();
    store.set(workspaceTabsByIdAtom, { a: { ...createEditorTab("a", key), backStack: [otherKey] } });
    return store;
  };
  const mount = (store: ReturnType<typeof positionStore>, source = file) => (
    <Provider store={store}>
      <PDFViewer file={source} tabId="a" initialViewState={view} />
    </Provider>
  );
  const viewport = () => screen.getByLabelText<HTMLElement>(/PDF pages/);
  const moveToSecondPage = async () => {
    await screen.findByText("Quarterly revenue report");
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    viewport().scrollTop = 992;
    fireEvent.scroll(viewport());
  };

  it.each(["pending", "failed"] as const)(
    "captures the outgoing reader without overwriting an incoming %s reader",
    async (mode) => {
      const restore = mockPdfPageLayout();
      const store = positionStore();
      const prior = {
        ...view,
        kind: "pdf" as const,
        page: 1,
        anchor: { pageNumber: 1, pageX: 0.5, pageY: 0.7, localX: 450, localY: 350 },
      };
      store.set(workspaceViewPositionsAtom, { a: { [otherKey]: prior } });
      store.set(workspaceSessionViewPositionsAtom, { a: { [otherKey]: prior } });
      try {
        const { rerender } = render(mount(store));
        await moveToSecondPage();
        fileCommands.readBinaryFile.mockReturnValueOnce(
          mode === "pending" ? new Promise(() => {}) : Promise.resolve({ success: false, error: "unavailable pdf" }),
        );
        rerender(mount(store, otherFile));
        if (mode === "failed") await screen.findByText("unavailable pdf");
        act(() => captureWorkspaceViewPositions());
        expect(store.get(workspaceViewPositionsAtom).a[key]).toMatchObject({ page: 2, anchor: { pageNumber: 2 } });
        expect(store.get(workspaceSessionViewPositionsAtom).a[key]).toMatchObject({ page: 2 });
        expect(store.get(workspaceViewPositionsAtom).a[otherKey]).toEqual(prior);
        expect(store.get(workspaceSessionViewPositionsAtom).a[otherKey]).toEqual(prior);
      } finally {
        cleanup();
        restore();
      }
    },
  );

  it("captures only the committed reader during an abandoned transition", async () => {
    const restore = mockPdfPageLayout();
    const store = positionStore();
    const blocked = Promise.withResolvers<void>();
    const pendingRender = vi.fn();
    const Sibling = ({ pending }: { pending: boolean }) => {
      if (pending) {
        pendingRender();
        throw blocked.promise;
      }
      return null;
    };
    const reader = (source = file) => (
      <Suspense fallback={<div>Loading sibling</div>}>
        {mount(store, source)}
        <Sibling pending={source === otherFile} />
      </Suspense>
    );
    try {
      const { rerender } = render(reader());
      await moveToSecondPage();
      await act(async () => startTransition(() => rerender(reader(otherFile))));
      expect(pendingRender).toHaveBeenCalled();
      act(() => captureWorkspaceViewPositions());
      expect(store.get(workspaceViewPositionsAtom).a[key]).toMatchObject({ page: 2 });
      expect(store.get(workspaceViewPositionsAtom).a[otherKey]).toBeUndefined();
      expect(store.get(workspaceSessionViewPositionsAtom).a[otherKey]).toBeUndefined();
      rerender(reader());
      await act(async () => blocked.resolve());
    } finally {
      cleanup();
      restore();
    }
  });

  it("restores the incoming reader's zoom and anchor", async () => {
    const restore = mockPdfPageLayout();
    const store = positionStore();
    store.set(workspaceViewPositionsAtom, {
      a: {
        [otherKey]: {
          ...view,
          kind: "pdf",
          scale: 2,
          page: 1,
          anchor: { pageNumber: 1, pageX: 0.5, pageY: 0.7, localX: 450, localY: 350 },
        },
      },
    });
    try {
      const { rerender } = render(mount(store));
      await moveToSecondPage();
      rerender(
        <Provider store={store}>
          <PDFViewer file={otherFile} tabId="a" />
        </Provider>,
      );
      await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
      await screen.findByText("Quarterly revenue report");
      expect(document.querySelector<HTMLElement>('[data-page-number="1"]')?.style.height).toBe("1600px");
      expect(viewport().scrollTop).toBeCloseTo(16 + 1600 * 0.7 - 350, 2);
    } finally {
      cleanup();
      restore();
    }
  });

  it("selects custom Actual size when fit is already 100 percent", async () => {
    mockClientWidth = 648;
    const onViewStateChange = vi.fn();
    const user = userEvent.setup();
    render(<PDFViewer file={file} onViewStateChange={onViewStateChange} />);
    await screen.findByText("Quarterly revenue report");
    await user.click(screen.getByRole("button", { name: "View settings, zoom 100 percent" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Actual size" }));
    expect(onViewStateChange.mock.calls.at(-1)?.[0].zoomMode).toBe("custom");
  });

  it.each(["switch", "refresh", "reject"] as const)("ignores a stale internal destination after %s", async (mode) => {
    const store = positionStore();
    const pending = Promise.withResolvers<number>();
    const getPageIndex = vi.fn(() => pending.promise);
    const first = page(1);
    first.getAnnotations.mockResolvedValue([
      { id: "link", subtype: "Link", rect: [10, 650, 150, 680], dest: "appendix", titleObj: { str: "Appendix" } },
    ]);
    pdfMocks.getDocument.mockReturnValueOnce(
      loadingTaskFor({
        numPages: 2,
        getPage: async (number: number) => (number === 1 ? first : page(number)),
        getDestination: async () => [{ num: 4, gen: 0 }],
        getPageIndex,
      }),
    );
    const { rerender } = render(mount(store));
    fireEvent.click(await screen.findByRole("link", { name: "Appendix" }));
    await waitFor(() => expect(getPageIndex).toHaveBeenCalledOnce());
    rerender(mount(store, mode === "switch" ? otherFile : { ...file, version: { mtimeMs: 19, sizeBytes: 99 } }));
    await waitFor(() => expect(pdfMocks.getDocument).toHaveBeenCalledTimes(2));
    await screen.findByText("Quarterly revenue report");
    await act(async () => (mode === "reject" ? pending.reject(new Error("destroyed source")) : pending.resolve(1)));
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("1");
    expect(store.get(notificationsAtom).some((notice) => notice.message === "destroyed source")).toBe(false);
  });

  it("uses the final observer entry and ignores deliveries from a retired observer", async () => {
    const observers: IntersectionObserverCallback[] = [];
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          observers.push(callback);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const deliver = (index: number, target: Element, ...visibility: boolean[]) =>
      act(() =>
        observers[index](
          visibility.map((isIntersecting) => ({ target, isIntersecting }) as IntersectionObserverEntry),
          {} as IntersectionObserver,
        ),
      );
    pdfMocks.getDocument.mockImplementation(() =>
      loadingTaskFor({ numPages: 2, getPage: async (number: number) => page(number) }),
    );
    const { rerender } = render(<PDFViewer file={file} />);
    await waitFor(() => expect(observers).toHaveLength(1));
    const target = document.querySelector<HTMLElement>('[data-page-number="1"]')!;
    deliver(0, target, true, false);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(pdfMocks.render).not.toHaveBeenCalled();
    deliver(0, target, true);
    await screen.findByText("Quarterly revenue report");
    rerender(<PDFViewer file={{ ...file, version: { mtimeMs: 5, sizeBytes: 55 } }} />);
    await waitFor(() => expect(observers).toHaveLength(2));
    deliver(1, target, true);
    await screen.findByText("Quarterly revenue report");
    deliver(0, target, false);
    expect(screen.queryByText("Quarterly revenue report")).toBeTruthy();
  });
});

it("keeps annotation links mounted when the current page changes", async () => {
  const first = page(1);
  first.getAnnotations.mockResolvedValue([
    { id: "link", subtype: "Link", rect: [10, 650, 150, 680], dest: "appendix", titleObj: { str: "Appendix" } },
  ]);
  pdfMocks.getDocument.mockReturnValueOnce(
    loadingTaskFor({
      numPages: 2,
      getPage: async (number: number) => (number === 1 ? first : page(number)),
      getDestination: async () => [1],
    }),
  );
  render(<PDFViewer file={file} initialViewState={{ scale: 1, zoomMode: "custom" }} />);
  const anchor = await screen.findByRole("link", { name: "Appendix" });
  const reads = first.getAnnotations.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value).toBe("2"));
  expect(first.getAnnotations.mock.calls.length).toBe(reads);
  expect(anchor.isConnected).toBe(true);
});

it("discards a rejected outline destination after the reader unmounts", async () => {
  const pending = Promise.withResolvers<null>();
  const getDestination = vi.fn(() => pending.promise);
  const store = createStore();
  pdfMocks.getDocument.mockReturnValueOnce(
    loadingTaskFor({
      numPages: 2,
      getPage: async (number: number) => page(number),
      getDestination,
      getOutline: async () => [{ title: "Methods", dest: "methods" }],
    }),
  );
  const { unmount } = render(
    <Provider store={store}>
      <PDFViewer file={file} />
    </Provider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Show document outline" }));
  fireEvent.click(await screen.findByRole("button", { name: "Methods" }));
  expect(getDestination).toHaveBeenCalledOnce();
  unmount();
  await act(async () => pending.reject(new Error("destroyed outline")));
  expect(store.get(notificationsAtom).some((notice) => notice.message === "destroyed outline")).toBe(false);
});

const navPage = () => screen.getByRole<HTMLInputElement>("textbox", { name: "Page number" }).value;
it.each(["outline", "page", "reader"])(
  "retires a delayed outline destination after newer %s navigation",
  async (kind) => {
    const pending = Promise.withResolvers<number[]>();
    const getDestination = vi.fn(() => pending.promise);
    pdfMocks.getDocument.mockReturnValueOnce(
      loadingTaskFor({
        numPages: 3,
        getPage: async (n: number) => page(n),
        getDestination,
        getOutline: async () => [
          { title: "Old", dest: "old" },
          { title: "New", dest: [1] },
        ],
      }),
    );
    const { rerender } = render(<PDFViewer file={file} readerId="a" />);
    fireEvent.click(await screen.findByRole("button", { name: "Show document outline" }));
    fireEvent.click(await screen.findByRole("button", { name: "Old" }));
    expect(getDestination).toHaveBeenCalledOnce();
    if (kind === "outline") fireEvent.click(await screen.findByRole("button", { name: "New" }));
    if (kind === "page") fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    if (kind === "reader") rerender(<PDFViewer file={file} readerId="b" />);
    if (kind !== "reader") await waitFor(() => expect(navPage()).toBe("2"));
    const expected = navPage();
    await act(async () => pending.resolve([2]));
    expect(navPage()).toBe(expected);
  },
);
it.each(["deep link", "wheel", "untouched"])(
  "keeps delayed search indexing subordinate to %s navigation and permits explicit Enter",
  async (kind) => {
    const pending = Promise.withResolvers<MockTextContent>();
    const first = page(1);
    const content = await first.getTextContent();
    first.getTextContent.mockImplementation(() => pending.promise);
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    pdfMocks.getDocument.mockReturnValueOnce(
      loadingTaskFor({
        numPages: 3,
        getPage: async (n: number) => (n === 1 ? first : page(n)),
      }),
    );
    render(<PDFViewer file={file} initialPage={3} />);
    await waitFor(() => expect(navPage()).toBe("3"));
    fireEvent.change(await openPdfSearch(), { target: { value: "revenue" } });
    await waitFor(() => expect(first.getTextContent).toHaveBeenCalledTimes(2));
    if (kind === "wheel") fireEvent.wheel(screen.getByLabelText(/PDF pages/), { deltaY: 5 });
    if (kind === "deep link")
      act(() => {
        dispatchPdfDeepLink({ path: file.path, page: 2 });
      });
    const expected = ["wheel", "untouched"].includes(kind) ? "3" : "2";
    await waitFor(() => expect(navPage()).toBe(expected));
    await act(async () => pending.resolve(content));
    await screen.findByText("1 / 1");
    expect(navPage()).toBe(kind === "untouched" ? "1" : expected);
    fireEvent.keyDown(screen.getByRole("searchbox", { name: "Search PDF" }), { key: "Enter" });
    await waitFor(() => expect(navPage()).toBe("1"));
  },
);

it.each(["clear", "escape", "wheel", "click close", "click clear"])(
  "preserves a linked selection waiting for geometry on %s except manual navigation",
  async (kind) => {
    const first = page(1),
      content = await first.getTextContent(),
      pending = Promise.withResolvers<MockTextContent>();
    pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor({ numPages: 1, getPage: async () => first }));
    const original = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.classList.contains("pdf-viewer-viewport")) return new DOMRect(0, 0, 900, 700);
      if (this.classList.contains("pdf-reference-highlight")) return new DOMRect(700, 800, 60, 20);
      return original.call(this);
    });
    try {
      render(<PDFViewer file={file} />);
      await screen.findByText("Quarterly revenue report");
      const search = await openPdfSearch();
      fireEvent.change(search, { target: { value: "nothing-here" } });
      await screen.findByText("No results");
      const viewport = screen.getByLabelText(/PDF pages/);
      first.getTextContent
        .mockClear()
        .mockResolvedValueOnce(content)
        .mockImplementation(() => pending.promise);
      act(() => {
        dispatchPdfDeepLink(pdfNavigation("#page=1&selection=0,0,0,4"));
      });
      await waitFor(() => expect(first.getTextContent.mock.calls.length).toBeGreaterThanOrEqual(2));
      expect(viewport.scrollTop).toBe(0);
      if (kind === "click close") await userEvent.setup().click(screen.getByRole("button", { name: "Close search" }));
      if (kind === "click clear") {
        const user = userEvent.setup();
        await user.click(search);
        await user.clear(search);
      }
      if (kind === "clear") fireEvent.change(search, { target: { value: "" } });
      if (kind === "escape") fireEvent.keyDown(search, { key: "Escape" });
      if (kind === "wheel") fireEvent.wheel(viewport, { deltaY: 5 });
      await act(async () => pending.resolve(content));
      await waitFor(() => expect(document.querySelector(".pdf-reference-highlight")).toBeTruthy());
      expect(viewport.scrollTop).toBe(kind === "wheel" ? 0 : 460);
    } finally {
      bounds.mockRestore();
    }
  },
);

it.each(["resolved", "rejected"])("discards a superseded internal page reference when it is %s", async (outcome) => {
  const pending = Promise.withResolvers<number>();
  const getPageIndex = vi.fn(() => pending.promise);
  const first = page(1);
  const store = createStore();
  first.getAnnotations.mockResolvedValue([
    { id: "link", subtype: "Link", rect: [10, 650, 150, 680], dest: "later", titleObj: { str: "Later" } },
  ]);
  pdfMocks.getDocument.mockReturnValueOnce(
    loadingTaskFor({
      numPages: 3,
      getPage: async (number: number) => (number === 1 ? first : page(number)),
      getDestination: async () => [{ num: 1, gen: 0 }],
      getPageIndex,
      getOutline: async () => [{ title: "New", dest: [1] }],
    }),
  );
  render(
    <Provider store={store}>
      <PDFViewer file={file} />
    </Provider>,
  );
  const link = await screen.findByRole("link", { name: "Later" });
  fireEvent.click(link);
  await waitFor(() => expect(getPageIndex).toHaveBeenCalledOnce());
  fireEvent.click(screen.getByRole("button", { name: "Show document outline" }));
  fireEvent.click(screen.getByRole("button", { name: "New" }));
  await waitFor(() => expect(navPage()).toBe("2"));
  await act(async () => {
    if (outcome === "rejected") pending.reject(new Error("stale page index"));
    else pending.resolve(2);
  });
  expect(navPage()).toBe("2");
  expect(store.get(notificationsAtom).some((notice) => notice.message === "stale page index")).toBe(false);
  expect(link.isConnected).toBe(true);
});

it.each(["ArrowRight", "ArrowLeft"])("retires a delayed destination after %s with outline focus", async (key) => {
  const pending = Promise.withResolvers<number[]>();
  const getDestination = vi.fn(() => pending.promise);
  pdfMocks.getDocument.mockReturnValueOnce(
    loadingTaskFor({
      numPages: 4,
      getPage: async (number: number) => page(number),
      getDestination,
      getOutline: async () => [{ title: "Old", dest: "old" }],
    }),
  );
  const user = userEvent.setup();
  render(<PDFViewer file={file} initialPage={2} />);
  await user.click(await screen.findByRole("button", { name: "Show document outline" }));
  const outlineItem = await screen.findByRole("button", { name: "Old" });
  await user.click(outlineItem);
  expect(getDestination).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(outlineItem);
  await user.keyboard(`{${key}}`);
  const expected = key === "ArrowRight" ? "3" : "1";
  expect(navPage()).toBe(expected);
  await act(async () => pending.resolve([3]));
  expect(navPage()).toBe(expected);
});

it.each([
  [600, 760, "next"],
  [760, 460, "link"],
  [520, 660, "field"],
] as const)("keeps mixed-size Fit Page destinations at the top in %sx%s via %s", async (width, height, action) => {
  mockClientWidth = width;
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => height });
  const resetLayout = mockPdfPageLayout();
  const first = page(1, 600, 800);
  first.getAnnotations.mockResolvedValue([
    { id: "landscape", subtype: "Link", rect: [10, 650, 150, 680], dest: "landscape", titleObj: { str: "Landscape" } },
  ]);
  const second = page(2, 800, 500);
  pdfMocks.getDocument.mockReturnValueOnce(
    loadingTaskFor({
      numPages: 2,
      getPage: async (number: number) => (number === 1 ? first : second),
      getDestination: async () => [1],
    }),
  );
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    if (!this.matches(".pdf-page")) return new DOMRect(0, 0, width, height);
    const viewport = this.closest<HTMLElement>(".pdf-viewer-viewport")!;
    const widths = Array.from(this.parentElement!.children).map((child) => (child as HTMLElement).offsetWidth);
    const contentWidth = Math.max(width, ...widths.map((size) => size + 48));
    return new DOMRect(
      (contentWidth - this.offsetWidth) / 2 - viewport.scrollLeft,
      this.offsetTop - viewport.scrollTop,
      this.offsetWidth,
      this.offsetHeight,
    );
  });
  try {
    const user = userEvent.setup();
    render(<PDFViewer file={file} />);
    await screen.findByRole("link", { name: "Landscape" });
    const viewport = screen.getByLabelText(/PDF pages/);
    const portrait = document.querySelector<HTMLElement>('[data-page-number="1"]')!;
    const landscape = document.querySelector<HTMLElement>('[data-page-number="2"]')!;
    // A wider page elsewhere in the document must not clip the initial Fit Width page.
    await waitFor(() => {
      expect(portrait.getBoundingClientRect().left).toBeCloseTo(24);
      expect(portrait.getBoundingClientRect().right).toBeCloseTo(width - 24);
    });
    await user.click(screen.getByRole("button", { name: /^View settings,/ }));
    await user.click(screen.getByRole("menuitemradio", { name: "Fit page" }));
    if (action === "next") fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    else if (action === "link") fireEvent.click(screen.getByRole("link", { name: "Landscape" }));
    else {
      const field = screen.getByRole("textbox", { name: "Page number" });
      fireEvent.change(field, { target: { value: "2" } });
      fireEvent.keyDown(field, { key: "Enter" });
    }
    await waitFor(() => {
      expect(landscape.style.width).toBe(`${800 * Math.min((width - 48) / 800, (height - 48) / 500)}px`);
      expect(landscape.getBoundingClientRect().top).toBeCloseTo(16);
      expect(landscape.getBoundingClientRect().left + landscape.offsetWidth / 2).toBeCloseTo(width / 2);
    });
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await waitFor(() => expect(portrait.getBoundingClientRect().top).toBeCloseTo(16));
    // Same-page selection must settle even if neither page nor scale changes.
    viewport.scrollTop = 100;
    const field = screen.getByRole("textbox", { name: "Page number" });
    fireEvent.change(field, { target: { value: "1" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(portrait.getBoundingClientRect().top).toBeCloseTo(16));
  } finally {
    bounds.mockRestore();
    resetLayout();
  }
});

it.each(["settle", "wheel", "scroll", "new page", "failure"] as const)(
  "settles a delayed mixed-size page destination only while it owns navigation: %s",
  async (action) => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>();
    const first = page(1, 600, 800);
    const getPage = vi.fn(async (number: number) => (number === 1 ? first : pending.promise));
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const resetLayout = mockPdfPageLayout();
    pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor({ numPages: 2, getPage }));
    try {
      const user = userEvent.setup();
      render(<PDFViewer file={file} />);
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.width).toBe("852px"));
      await user.click(screen.getByRole("button", { name: /^View settings,/ }));
      await user.click(screen.getByRole("menuitemradio", { name: "Fit page" }));
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      await waitFor(() => expect(getPage).toHaveBeenCalledWith(2));
      const viewport = screen.getByLabelText(/PDF pages/);
      if (action === "wheel") {
        fireEvent.wheel(viewport, { deltaY: 10 });
        viewport.scrollTop = 123;
      } else if (action === "scroll") {
        viewport.scrollTop = 123;
        fireEvent.scroll(viewport);
      } else if (action === "new page") {
        fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
      }
      await act(async () => {
        if (action === "failure") pending.reject(new Error("unavailable page"));
        else pending.resolve(page(2, 800, 500));
      });
      if (action === "wheel" || action === "scroll") expect(viewport.scrollTop).toBe(123);
      else {
        const number = action === "new page" ? 1 : 2;
        const destination = document.querySelector<HTMLElement>(`[data-page-number="${number}"]`)!;
        await waitFor(() => expect(destination.getBoundingClientRect().top).toBeCloseTo(16));
        if (action === "settle") expect(destination.style.width).toBe("852px");
      }
      // A settled or rejected request must not suppress a newer custom zoom.
      const previousZoom = screen.getByRole("button", { name: /^View settings,/ }).getAttribute("aria-label");
      fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -10, clientX: 300, clientY: 200 });
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /^View settings,/ }).getAttribute("aria-label")).not.toBe(
          previousZoom,
        ),
      );
    } finally {
      resetLayout();
    }
  },
);

it.each(["settle", "wheel", "scrollbar"] as const)(
  "keeps an unmeasured middle destination through scroll-range clamping after the last page: %s",
  async (action) => {
    const middle = Promise.withResolvers<ReturnType<typeof page>>();
    const getPage = vi.fn(async (number: number) => {
      if (number === 30) return middle.promise;
      return number === 60 ? page(number, 790, 448) : page(number, 600, 760);
    });
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const resetLayout = mockPdfPageLayout();
    pdfMocks.getDocument.mockReturnValueOnce(loadingTaskFor({ numPages: 60, getPage }));
    try {
      const user = userEvent.setup();
      render(<PDFViewer file={file} />);
      await waitFor(() => expect(document.querySelector<HTMLElement>(".pdf-page")?.style.width).toBe("852px"));
      await user.click(screen.getByRole("button", { name: /^View settings,/ }));
      await user.click(screen.getByRole("menuitemradio", { name: "Fit page" }));
      const field = screen.getByRole("textbox", { name: "Page number" });
      const submit = (pageNumber: number) => {
        fireEvent.change(field, { target: { value: String(pageNumber) } });
        fireEvent.keyDown(field, { key: "Enter" });
      };
      submit(60);
      const last = document.querySelector<HTMLElement>('[data-page-number="60"]')!;
      await waitFor(() => expect(last.style.width).toBe("852px"));
      const viewport = screen.getByLabelText(/PDF pages/);
      const previousScale = last.style.width;
      const previousTop = viewport.scrollTop;
      submit(30);
      await waitFor(() => expect(getPage).toHaveBeenCalledWith(30));
      // Do not shrink the entire stack using page 30's fallback while it loads.
      expect(last.style.width).toBe(previousScale);
      expect(viewport.scrollTop).toBe(previousTop);
      // Native scroll events also arise when another geometry commit reduces
      // the scroll range. Model the browser clamping to the new maximum.
      const clampedTop = previousTop - 500;
      Object.defineProperty(viewport, "scrollHeight", { configurable: true, get: () => clampedTop + 700 });
      if (action === "wheel") fireEvent.wheel(viewport, { deltaY: 10 });
      if (action === "scrollbar") fireEvent.pointerDown(viewport);
      viewport.scrollTop = clampedTop;
      fireEvent.scroll(viewport);
      await act(async () => middle.resolve(page(30, 600, 760)));
      if (action === "settle") {
        const destination = document.querySelector<HTMLElement>('[data-page-number="30"]')!;
        await waitFor(() => expect(destination.getBoundingClientRect().top).toBeCloseTo(16));
        expect((field as HTMLInputElement).value).toBe("30");
        expect(last.style.width).not.toBe(previousScale);
      } else expect(viewport.scrollTop).toBe(clampedTop);
    } finally {
      resetLayout();
    }
  },
);
