import { taskBoardPreferencesAtom } from "../src/renderer/src/store/taskBoardPreferencesStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { fileLoadStatesByPathAtom } from "../src/renderer/src/store/fileLoadStore";
import {
  applyBackgroundNoteLinkMoveAtom,
  fileBuffersByPathAtom,
  PDF_LINK_CONFLICT_MESSAGE,
} from "../src/renderer/src/store/fileBufferStore";
import { saveDirtyFileBuffer } from "../src/renderer/src/features/files/dirtyFileBuffers";
import { reconcileFileBuffer } from "../src/renderer/src/features/files/fileReconciliation";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWorkspaceSession } from "../src/renderer/src/app/useWorkspaceSession";
import { fileTreeAtom, fileTreeLoadStateAtom } from "../src/renderer/src/store/fileExplorerStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { openWorkspaceResourceAtom } from "../src/renderer/src/store/workspaceActionStore";
import { createFileWorkspaceItem, createTaskBoardWorkspaceItem } from "../src/shared/workspace";
import type { WorkspaceSession } from "../src/shared/workspace-session";
import { parseWorkspaceSession } from "../src/shared/workspace-session";
import {
  flushWorkspaceSessionAtom,
  workspaceSessionViewPositionsAtom,
} from "../src/renderer/src/store/workspaceViewStateStore";
import { saveWorkspaceSessionViewPositionAtom } from "../src/renderer/src/store/editorTabStore";
import { CAPTURE_WORKSPACE_VIEW_POSITIONS } from "../src/renderer/src/features/workspace/useWorkspaceViewPosition";
const service = vi.hoisted(() => ({ readTextFile: vi.fn() }));
vi.mock("@renderer/features/files/workspaceFileService", async (original) => ({
  ...(await original<typeof import("../src/renderer/src/features/files/workspaceFileService")>()),
  ...service,
}));
const note = createFileWorkspaceItem({
  id: "note",
  filename: "Note",
  path: "/notes/note.md",
  relativePath: "note.md",
  isDirectory: false,
  mimeType: "text/markdown",
});
const session = {
  version: 1,
  activePaneId: "restored-pane",
  panes: [{ id: "restored-pane", tabs: ["restored-tab"], activeTabId: "restored-tab", size: 1 }],
  tabs: [createEditorTab("restored-tab", note.key)],
  expandedDirectories: [],
  fileAccesses: {},
  recentFilePaths: [],
  explorerSections: { bookmarks: true, files: true, recent: false },
  explorerSectionSizes: { bookmarks: 1, files: 2, recent: 1 },
  taskBoard: {
    selectedProject: "Research",
    activeSavedFilterId: null,
    expandedSubtaskPaths: [],
    dueDateEndFilter: "",
    dueDateFilter: "",
    dueFilter: "all",
    lifecycleView: "active",
    priorityFilters: [],
    savedFilters: [],
    searchQuery: "",
    sortRules: [],
    tagFilters: [],
  },
} satisfies WorkspaceSession;
const deferred = () => {
  let resolve!: (value: WorkspaceSession | null) => void;
  const promise = new Promise<WorkspaceSession | null>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const setup = () => {
  const store = createStore();
  store.set(fileTreeAtom, [note.file]);
  store.set(fileTreeLoadStateAtom, "ready");
  const wrapper = ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>;
  return { store, ...renderHook(() => useWorkspaceSession(), { wrapper }) };
};
beforeEach(() => {
  service.readTextFile
    .mockReset()
    .mockResolvedValue({ success: true, content: "loaded note", version: { id: "one", mtimeMs: 1, sizeBytes: 11 } });
  window.config = {
    getMainDirectoryPathSync: () => "/notes",
    readWorkspaceSession: vi.fn().mockResolvedValue(session),
    saveWorkspaceSession: vi.fn().mockResolvedValue(undefined),
  } as unknown as Window["config"];
});
afterEach(cleanup);

describe("workspace restoration lifetime", () => {
  it.each(["error", "conflict"] as const)(
    "keeps ambiguous PDF links blocked after restarting with save state %s and reconciling disk",
    async (phase) => {
      const path = note.file.path;
      const destination = "./Paper.pdf#page=1";
      const original = `[old](${destination})\n`;
      const draft = `[edited](${destination})\nmore typing\n`;
      const disk = { content: "[old](Prior/Paper.pdf#page=1)\n", version: { id: "moved", mtimeMs: 2, sizeBytes: 29 } };
      const first = setup();
      await waitFor(() => expect(first.store.get(flushWorkspaceSessionAtom)).toBeTypeOf("function"));
      act(() => {
        first.store.set(fileBuffersByPathAtom, {
          [path]: { savedText: disk.content, editorText: draft, version: disk.version },
        });
        first.store.set(applyBackgroundNoteLinkMoveAtom, {
          updates: [],
          root: "/notes",
          move: {
            beforePaths: ["Prior/note.md", "Prior/Paper.pdf", "Paper.pdf"],
            afterPaths: ["note.md", "Prior/Paper.pdf", "Paper.pdf"],
          },
          beforeSources: new Map([["/notes/Prior/note.md", original]]),
        });
        if (phase === "conflict") first.store.set(fileSaveStatesByPathAtom, { [path]: { phase } });
      });
      const expected = [{ destination, candidates: ["Paper.pdf", "Prior/Paper.pdf"] }];
      expect(first.store.get(fileBuffersByPathAtom)[path].pdfLinkConflicts).toEqual(expected);
      await act(async () => first.store.get(flushWorkspaceSessionAtom)!());
      const snapshot = vi.mocked(window.config.saveWorkspaceSession).mock.lastCall![0];
      first.unmount();
      vi.mocked(window.config.readWorkspaceSession).mockResolvedValue(
        parseWorkspaceSession(JSON.parse(JSON.stringify(snapshot))),
      );
      service.readTextFile.mockResolvedValue({ success: true, ...disk });
      const { store } = setup();
      await waitFor(() => expect(store.get(flushWorkspaceSessionAtom)).toBeTypeOf("function"));
      expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe(draft);
      expect(store.get(fileSaveStatesByPathAtom)[path]).toMatchObject({
        phase: "error",
        message: PDF_LINK_CONFLICT_MESSAGE,
      });
      act(() => {
        reconcileFileBuffer(store, path, disk);
      });
      const save = vi.fn().mockResolvedValue({ success: true, version: disk.version });
      expect(await saveDirtyFileBuffer(store, path, draft, save)).toEqual({
        success: false,
        error: PDF_LINK_CONFLICT_MESSAGE,
      });
      expect(save).not.toHaveBeenCalled();
      expect(store.get(fileBuffersByPathAtom)[path].pdfLinkConflicts).toEqual(expected);
      const fixed = draft.replace(destination, "Prior/Paper.pdf#page=1");
      store.set(fileBuffersByPathAtom, (buffers) => ({ [path]: { ...buffers[path], editorText: fixed } }));
      expect(await saveDirtyFileBuffer(store, path, fixed, save)).toEqual({ success: true });
      expect(save).toHaveBeenCalledExactlyOnceWith(path, fixed, disk.version);
    },
  );

  it("keeps disk review and link choices together when the recovered base differs from disk", async () => {
    const path = note.file.path;
    const destination = "./Paper.pdf#page=1";
    const pdfLinkConflicts = [{ destination, candidates: ["Paper.pdf", "Prior/Paper.pdf"] }];
    const draft = { savedText: "previous", editorText: `[paper](${destination})`, pdfLinkConflicts };
    vi.mocked(window.config.readWorkspaceSession).mockResolvedValue({
      ...session,
      conflictedDrafts: [{ path, ...draft }],
    });
    const { store } = setup();
    await waitFor(() => expect(store.get(flushWorkspaceSessionAtom)).toBeTypeOf("function"));
    expect(store.get(fileBuffersByPathAtom)[path]).toEqual(draft);
    expect(store.get(fileSaveStatesByPathAtom)[path]).toMatchObject({
      phase: "conflict",
      remote: { content: "loaded note" },
    });
  });

  it("round-trips conflicted drafts without adopting a newer disk version as their base", async () => {
    const first = setup();
    await waitFor(() => expect(first.store.get(flushWorkspaceSessionAtom)).toBeTypeOf("function"));
    act(() => {
      first.store.set(fileBuffersByPathAtom, {
        [note.file.path]: {
          savedText: "original base",
          editorText: "unsaved draft",
          version: { id: "old", mtimeMs: 1, sizeBytes: 13 },
        },
      });
      first.store.set(fileSaveStatesByPathAtom, { [note.file.path]: { phase: "conflict" } });
    });
    await act(async () => {
      await first.store.get(flushWorkspaceSessionAtom)!();
    });
    const saved = vi.mocked(window.config.saveWorkspaceSession).mock.lastCall![0];
    expect(saved.conflictedDrafts?.[0]).toMatchObject({ savedText: "original base", editorText: "unsaved draft" });
    expect(parseWorkspaceSession(saved)?.conflictedDrafts).toEqual(saved.conflictedDrafts);
    first.unmount();
    vi.mocked(window.config.readWorkspaceSession).mockResolvedValue(saved);
    service.readTextFile.mockResolvedValue({ success: false, error: "ENOENT" });
    const second = setup();
    await waitFor(() =>
      expect(second.store.get(fileBuffersByPathAtom)[note.file.path]?.editorText).toBe("unsaved draft"),
    );
    expect(second.store.get(fileBuffersByPathAtom)[note.file.path].savedText).toBe("original base");
    expect(second.store.get(fileSaveStatesByPathAtom)[note.file.path].phase).toBe("conflict");
    expect(second.store.get(fileLoadStatesByPathAtom)[note.file.path]).toBeUndefined();
  });

  it("recovers task preview drafts without a note tab and ignores drafts outside the workspace", async () => {
    const board = createTaskBoardWorkspaceItem();
    const draft = { path: note.file.path, savedText: "base", editorText: "task preview edits" };
    const missing = { ...draft, path: "/notes/missing.md" };
    vi.mocked(window.config.readWorkspaceSession).mockResolvedValue({
      ...session,
      tabs: [createEditorTab("restored-tab", board.key)],
      conflictedDrafts: [
        draft,
        missing,
        { ...draft, path: "/other/note.md" },
        { ...draft, path: "/notes/../other/note.md" },
        { ...draft, path: "/notes/paper.pdf" },
      ],
    });
    const { store } = setup();
    await waitFor(() => expect(store.get(flushWorkspaceSessionAtom)).toBeTypeOf("function"));
    expect(store.get(workspaceTabsByIdAtom)["restored-tab"].currentResourceKey).toBe(board.key);
    expect(store.get(fileSaveStatesByPathAtom)[draft.path]?.phase).toBe("conflict");
    await act(async () => store.get(flushWorkspaceSessionAtom)!());
    expect(vi.mocked(window.config.saveWorkspaceSession).mock.lastCall?.[0].conflictedDrafts).toEqual([draft, missing]);
  });

  it("flushes a coherent new-tab and pane snapshot before React effects have caught up", async () => {
    const first = setup();
    await waitFor(() => expect(first.store.get(flushWorkspaceSessionAtom)).toBeTypeOf("function"));
    await act(async () => {
      first.store.set(openWorkspaceResourceAtom, { item: createTaskBoardWorkspaceItem(), openInNewTab: true });
      await first.store.get(flushWorkspaceSessionAtom)!();
    });
    const saved = vi.mocked(window.config.saveWorkspaceSession).mock.lastCall![0];
    const board = saved.tabs.find((tab) => tab.currentResourceKey === createTaskBoardWorkspaceItem().key)!;
    expect(board).toBeDefined();
    expect(saved.panes.some((pane) => pane.tabs.includes(board.id) && pane.activeTabId === board.id)).toBe(true);
  });
  it("serializes mounted view positions during final flush and hydrates them into a fresh store", async () => {
    const first = setup();
    await waitFor(() => expect(first.store.get(flushWorkspaceSessionAtom)).toBeTypeOf("function"));
    const position = {
      kind: "pdf" as const,
      page: 7,
      scale: 1.5,
      zoomMode: "custom" as const,
      spreadMode: "odd" as const,
      anchor: { pageNumber: 7, pageX: 0.5, pageY: 0.4, localX: 400, localY: 300 },
    };
    const capture = () =>
      first.store.set(saveWorkspaceSessionViewPositionAtom, { tabId: "restored-tab", resourceKey: note.key, position });
    window.addEventListener(CAPTURE_WORKSPACE_VIEW_POSITIONS, capture);
    try {
      await act(async () => first.store.get(flushWorkspaceSessionAtom)!());
    } finally {
      window.removeEventListener(CAPTURE_WORKSPACE_VIEW_POSITIONS, capture);
    }
    const saved = vi.mocked(window.config.saveWorkspaceSession).mock.lastCall![0];
    expect(saved.tabs[0].viewPositions?.[note.key]).toEqual(position);
    first.unmount();
    expect(first.store.get(flushWorkspaceSessionAtom)).toBeNull();
    window.config.readWorkspaceSession = vi
      .fn()
      .mockResolvedValue(parseWorkspaceSession(JSON.parse(JSON.stringify(saved))));
    const second = setup();
    await waitFor(() =>
      expect(second.store.get(workspaceSessionViewPositionsAtom)["restored-tab"]?.[note.key]).toEqual(position),
    );
  });
  it("restores the selected project and saves later selections", async () => {
    const { store } = setup();
    await waitFor(() => expect(store.get(taskBoardPreferencesAtom).selectedProject).toBe("Research"));
    act(() => store.set(taskBoardPreferencesAtom, (current) => ({ ...current, selectedProject: "Writing" })));
    await waitFor(() =>
      expect(vi.mocked(window.config.saveWorkspaceSession).mock.lastCall?.[0].taskBoard.selectedProject).toBe(
        "Writing",
      ),
    );
  });

  it("saves explicit subtask expansions and restores them into a fresh store", async () => {
    const first = setup();
    await waitFor(() => expect(first.store.get(taskBoardPreferencesAtom).selectedProject).toBe("Research"));
    act(() =>
      first.store.set(taskBoardPreferencesAtom, (current) => ({ ...current, expandedSubtaskPaths: [note.file.path] })),
    );
    await act(async () => first.store.get(flushWorkspaceSessionAtom)!());
    const saved = vi.mocked(window.config.saveWorkspaceSession).mock.lastCall![0];
    expect(saved.taskBoard.expandedSubtaskPaths).toEqual([note.file.path]);
    first.unmount();
    window.config.readWorkspaceSession = vi
      .fn()
      .mockResolvedValue(parseWorkspaceSession(JSON.parse(JSON.stringify(saved))));
    const second = setup();
    await waitFor(() =>
      expect(second.store.get(taskBoardPreferencesAtom).expandedSubtaskPaths).toEqual([note.file.path]),
    );
  });

  it("survives tree refresh during restoration and enables later session persistence", async () => {
    const load = deferred();
    vi.mocked(window.config.readWorkspaceSession).mockReturnValue(load.promise);
    const { store } = setup();
    act(() => {
      store.set(fileTreeLoadStateAtom, "loading");
      store.set(fileTreeAtom, [{ ...note.file }]);
      store.set(fileTreeLoadStateAtom, "ready");
    });
    await act(async () => {
      load.resolve(session);
      await load.promise;
    });
    await waitFor(() => expect(store.get(workspaceTabsByIdAtom)["restored-tab"]).toBeDefined());
    act(() => store.set(openWorkspaceResourceAtom, { item: createTaskBoardWorkspaceItem(), openInNewTab: true }));
    await waitFor(() => expect(window.config.saveWorkspaceSession).toHaveBeenCalled());
    expect(vi.mocked(window.config.saveWorkspaceSession).mock.lastCall?.[0].tabs).toHaveLength(2);
    expect(window.config.readWorkspaceSession).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite navigation performed while saved-session reading is pending", async () => {
    const load = deferred();
    vi.mocked(window.config.readWorkspaceSession).mockReturnValue(load.promise);
    const { store } = setup();
    const board = createTaskBoardWorkspaceItem();
    act(() => store.set(openWorkspaceResourceAtom, { item: board }));
    const userTabs = store.get(workspaceTabsByIdAtom);
    await act(async () => {
      load.resolve(session);
      await load.promise;
    });
    expect(store.get(workspaceTabsByIdAtom)).toBe(userTabs);
    await waitFor(() => expect(window.config.saveWorkspaceSession).toHaveBeenCalled());
  });

  it("ignores an old workspace response after the hook starts restoring a different root", async () => {
    const oldLoad = deferred(),
      newLoad = deferred();
    vi.mocked(window.config.readWorkspaceSession)
      .mockReturnValueOnce(oldLoad.promise)
      .mockReturnValueOnce(newLoad.promise);
    const { store, rerender } = setup();
    const nextNote = createFileWorkspaceItem({
      ...note.file,
      id: "other",
      path: "/other/other.md",
      relativePath: "other.md",
    });
    window.config.getMainDirectoryPathSync = () => "/other";
    act(() => {
      store.set(fileTreeAtom, [nextNote.file]);
      rerender();
    });
    await act(async () => {
      oldLoad.resolve(session);
      await oldLoad.promise;
    });
    expect(store.get(workspaceTabsByIdAtom)["restored-tab"]).toBeUndefined();
    const nextSession = { ...session, tabs: [createEditorTab("restored-tab", nextNote.key)] };
    await act(async () => {
      newLoad.resolve(nextSession);
      await newLoad.promise;
    });
    expect(store.get(workspaceTabsByIdAtom)["restored-tab"].currentResourceKey).toBe(nextNote.key);
  });

  it("can remount after cancellation without the cancelled attempt overwriting the new restore", async () => {
    const load = deferred();
    vi.mocked(window.config.readWorkspaceSession).mockReturnValueOnce(load.promise).mockResolvedValue(session);
    const { store, unmount } = setup();
    unmount();
    const wrapper = ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>;
    renderHook(() => useWorkspaceSession(), { wrapper });
    await waitFor(() => expect(store.get(workspaceTabsByIdAtom)["restored-tab"]).toBeDefined());
    const restoredTabs = store.get(workspaceTabsByIdAtom);
    await act(async () => {
      load.resolve(session);
      await load.promise;
    });
    expect(store.get(workspaceTabsByIdAtom)).toBe(restoredTabs);
    expect(window.config.readWorkspaceSession).toHaveBeenCalledTimes(2);
  });

  it("keeps failed restored-note reads explicit and retryable instead of silently showing a blank editor", async () => {
    service.readTextFile.mockResolvedValue({ success: false, error: "EACCES: permission denied" });
    const { store } = setup();
    await waitFor(() => expect(store.get(workspaceTabsByIdAtom)["restored-tab"]).toBeDefined());
    expect(store.get(fileBuffersByPathAtom)[note.file.path]).toBeUndefined();
    expect(store.get(fileLoadStatesByPathAtom)[note.file.path]).toEqual({
      phase: "error",
      message: "EACCES: permission denied",
    });
  });

  it.each([null, new Error("unreadable session")])(
    "enables future persistence after missing/failed session read: %s",
    async (outcome) => {
      if (outcome instanceof Error) vi.mocked(window.config.readWorkspaceSession).mockRejectedValue(outcome);
      else vi.mocked(window.config.readWorkspaceSession).mockResolvedValue(outcome);
      const { store } = setup();
      await act(async () => {
        await Promise.resolve();
      });
      act(() => store.set(openWorkspaceResourceAtom, { item: createTaskBoardWorkspaceItem() }));
      await waitFor(() => expect(window.config.saveWorkspaceSession).toHaveBeenCalled());
      expect(store.get(workspacePanesAtom)[0].tabs).toHaveLength(1);
    },
  );
});
