import { createStore } from "jotai/vanilla";
import { describe, expect, it } from "vitest";

import { workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import {
  closeWorkspaceTabAtom,
  remapWorkspaceFileReferencesAtom,
  removeWorkspaceFileReferencesAtom,
} from "../src/renderer/src/store/workspaceActionStore";
import { getWorkspaceTabBufferPaths } from "../src/renderer/src/store/workspaceBufferOwnership";
import {
  currentFileAtom,
  currentFilePathAtom,
  openWorkspaceItemsByKeyAtom,
} from "../src/renderer/src/store/workspaceResourceStore";
import { createCalendarWorkspaceItem, isCalendarWorkspaceItem } from "../src/shared/workspace";

const note = {
  id: "/notes/Daily/2026-10-22.md",
  path: "/notes/Daily/2026-10-22.md",
  relativePath: "Daily/2026-10-22.md",
  filename: "2026-10-22.md",
  mimeType: "text/markdown",
  isDirectory: false as const,
};
const setup = () => {
  const store = createStore();
  const calendar = { ...createCalendarWorkspaceItem(), file: note };
  store.set(workspacePanesAtom, [{ id: "pane-1", tabs: ["calendar-tab"], activeTabId: "calendar-tab", size: 1 }]);
  store.set(workspaceTabsByIdAtom, { "calendar-tab": createEditorTab("calendar-tab", calendar.key) });
  store.set(openWorkspaceItemsByKeyAtom, { [calendar.key]: calendar });
  return { store, calendar };
};

describe("Calendar editor ownership", () => {
  it("owns the selected note for save commands and prevents closing an unsaved draft", () => {
    const { store } = setup();
    store.set(fileBuffersByPathAtom, { [note.path]: { savedText: "before", editorText: "draft" } });
    expect(store.get(currentFileAtom)).toEqual(note);
    expect(store.get(currentFilePathAtom)).toBe(note.path);
    expect(getWorkspaceTabBufferPaths(store.get, "calendar-tab")).toEqual([note.path]);
    expect(store.set(closeWorkspaceTabAtom, { paneId: "pane-1", tabId: "calendar-tab" })).toBe(false);
    expect(store.get(workspaceTabsByIdAtom)["calendar-tab"]).toBeDefined();
    store.set(fileBuffersByPathAtom, { [note.path]: { savedText: "draft", editorText: "draft" } });
    expect(store.set(closeWorkspaceTabAtom, { paneId: "pane-1", tabId: "calendar-tab" })).toBe(true);
  });

  it("follows a selected note when moved while retaining the Calendar resource", () => {
    const { store, calendar } = setup();
    const nextPath = "/notes/Journal/2026-10-22.md";
    store.set(remapWorkspaceFileReferencesAtom, {
      notesDirectoryPath: "/notes",
      remapPath: (path) => (path === note.path ? nextPath : path),
    });
    expect(store.get(currentFilePathAtom)).toBe(nextPath);
    expect(store.get(currentFileAtom)?.relativePath).toBe("Journal/2026-10-22.md");
    expect(store.get(workspaceTabsByIdAtom)["calendar-tab"].currentResourceKey).toBe(calendar.key);
  });

  it("keeps Calendar open after its selected note is trashed and releases the file", () => {
    const { store, calendar } = setup();
    store.set(removeWorkspaceFileReferencesAtom, { removedItems: [note] });
    const item = store.get(openWorkspaceItemsByKeyAtom)[calendar.key];
    expect(isCalendarWorkspaceItem(item)).toBe(true);
    expect(store.get(currentFileAtom)).toBeNull();
    expect(store.get(currentFilePathAtom)).toBe("");
    expect(getWorkspaceTabBufferPaths(store.get, "calendar-tab")).toEqual([]);
    expect(store.get(workspaceTabsByIdAtom)["calendar-tab"]).toBeDefined();
  });
});
