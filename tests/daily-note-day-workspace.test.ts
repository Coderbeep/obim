import { createStore } from "jotai/vanilla";
import { describe, expect, it } from "vitest";

import { getWorkspaceItemTitle } from "../src/renderer/src/features/workspace/workspaceItemView";
import { workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { closeWorkspaceTabAtom } from "../src/renderer/src/store/workspaceActionStore";
import {
  getWorkspaceItemBufferPaths,
  getWorkspaceTabBufferPaths,
} from "../src/renderer/src/store/workspaceBufferOwnership";
import {
  currentFileAtom,
  currentFilePathAtom,
  openWorkspaceItemsByKeyAtom,
} from "../src/renderer/src/store/workspaceResourceStore";
import {
  createDailyNoteDayWorkspaceItem,
  createWorkspaceItemKey,
  getWorkspaceFilePath,
  getWorkspaceReferenceFilePathFromKey,
  isAppWorkspaceItem,
  isDailyNoteDayWorkspaceItem,
  isFileWorkspaceItem,
  resolveStoredWorkspaceItem,
  restoreStaticWorkspaceItem,
  WORKSPACE_ITEM_KINDS,
} from "../src/shared/workspace";

describe("empty daily-note workspace dates", () => {
  it("round-trips a dated resource independently of a file or workspace root", () => {
    const item = createDailyNoteDayWorkspaceItem("Journal\\Daily\\2024-02-29.md");
    expect(item).toEqual({
      key: "daily-note-day:Journal%2FDaily%2F2024-02-29.md",
      kind: WORKSPACE_ITEM_KINDS.dailyNoteDay,
      title: "2024-02-29",
      relativePath: "Journal/Daily/2024-02-29.md",
      date: "2024-02-29",
      directory: "Journal/Daily",
    });
    expect(isDailyNoteDayWorkspaceItem(item)).toBe(true);
    expect(isFileWorkspaceItem(item)).toBe(false);
    expect(isAppWorkspaceItem(item)).toBe(false);
    expect(restoreStaticWorkspaceItem(item!.key)).toEqual(item);
    expect(resolveStoredWorkspaceItem(item!.key, {})).toEqual(item);
    expect(getWorkspaceItemTitle({}, null, item!.key)).toBe("2024-02-29");
    expect(createDailyNoteDayWorkspaceItem("2026-10-23.md")?.directory).toBe("");
  });

  it.each([
    "../Journal/2026-10-23.md",
    "/Journal/2026-10-23.md",
    "C:\\Journal\\2026-10-23.md",
    "Journal/./2026-10-23.md",
    "Journal//2026-10-23.md",
    "Journal/2023-02-29.md",
    "Journal/2026-02-30.md",
    "Journal/2026-13-01.md",
    "Journal/2026-00-01.md",
    "Journal/2026-10-00.md",
    "Journal/2026-10-32.md",
    "Journal/2026-10-23.txt",
    "Journal/2026-1-23.md",
    "Journal/2026-10-23.md/extra",
  ])("rejects unsafe or invalid persisted date paths (%s)", (relativePath) => {
    expect(createDailyNoteDayWorkspaceItem(relativePath)).toBeNull();
    expect(
      restoreStaticWorkspaceItem(createWorkspaceItemKey({ kind: WORKSPACE_ITEM_KINDS.dailyNoteDay, id: relativePath })),
    ).toBeNull();
  });

  it("has no file path, buffer, or file actions while remaining an ordinary closeable tab", () => {
    const item = createDailyNoteDayWorkspaceItem("Journal/2026-10-23.md")!;
    const store = createStore();
    store.set(workspacePanesAtom, [{ id: "pane-1", tabs: ["day"], activeTabId: "day", size: 1 }]);
    store.set(workspaceTabsByIdAtom, { day: createEditorTab("day", item.key) });
    store.set(openWorkspaceItemsByKeyAtom, { [item.key]: item });
    expect(getWorkspaceFilePath(item)).toBe("");
    expect(getWorkspaceReferenceFilePathFromKey(item.key)).toBeNull();
    expect(getWorkspaceItemBufferPaths(item)).toEqual([]);
    expect(getWorkspaceTabBufferPaths(store.get, "day")).toEqual([]);
    expect(store.get(currentFileAtom)).toBeNull();
    expect(store.get(currentFilePathAtom)).toBe("");
    expect(store.set(closeWorkspaceTabAtom, { paneId: "pane-1", tabId: "day" })).toBe(true);
  });
});
