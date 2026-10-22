import { act, cleanup, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FileItem } from "../src/shared/file-item";
import { createFileWorkspaceItem, createFileWorkspaceItemKey } from "../src/shared/workspace";
import { activePaneIdAtom, workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { notificationsAtom } from "../src/renderer/src/store/NotificationsStore";
import { openWorkspaceItemsByKeyAtom } from "../src/renderer/src/store/workspaceResourceStore";

const actions = vi.hoisted(() => ({
  createMarkdownFile: vi.fn(),
  open: vi.fn(),
  remove: vi.fn(),
  saveDirtyFileBuffers: vi.fn(),
}));
vi.mock("../src/renderer/src/features/files/fileActions", () => ({
  useFileCreate: () => ({ createMarkdownFile: actions.createMarkdownFile }),
  useFileOpen: () => ({ open: actions.open }),
  useFileRemove: () => ({ remove: actions.remove }),
}));
vi.mock("../src/renderer/src/features/files/dirtyFileBuffers", () => ({
  saveDirtyFileBuffers: actions.saveDirtyFileBuffers,
}));

import { useDailyNoteOpen } from "../src/renderer/src/features/daily-notes/useDailyNoteOpen";

const fileForDay = (day: number): FileItem => ({
  id: `daily-${day}`,
  filename: `2026-10-${day}.md`,
  relativePath: `Journal/2026-10-${day}.md`,
  path: `/notes/Journal/2026-10-${day}.md`,
  isDirectory: false,
  mimeType: "text/markdown",
});
const source = fileForDay(22);
const target = fileForDay(23);
const date = new Date(2026, 9, 23);
const options = { paneId: "source-pane", targetTabId: "source-tab", openInNewTab: false };
const expectedOpenOptions = { focusEditor: true, ...options };
let workspacePath = "/notes";

beforeEach(() => {
  workspacePath = "/notes";
  vi.stubGlobal("config", {
    getMainDirectoryPathSync: () => workspacePath,
    getConfigValue: vi.fn(async () => "Journal"),
  });
  actions.createMarkdownFile.mockReset().mockResolvedValue(null);
  actions.open.mockReset().mockResolvedValue(true);
  actions.remove.mockReset().mockResolvedValue(true);
  actions.saveDirtyFileBuffers.mockReset().mockResolvedValue({ success: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function setup(files: FileItem[] = [source, target]) {
  const store = createStore();
  const sourceTab = createEditorTab("source-tab", createFileWorkspaceItemKey(source.path));
  const targetTab = createEditorTab("other-tab", createFileWorkspaceItemKey(target.path));
  sourceTab.backStack.unshift(createFileWorkspaceItemKey("/notes/previous.md"));
  store.set(fileTreeAtom, files);
  store.set(workspaceTabsByIdAtom, { [sourceTab.id]: sourceTab, [targetTab.id]: targetTab });
  store.set(workspacePanesAtom, [
    { id: "source-pane", tabs: [sourceTab.id], activeTabId: sourceTab.id, size: 1 },
    { id: "other-pane", tabs: [targetTab.id], activeTabId: targetTab.id, size: 1 },
  ]);
  store.set(activePaneIdAtom, "source-pane");
  const wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
  const hook = renderHook(useDailyNoteOpen, { wrapper });
  return { store, sourceTab, targetTab, ...hook };
}

describe("daily-note navigation in a regular tab", () => {
  it("saves the originating tab before navigating there even when the target is open in another pane", async () => {
    let finishSave!: (result: { success: true }) => void;
    actions.saveDirtyFileBuffers.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSave = resolve;
      }),
    );
    const { result, store } = setup();
    let operation!: Promise<boolean>;
    act(() => {
      operation = result.current(date, "Journal", options);
    });
    expect(actions.open).not.toHaveBeenCalled();
    const matches = actions.saveDirtyFileBuffers.mock.lastCall?.[1] as (path: string) => boolean;
    expect(matches(source.path)).toBe(true);
    expect(matches("/notes/previous.md")).toBe(true);
    expect(matches(target.path)).toBe(false);
    await act(async () => finishSave({ success: true }));
    expect(await operation).toBe(true);
    expect(actions.open).toHaveBeenCalledExactlyOnceWith(target, expectedOpenOptions);
    expect(actions.createMarkdownFile).not.toHaveBeenCalled();
    expect(store.get(activePaneIdAtom)).toBe("source-pane");
  });

  it("creates a missing dated note without auto-opening another tab, then opens it in the source tab", async () => {
    actions.createMarkdownFile.mockResolvedValueOnce(target);
    const { result, store } = setup([source]);
    let opened = false;
    await act(async () => {
      opened = await result.current(date, "Journal", options);
    });
    expect(opened).toBe(true);
    expect(actions.createMarkdownFile).toHaveBeenCalledExactlyOnceWith("/notes/Journal", "2026-10-23.md", "", false, {
      openInNewTab: false,
    });
    expect(actions.open).toHaveBeenCalledExactlyOnceWith(target, expectedOpenOptions);
    const notification = store.get(notificationsAtom)[0];
    expect(notification.title).toBe("Daily note created");
    await notification.action?.onClick();
    expect(actions.remove).toHaveBeenCalledWith(target);
  });

  it("reuses a retained open target before the explorer has indexed it", async () => {
    const { result, store } = setup([source]);
    const item = createFileWorkspaceItem(target);
    store.set(openWorkspaceItemsByKeyAtom, { [item.key]: item });
    expect(await result.current(date, "Journal", options)).toBe(true);
    expect(actions.open).toHaveBeenCalledExactlyOnceWith(target, expectedOpenOptions);
    expect(actions.createMarkdownFile).not.toHaveBeenCalled();
  });

  it("does not navigate or create after a failed source save", async () => {
    actions.saveDirtyFileBuffers.mockResolvedValueOnce({ success: false, error: "Disk full" });
    const { result } = setup([source]);
    expect(await result.current(date, "Journal", options)).toBe(false);
    expect(actions.createMarkdownFile).not.toHaveBeenCalled();
    expect(actions.open).not.toHaveBeenCalled();
  });

  it("does not open or manufacture a numbered duplicate when creation fails", async () => {
    const { result, store } = setup([source]);
    expect(await result.current(date, "Journal", options)).toBe(false);
    expect(actions.open).not.toHaveBeenCalled();
    expect(actions.createMarkdownFile).toHaveBeenCalledWith("/notes/Journal", "2026-10-23.md", "", false, {
      openInNewTab: false,
    });
    expect(store.get(notificationsAtom)).toEqual([]);
  });

  it("cancels navigation when its source tab closes during saving", async () => {
    let finishSave!: (result: { success: true }) => void;
    actions.saveDirtyFileBuffers.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSave = resolve;
      }),
    );
    const { result, store } = setup([source]);
    const operation = result.current(date, "Journal", options);
    act(() => store.set(workspaceTabsByIdAtom, {}));
    await act(async () => finishSave({ success: true }));
    expect(await operation).toBe(false);
    expect(actions.createMarkdownFile).not.toHaveBeenCalled();
    expect(actions.open).not.toHaveBeenCalled();
  });

  it("captures the source before awaiting its configured directory", async () => {
    let finishConfig!: (value: string) => void;
    vi.mocked(window.config.getConfigValue).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishConfig = resolve;
      }),
    );
    const { result, store, sourceTab, targetTab } = setup();
    const operation = result.current(date, undefined, options);
    act(() =>
      store.set(workspaceTabsByIdAtom, {
        [sourceTab.id]: { ...sourceTab, currentResourceKey: createFileWorkspaceItemKey("/notes/another.md") },
        [targetTab.id]: targetTab,
      }),
    );
    await act(async () => finishConfig("Journal"));
    expect(await operation).toBe(false);
    expect(actions.saveDirtyFileBuffers).not.toHaveBeenCalled();
    expect(actions.open).not.toHaveBeenCalled();
  });

  it.each(["tab", "workspace"])(
    "does not reopen a source after its %s changes while a file is being created",
    async (change) => {
      let finishCreate!: (file: FileItem) => void;
      actions.createMarkdownFile.mockReturnValueOnce(
        new Promise<FileItem>((resolve) => {
          finishCreate = resolve;
        }),
      );
      const { result, store } = setup([source]);
      const operation = result.current(date, "Journal", options);
      await act(async () => {
        await Promise.resolve();
      });
      expect(actions.createMarkdownFile).toHaveBeenCalledOnce();
      if (change === "tab") act(() => store.set(workspaceTabsByIdAtom, {}));
      else workspacePath = "/another-workspace";
      await act(async () => finishCreate(target));
      expect(await operation).toBe(false);
      expect(actions.open).not.toHaveBeenCalled();
    },
  );

  it("returns a failure notification instead of rejecting an unexpected file-open error", async () => {
    actions.open.mockRejectedValueOnce(new Error("The file is unavailable"));
    const { result, store } = setup();
    let opened = true;
    await act(async () => {
      opened = await result.current(date, "Journal", options);
    });
    expect(opened).toBe(false);
    expect(store.get(notificationsAtom)[0]).toMatchObject({
      title: "Could not open daily note",
      message: "The file is unavailable",
    });
  });

  it("keeps the default behavior of activating an already-open daily-note tab", async () => {
    const { result, store } = setup();
    let opened = false;
    await act(async () => {
      opened = await result.current(date, "Journal");
    });
    expect(opened).toBe(true);
    expect(store.get(activePaneIdAtom)).toBe("other-pane");
    expect(actions.saveDirtyFileBuffers).not.toHaveBeenCalled();
    expect(actions.open).not.toHaveBeenCalled();
  });
});
