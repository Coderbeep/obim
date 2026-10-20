import type { FileTree } from "@pierre/trees";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { Provider, createStore, useAtom, useAtomValue } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileItem } from "../../src/shared/file-item";
import { FileExplorerTree } from "../../src/renderer/src/features/files/explorer/FileExplorerTree";
import {
  buildExplorerTreeLookup,
  getFileTreeMoveIntent,
  getTreeDropTargetFromHoveredPath,
} from "../../src/renderer/src/features/files/explorer/fileExplorerTreeUtils";
import { AppDndProvider } from "../../src/renderer/src/shared/dnd/AppDndProvider";
import {
  expandedDirectoriesAtom,
  explorerSelectionPathsAtom,
  fileExplorerRevealRequestAtom,
  fileTreeAtom,
} from "../../src/renderer/src/store/fileExplorerStore";
import { explorerSortAtom } from "../../src/renderer/src/store/explorerSortStore";

const state = vi.hoisted(() => ({
  open: vi.fn(),
  remove: vi.fn(),
  rename: vi.fn(),
  paste: vi.fn(),
  copy: vi.fn(),
  model: null as unknown as FileTree,
}));
vi.mock("@pierre/trees/react", async (original) => {
  const actual = await original<typeof import("@pierre/trees/react")>();
  return {
    ...actual,
    useFileTree: (...args: Parameters<typeof actual.useFileTree>) => {
      const result = actual.useFileTree(...args);
      state.model = result.model;
      return result;
    },
  };
});
vi.mock("@renderer/features/files/fileActions", () => ({
  useFileOpen: () => ({ open: state.open }),
  useFileRemove: () => ({ removeMany: state.remove }),
  useFileRename: () => ({ saveRename: state.rename, stopRenaming: vi.fn() }),
  useFileMove: () => ({ moveManyToDirectory: vi.fn() }),
}));
vi.mock("@renderer/features/files/menus/useFileMenu", () => ({ useFileMenu: () => ({ openFileMenuAt: vi.fn() }) }));
vi.mock("@renderer/features/files/menus/useDirectoryMenu", () => ({
  useDirectoryMenu: () => ({ openDirectoryMenuAt: vi.fn(), openRootMenuAt: vi.fn() }),
}));
vi.mock("@renderer/features/files/useFileClipboard", () => ({
  useFileClipboard: () => ({ copyItems: state.copy, pasteClipboardData: state.paste }),
}));

const file = (name: string, mimeType = "text/markdown"): FileItem => ({
  id: `/notes/${name}`,
  path: `/notes/${name}`,
  relativePath: name,
  filename: name.split("/").at(-1)!.replace(/\.md$/, ""),
  isDirectory: false,
  mimeType,
});
const directory = (name: string, children: FileItem[]): FileItem => ({
  id: `/notes/${name}`,
  path: `/notes/${name}`,
  relativePath: name,
  filename: name.split("/").at(-1)!,
  isDirectory: true,
  mimeType: null,
  children,
});
const pdf = file("Paper.pdf", "application/pdf");
const note = file("Paper.pdf.notes/Summary.md");
const companion = directory("Paper.pdf.notes", [
  note,
  directory("Paper.pdf.notes/assets", [file("Paper.pdf.notes/assets/figure.png", "image/png")]),
]);
const files = () => [directory("Folder", []), pdf, companion, file("Alone.pdf", "application/pdf"), file("a.md")];
const row = (container: HTMLElement, key: string) =>
  [
    ...(container
      .querySelector("file-tree-container")
      ?.shadowRoot?.querySelectorAll<HTMLElement>("[data-type='item']") ?? []),
  ].find((element) => element.dataset.itemPath === key);
const rows = (container: HTMLElement) =>
  [
    ...(container
      .querySelector("file-tree-container")
      ?.shadowRoot?.querySelectorAll<HTMLElement>("[data-type='item']") ?? []),
  ].map((element) => element.dataset.itemPath);
const click = (target: Element) =>
  act(() => {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
  });
const key = (target: Element, value: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, composed: true }));
  });
const setup = () => {
  const store = createStore();
  store.set(fileTreeAtom, files());
  const Harness = () => {
    const items = useAtomValue(fileTreeAtom);
    const [expanded, setExpanded] = useAtom(expandedDirectoriesAtom);
    return (
      <FileExplorerTree
        items={items}
        expandedDirectories={expanded}
        onExpandedDirectoriesChange={setExpanded}
        syncSelection
        gitStatus={[{ path: "Paper.pdf", status: "modified" }]}
      />
    );
  };
  return {
    store,
    ...render(
      <Provider store={store}>
        <AppDndProvider>
          <Harness />
        </AppDndProvider>
      </Provider>,
    ),
  };
};
beforeEach(() => {
  window.config = { getMainDirectoryPathSync: () => "/notes" } as Window["config"];
  state.rename.mockResolvedValue({ success: true });
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("expands using the chevron, opens using the PDF title or Enter, and opens notes at their real paths", async () => {
  const { container, store } = setup();
  await waitFor(() => expect(row(container, "Paper.pdf.notes/")?.getAttribute("aria-label")).toBe("Paper.pdf"));
  const pdfRow = row(container, "Paper.pdf.notes/")!;
  expect(pdfRow.getAttribute("aria-expanded")).toBe("false");
  expect(row(container, "Paper.pdf")).toBeUndefined();
  expect(row(container, "Paper.pdf.notes/Summary.md")).toBeUndefined();
  expect(store.get(fileTreeAtom).find((item) => item.path === pdf.path)).not.toHaveProperty("children");
  click(pdfRow.querySelector("[data-item-section='icon']")!);
  await waitFor(() => expect(row(container, "Paper.pdf.notes/Summary.md")).toBeDefined());
  expect(state.open).not.toHaveBeenCalled();
  expect(store.get(expandedDirectoriesAtom)).toContain("Paper.pdf.notes");
  expect(pdfRow.querySelector("[data-obim-pdf-glyph] use")?.getAttribute("href")).toBe("#obim-file-pdf");
  expect(pdfRow.getAttribute("data-item-git-status")).toBe("modified");
  click(pdfRow.querySelector("[data-item-section='decoration']")!);
  expect(state.open).toHaveBeenLastCalledWith(pdf, { focusEditor: true });
  expect(pdfRow.getAttribute("aria-expanded")).toBe("true");
  expect(store.get(explorerSelectionPathsAtom)).toEqual([pdf.path]);
  act(() => state.model.focusPath("Paper.pdf.notes/"));
  key(pdfRow, "Enter");
  expect(state.open).toHaveBeenCalledTimes(2);
  expect(pdfRow.getAttribute("aria-expanded")).toBe("true");
  click(row(container, "Paper.pdf.notes/Summary.md")!);
  expect(state.open).toHaveBeenLastCalledWith(note, { focusEditor: true });
  expect(store.get(explorerSelectionPathsAtom)).toEqual([note.path]);
  act(() => state.model.focusPath("Paper.pdf.notes/"));
  key(pdfRow, "ArrowLeft");
  await waitFor(() => expect(row(container, "Paper.pdf.notes/Summary.md")).toBeUndefined());
  key(pdfRow, "ArrowRight");
  await waitFor(() => expect(row(container, "Paper.pdf.notes/Summary.md")).toBeDefined());
});

it("reveals real note paths, preserves PDF sorting, and exposes an ordinary folder after external PDF deletion", async () => {
  const { container, store } = setup();
  await waitFor(() => expect(row(container, "Paper.pdf.notes/")).toBeDefined());
  act(() => store.set(fileExplorerRevealRequestAtom, { relativePath: note.relativePath }));
  await waitFor(() => expect(store.get(explorerSelectionPathsAtom)).toEqual([note.path]));
  expect(row(container, note.relativePath)).toBeDefined();
  act(() => store.set(explorerSortAtom, { by: "type", direction: "ascending" }));
  await waitFor(() =>
    expect(rows(container).slice(0, 4)).toEqual(["Folder/", "a.md", "Alone.pdf", "Paper.pdf.notes/"]),
  );
  act(() =>
    store.set(
      fileTreeAtom,
      files().filter((item) => item.path !== pdf.path),
    ),
  );
  await waitFor(() => expect(row(container, "Paper.pdf.notes/")?.getAttribute("data-obim-pdf-group")).toBeNull());
  expect(row(container, "Paper.pdf.notes/Summary.md")).toBeDefined();
  expect(row(container, "Paper.pdf.notes/")?.getAttribute("aria-label")).toBe("Paper.pdf.notes");
  expect(store.get(explorerSelectionPathsAtom)).toEqual([note.path]);
});

it("renames the PDF without leaking the companion suffix and deletes only the actual PDF", async () => {
  const { container, store } = setup();
  await waitFor(() => expect(row(container, "Paper.pdf.notes/")).toBeDefined());
  act(() => {
    state.model.focusPath("Paper.pdf.notes/");
    state.model.startRenaming("Paper.pdf.notes/");
  });
  await waitFor(() =>
    expect(row(container, "Paper.pdf.notes/")?.querySelector<HTMLInputElement>("input")?.value).toBe("Paper.pdf"),
  );
  const input = row(container, "Paper.pdf.notes/")!.querySelector<HTMLInputElement>("input")!;
  fireEvent.input(input, { target: { value: "Renamed.pdf" } });
  key(input, "Enter");
  await waitFor(() => expect(state.rename).toHaveBeenCalledWith(pdf.path, "Renamed.pdf"));
  act(() => {
    state.model.getItem("Paper.pdf.notes/")?.select();
    state.model.focusPath("Paper.pdf.notes/");
  });
  key(row(container, "Paper.pdf.notes/")!, "Delete");
  expect(state.remove).toHaveBeenCalledWith([pdf]);
  expect(store.get(fileTreeAtom)).toContain(companion);
});

it("uses actual companion directories as drop targets and rejects moving a PDF into its own notes", () => {
  const lookup = buildExplorerTreeLookup(files());
  const target = getTreeDropTargetFromHoveredPath("Paper.pdf.notes/", lookup);
  const noteElsewhere = file("Elsewhere.md");
  const withNote = buildExplorerTreeLookup([...files(), noteElsewhere]);
  expect(getFileTreeMoveIntent(["Elsewhere.md"], target, withNote, "/notes")).toMatchObject({
    absolutePath: companion.path,
    sourceItems: [noteElsewhere],
  });
  expect(
    getFileTreeMoveIntent(
      ["Paper.pdf.notes/"],
      { kind: "directory", directoryPath: "Paper.pdf.notes/assets/" },
      lookup,
      "/notes",
    ),
  ).toBeNull();
  expect(
    getFileTreeMoveIntent(
      ["Paper.pdf.notes/", note.relativePath],
      { kind: "directory", directoryPath: "Folder/" },
      lookup,
      "/notes",
    )?.sourceItems,
  ).toEqual([pdf]);
});
