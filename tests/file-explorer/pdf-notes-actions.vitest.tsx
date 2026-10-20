import { act, cleanup, renderHook } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { useFileCreate, useFileMove, useFileRename } from "../../src/renderer/src/features/files/fileActions";
import { createPdfNote, getExplorerSnapshot, movePdfWithNotes } from "../../src/main/explorer-pdf-notes";
import { moveWorkspaceItemWithLinks } from "../../src/main/workspace-linked-move";
import { readWorkspaceTextFile } from "../../src/main/workspace-files";
import { overwriteWorkspaceFileIfVersion } from "../../src/main/workspace-mutations";
import { fileBuffersByPathAtom } from "../../src/renderer/src/store/fileBufferStore";
import { bookmarksAtom } from "../../src/renderer/src/store/bookmarkStore";
import {
  expandedDirectoriesAtom,
  explorerSelectionPathsAtom,
  fileExplorerRevealRequestAtom,
  fileTreeAtom,
  pendingFileRenameAtom,
  recentFilesAtom,
} from "../../src/renderer/src/store/fileExplorerStore";
import { workspacePanesAtom } from "../../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../../src/renderer/src/store/editorTabStore";
import { currentFilePathAtom, openWorkspaceItemsByKeyAtom } from "../../src/renderer/src/store/workspaceResourceStore";
import { createFileWorkspaceItem } from "../../src/shared/workspace";
import { notificationsAtom } from "../../src/renderer/src/store/NotificationsStore";
import type { FileItem } from "../../src/shared/file-item";
const state = vi.hoisted(() => ({ taskMoves: vi.fn(async () => true), bookmarks: vi.fn(async () => {}) }));
vi.mock("@renderer/features/workspace/taskBoardConfig", () => ({
  remapTaskBoardOrderAfterFileMoves: state.taskMoves,
  remapTaskBoardOrderAfterFileMove: vi.fn(async () => true),
}));
vi.mock("@renderer/features/files/bookmarkPersistence", () => ({ saveBookmarks: state.bookmarks }));
const roots: string[] = [];
const originalApi = window.api;
afterEach(async () => {
  cleanup();
  vi.clearAllMocks();
  window.api = originalApi;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
beforeEach(() => {
  state.taskMoves.mockResolvedValue(true);
});
const flatten = (items: FileItem[]): FileItem[] =>
  items.flatMap((item) => [item, ...(item.isDirectory ? flatten(item.children ?? []) : [])]);
const setup = async () => {
  const root = await mkdtemp(path.join(tmpdir(), "obim-pdf-renderer-"));
  roots.push(root);
  await mkdir(path.join(root, "Paper.pdf.notes"));
  await mkdir(path.join(root, "Archive"));
  await writeFile(path.join(root, "Paper.pdf"), "PDF bytes");
  await writeFile(path.join(root, "Paper.pdf.notes/Summary.md"), "[PDF](../Paper.pdf#page=2)");
  await writeFile(path.join(root, "outside.md"), "[[Paper.pdf.notes/Summary]]");
  const store = createStore();
  const snapshot = await getExplorerSnapshot(root);
  store.set(fileTreeAtom, snapshot.items);
  const all = flatten(snapshot.items);
  const pdf = all.find((item) => item.path.endsWith("/Paper.pdf"))!;
  const note = all.find((item) => item.path.endsWith("/Summary.md"))!;
  const noteResource = createFileWorkspaceItem(note);
  const pdfResource = createFileWorkspaceItem(pdf);
  const noteTab = createEditorTab("note", noteResource.key);
  const pdfTab = createEditorTab("pdf", pdfResource.key);
  store.set(workspacePanesAtom, [{ id: "pane-1", size: 1, tabs: [noteTab.id, pdfTab.id], activeTabId: pdfTab.id }]);
  store.set(workspaceTabsByIdAtom, { note: noteTab, pdf: pdfTab });
  store.set(openWorkspaceItemsByKeyAtom, { [noteResource.key]: noteResource, [pdfResource.key]: pdfResource });
  const opened = await readWorkspaceTextFile(note.path);
  store.set(fileBuffersByPathAtom, {
    [note.path]: { savedText: opened.content, editorText: `${opened.content}\nMy draft`, version: opened.version },
  });
  store.set(bookmarksAtom, [note]);
  store.set(recentFilesAtom, [note, pdf]);
  store.set(explorerSelectionPathsAtom, [pdf.path, note.path]);
  store.set(expandedDirectoriesAtom, new Set(["Paper.pdf.notes"]));
  window.config = { getMainDirectoryPathSync: () => root, isMacOS: true } as Window["config"];
  window.api = {
    ...originalApi,
    getExplorerSnapshot: vi.fn(() => getExplorerSnapshot(root)),
    movePdfWithNotes: vi.fn((request) => movePdfWithNotes(root, request)),
    renameFile: vi.fn<Window["api"]["renameFile"]>(async (source, filename) => {
      const moved = await moveWorkspaceItemWithLinks(root, source, path.join(path.dirname(source), filename));
      return moved ? { success: true, ...moved } : { success: false, error: "Destination exists" };
    }),
    createPdfNote: vi.fn((request) => createPdfNote(root, request)),
    openTextFile: vi.fn((filePath) => readWorkspaceTextFile(filePath)),
    saveFile: vi.fn((filePath, content, version) => overwriteWorkspaceFileIfVersion(filePath, content, version)),
  };
  return {
    root,
    store,
    pdf,
    note,
    wrapper: ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>,
  };
};

it("saves drafts before grouped renames and remaps buffers, tabs, bookmarks, selection and expansion together", async () => {
  const { root, store, pdf, note, wrapper } = await setup();
  const { result } = renderHook(() => useFileRename({ withPdfNotes: true }), { wrapper });
  let outcome: Awaited<ReturnType<typeof result.current.saveRename>>;
  await act(async () => {
    outcome = await result.current.saveRename(pdf.path, "Renamed.pdf");
  });
  expect(outcome!).toMatchObject({ success: true, newPath: path.join(root, "Renamed.pdf") });
  const movedNote = path.join(root, "Renamed.pdf.notes/Summary.md");
  expect(await readFile(movedNote, "utf8")).toBe("[PDF](../Renamed.pdf#page=2)\nMy draft");
  expect(await readFile(path.join(root, "outside.md"), "utf8")).toBe("[[Renamed.pdf.notes/Summary]]");
  expect(window.api.saveFile).toHaveBeenCalledWith(
    note.path,
    "[PDF](../Paper.pdf#page=2)\nMy draft",
    expect.any(Object),
  );
  expect(store.get(fileBuffersByPathAtom)[movedNote]).toMatchObject({
    editorText: "[PDF](../Renamed.pdf#page=2)\nMy draft",
    savedText: "[PDF](../Renamed.pdf#page=2)\nMy draft",
  });
  expect(store.get(fileBuffersByPathAtom)[note.path]).toBeUndefined();
  expect(store.get(bookmarksAtom)[0].path).toBe(movedNote);
  expect(store.get(recentFilesAtom).map((file) => file.path)).toEqual([movedNote, path.join(root, "Renamed.pdf")]);
  expect(store.get(explorerSelectionPathsAtom)).toEqual([path.join(root, "Renamed.pdf"), movedNote]);
  expect(store.get(expandedDirectoriesAtom)).toContain("Renamed.pdf.notes");
  expect(Object.keys(store.get(openWorkspaceItemsByKeyAtom))).toContain(
    createFileWorkspaceItem({ ...note, path: movedNote }).key,
  );
  expect(state.taskMoves).toHaveBeenCalledWith(
    expect.arrayContaining([
      { fromPath: path.join(root, "Paper.pdf.notes"), toPath: path.join(root, "Renamed.pdf.notes"), directory: true },
    ]),
  );
  expect(store.get(pendingFileRenameAtom)).toBe(false);
});

it("does not call the grouped backend if a dirty note conflicts while saving", async () => {
  const { store, pdf, note, wrapper } = await setup();
  await writeFile(note.path, "external edits");
  const { result } = renderHook(() => useFileRename({ withPdfNotes: true }), { wrapper });
  await act(async () => {
    expect(await result.current.saveRename(pdf.path, "Renamed.pdf")).toMatchObject({ success: false });
  });
  expect(window.api.movePdfWithNotes).not.toHaveBeenCalled();
  expect(await readFile(pdf.path, "utf8")).toBe("PDF bytes");
  expect(store.get(fileBuffersByPathAtom)[note.path].editorText).toContain("My draft");
  expect(store.get(pendingFileRenameAtom)).toBe(false);
});

it("moves a PDF and its notes once when both it and a child are selected", async () => {
  const { root, store, pdf, note, wrapper } = await setup();
  const { result } = renderHook(() => useFileMove({ withPdfNotes: true }), { wrapper });
  await act(async () => {
    expect(await result.current.moveManyToDirectory([pdf, note], path.join(root, "Archive"))).toMatchObject({
      moved: [{ file: pdf, movedPath: path.join(root, "Archive/Paper.pdf") }],
      failures: [],
    });
  });
  expect(window.api.movePdfWithNotes).toHaveBeenCalledTimes(1);
  expect(store.get(fileBuffersByPathAtom)[path.join(root, "Archive/Paper.pdf.notes/Summary.md")].editorText).toContain(
    "My draft",
  );
  expect(store.get(expandedDirectoriesAtom)).toContain("Archive/Paper.pdf.notes");
});

it("creates a real note, expands its PDF and opens the note while preserving the existing PDF", async () => {
  const { root, store, pdf, wrapper } = await setup();
  const { result } = renderHook(() => useFileCreate(), { wrapper });
  await act(async () => {
    await result.current.createPdfNote(pdf);
  });
  const created = path.join(root, "Paper.pdf.notes/Untitled 1.md");
  expect(await readFile(created, "utf8")).toBe("");
  expect(await readFile(pdf.path, "utf8")).toBe("PDF bytes");
  expect(store.get(expandedDirectoriesAtom)).toContain("Paper.pdf.notes");
  expect(store.get(fileExplorerRevealRequestAtom)).toEqual({ relativePath: "Paper.pdf.notes/Untitled 1.md" });
  expect(store.get(currentFilePathAtom)).toBe(created);
  expect(store.get(notificationsAtom).some((entry) => entry.level === "error")).toBe(false);
});

it("reconciles only observed missing-source paths after a partial move and retains the error", async () => {
  const { root, store, pdf, note, wrapper } = await setup();
  const realMove = window.api.movePdfWithNotes;
  window.api.movePdfWithNotes = vi.fn<Window["api"]["movePdfWithNotes"]>(async (request) => {
    const moved = await realMove(request);
    if (!moved.success) throw new Error(moved.error);
    return {
      success: false,
      error: "Partial restoration",
      errorCode: "partial",
      revision: moved.revision,
      recoveryPaths: moved.movedRoots.map((entry) => ({ ...entry, sourceExists: false, destinationExists: true })),
    };
  });
  const { result } = renderHook(() => useFileRename({ withPdfNotes: true }), { wrapper });
  await act(async () => {
    expect(await result.current.saveRename(pdf.path, "Renamed.pdf")).toMatchObject({ success: false });
  });
  const destination = path.join(root, "Renamed.pdf.notes/Summary.md");
  expect(store.get(fileBuffersByPathAtom)[destination].editorText).toBe(await readFile(destination, "utf8"));
  expect(store.get(fileBuffersByPathAtom)[note.path]).toBeUndefined();
  expect(store.get(notificationsAtom).at(-1)?.message).toBe("Partial restoration");
});

it("does not guess a move when both original and destination paths survive", async () => {
  const { root, store, pdf, note, wrapper } = await setup();
  await writeFile(path.join(root, "Renamed.pdf"), "external PDF");
  window.api.movePdfWithNotes = vi.fn<Window["api"]["movePdfWithNotes"]>(async () => ({
    success: false,
    error: "Both paths survived",
    errorCode: "partial",
    revision: 1,
    recoveryPaths: [
      { source: pdf.path, destination: path.join(root, "Renamed.pdf"), sourceExists: true, destinationExists: true },
    ],
  }));
  const { result } = renderHook(() => useFileRename({ withPdfNotes: true }), { wrapper });
  await act(async () => {
    expect(await result.current.saveRename(pdf.path, "Another.pdf")).toMatchObject({ success: false });
  });
  expect(store.get(fileBuffersByPathAtom)[note.path].editorText).toContain("My draft");
  expect(store.get(bookmarksAtom)[0].path).toBe(note.path);
  expect(await readFile(path.join(root, "Renamed.pdf"), "utf8")).toBe("external PDF");
});

it("keeps a successfully created note open if the subsequent tree refresh fails", async () => {
  const { root, store, pdf, wrapper } = await setup();
  window.api.getExplorerSnapshot = vi.fn().mockRejectedValue(new Error("disconnected"));
  const { result } = renderHook(() => useFileCreate(), { wrapper });
  await act(async () => {
    await result.current.createPdfNote(pdf);
  });
  expect(store.get(currentFilePathAtom)).toBe(path.join(root, "Paper.pdf.notes/Untitled 1.md"));
  expect(await readFile(path.join(root, "Paper.pdf.notes/Untitled 1.md"), "utf8")).toBe("");
  expect(store.get(notificationsAtom).at(-1)?.title).toBe("Note created");
});

it("retains single-file rename behavior outside the explorer", async () => {
  const { root, pdf, wrapper } = await setup();
  const { result } = renderHook(() => useFileRename(), { wrapper });
  await act(async () => {
    expect(await result.current.saveRename(pdf.path, "Renamed.pdf")).toMatchObject({ success: true });
  });
  expect(window.api.movePdfWithNotes).not.toHaveBeenCalled();
  expect(await readFile(path.join(root, "Paper.pdf.notes/Summary.md"), "utf8")).toContain("My draft");
  expect((await getExplorerSnapshot(root)).pdfNotesGroups).toEqual([]);
});
