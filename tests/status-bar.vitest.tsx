import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, expect, it, vi } from "vitest";
import { StatusBar } from "../src/renderer/src/app/StatusBar";
import { activePaneIdAtom, workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { openWorkspaceItemsByKeyAtom } from "../src/renderer/src/store/workspaceResourceStore";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { focusModeRevealedEdgeAtom, toggleFocusModeAtom } from "../src/renderer/src/store/focusModeStore";
import { actionRunnerRequestAtom } from "../src/renderer/src/store/actionRunnerStore";
import { shortcutHelpOpenAtom } from "../src/renderer/src/store/appSessionStore";
import { appleRemindersSyncAtom, initialAppleRemindersSnapshot } from "../src/renderer/src/store/appleRemindersStore";
import { indexedNoteFileTypesAtom } from "../src/renderer/src/store/noteFileTypeStore";
import {
  createCalendarWorkspaceItem,
  createFileHistoryWorkspaceItem,
  createFileWorkspaceItem,
  createTaskBoardWorkspaceItem,
  type WorkspaceItem,
} from "../src/shared/workspace";
import type { GitFileStatusSnapshot } from "../src/shared/git";
const oldApi = window.api;
const oldConfig = window.config;
afterEach(() => {
  cleanup();
  window.api = oldApi;
  window.config = oldConfig;
});
function setup(snapshot: GitFileStatusSnapshot = { status: "not-repository", changes: [] }) {
  const unsubscribe = vi.fn();
  let changed = () => {};
  const getGitFileStatus = vi.fn().mockResolvedValue(snapshot);
  window.api = {
    ...oldApi,
    getGitFileStatus,
    onGitFileStatusChanged: (callback) => {
      changed = () => callback({ treeMayHaveChanged: false });
      return unsubscribe;
    },
  };
  window.config = { ...oldConfig, isMacOS: false };
  const store = createStore();
  const item = createFileWorkspaceItem({
    id: "note",
    path: "/notes/note.md",
    relativePath: "note.md",
    filename: "note",
    isDirectory: false,
    mimeType: "text/markdown",
  });
  const tab = createEditorTab("tab", item.key);
  store.set(workspacePanesAtom, [{ id: "pane", tabs: [tab.id], activeTabId: tab.id, size: 1 }]);
  store.set(workspaceTabsByIdAtom, { [tab.id]: tab });
  store.set(openWorkspaceItemsByKeyAtom, { [item.key]: item });
  store.set(fileBuffersByPathAtom, { "/notes/note.md": { editorText: "Hello world", savedText: "Hello world" } });
  const view = render(
    <Provider store={store}>
      <StatusBar />
    </Provider>,
  );
  return { ...view, store, item, unsubscribe, changed: () => changed(), getGitFileStatus };
}

const configureReminders = (store: ReturnType<typeof createStore>) => {
  window.config = { ...window.config, isMacOS: true };
  store.set(appleRemindersSyncAtom, {
    ...initialAppleRemindersSnapshot(),
    loaded: true,
    enabled: true,
    lastSyncedAt: 1,
  });
};
const activateItem = (store: ReturnType<typeof createStore>, item: WorkspaceItem) => {
  const tab = createEditorTab("tab", item.key);
  store.set(workspaceTabsByIdAtom, { [tab.id]: tab });
  store.set(openWorkspaceItemsByKeyAtom, { [item.key]: item });
};
it("shows live note counts, save state, and functional shortcut hints", async () => {
  const { store } = setup();
  expect(screen.getByText("2 words")).toBeTruthy();
  expect(screen.getByText("11 characters")).toBeTruthy();
  expect(screen.getByText("Saved")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Commands/ }));
  expect(store.get(actionRunnerRequestAtom)).toEqual({ view: "commands" });
  fireEvent.click(screen.getByRole("button", { name: /Shortcuts/ }));
  expect(store.get(shortcutHelpOpenAtom)).toBe(true);
  act(() =>
    store.set(fileBuffersByPathAtom, {
      "/notes/note.md": { editorText: "Hello lovely world", savedText: "Hello world" },
    }),
  );
  expect(screen.getByText("Unsaved")).toBeTruthy();
  await waitFor(() => expect(screen.getByText("3 words")).toBeTruthy());
  act(() => store.set(fileSaveStatesByPathAtom, { "/notes/note.md": { phase: "error", message: "Disk full" } }));
  expect(screen.getByText("Save failed").title).toBe("Disk full");
});
it("updates Git through status events and cleans up its subscription", async () => {
  const view = setup({ status: "ready", branch: "main", changes: [], repositoryScope: "workspace" });
  await screen.findByText("Clean");
  expect(screen.queryByText("main")).toBeNull();
  expect(screen.getByText("Clean")).toBeTruthy();
  view.getGitFileStatus.mockResolvedValue({ status: "not-repository", changes: [] });
  act(() => view.changed());
  await waitFor(() => expect(screen.queryByText("Clean")).toBeNull());
  view.unmount();
  expect(view.unsubscribe).toHaveBeenCalledOnce();
});

it("exposes exit and conflict review only in the revealed bottom overlay", () => {
  const { store, container } = setup();
  act(() => {
    store.set(activePaneIdAtom, "pane");
    store.set(toggleFocusModeAtom);
  });
  expect(screen.queryByRole("button", { name: "Exit focus mode" })).toBeNull();
  expect(container.querySelector(".app-status-bar")!.hasAttribute("inert")).toBe(true);
  act(() => store.set(focusModeRevealedEdgeAtom, "bottom"));
  expect(screen.getByRole("button", { name: "Exit focus mode" }).closest("footer")).toBeTruthy();
  act(() =>
    store.set(fileSaveStatesByPathAtom, { "/notes/note.md": { phase: "conflict", message: "Changed externally" } }),
  );
  expect(screen.getByRole("button", { name: "Changed on disk" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Exit focus mode" }));
  expect(screen.queryByRole("button", { name: "Exit focus mode" })).toBeNull();
  expect(container.querySelector(".app-status-bar")!.hasAttribute("inert")).toBe(false);
});

it("shows configured Reminders on Task Board and hides it in unrelated views, including errors", () => {
  const { store, item } = setup();
  act(() => {
    configureReminders(store);
    store.set(appleRemindersSyncAtom, (sync) => ({ ...sync, error: "Reminders need reconnection." }));
  });
  expect(screen.queryByRole("button", { name: /Open Reminders settings/ })).toBeNull();
  act(() => activateItem(store, createTaskBoardWorkspaceItem()));
  expect(screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" })).toBeTruthy();
  const pdf = createFileWorkspaceItem({
    id: "pdf",
    path: "/notes/paper.pdf",
    relativePath: "paper.pdf",
    filename: "paper.pdf",
    isDirectory: false,
    mimeType: "application/pdf",
  });
  for (const other of [item, createCalendarWorkspaceItem(), createFileHistoryWorkspaceItem(item.file), pdf]) {
    act(() => activateItem(store, other));
    expect(screen.queryByRole("button", { name: /Open Reminders settings/ })).toBeNull();
  }
  act(() => store.set(workspacePanesAtom, []));
  expect(screen.queryByRole("button", { name: /Open Reminders settings/ })).toBeNull();
});

it("follows split-pane focus and recognizes an indexed task before its editor buffer loads", () => {
  const { store, item } = setup();
  const task = createFileWorkspaceItem({ ...item.file, path: "/notes/task.md", relativePath: "task.md" });
  const noteTab = createEditorTab("note-tab", item.key);
  const taskTab = createEditorTab("task-tab", task.key);
  act(() => {
    configureReminders(store);
    store.set(fileBuffersByPathAtom, {});
    store.set(indexedNoteFileTypesAtom, { [task.file.path]: "task" });
    store.set(openWorkspaceItemsByKeyAtom, { [item.key]: item, [task.key]: task });
    store.set(workspaceTabsByIdAtom, { [noteTab.id]: noteTab, [taskTab.id]: taskTab });
    store.set(workspacePanesAtom, [
      { id: "note-pane", tabs: [noteTab.id], activeTabId: noteTab.id, size: 0.5 },
      { id: "task-pane", tabs: [taskTab.id], activeTabId: taskTab.id, size: 0.5 },
    ]);
    store.set(activePaneIdAtom, "note-pane");
  });
  expect(screen.queryByRole("button", { name: /Open Reminders settings/ })).toBeNull();
  act(() => store.set(activePaneIdAtom, "task-pane"));
  expect(screen.getByRole("button", { name: "Reminders synced Open Reminders settings" })).toBeTruthy();
  act(() => store.set(activePaneIdAtom, "note-pane"));
  expect(screen.queryByRole("button", { name: /Open Reminders settings/ })).toBeNull();
});

it("updates task context when the focused note type changes in the editor", () => {
  const { store, item } = setup();
  const taskText = "---\ntype: task\n---\nTask body";
  act(() => {
    configureReminders(store);
    store.set(indexedNoteFileTypesAtom, { [item.file.path]: "task" });
    store.set(fileBuffersByPathAtom, { [item.file.path]: { editorText: taskText, savedText: taskText } });
  });
  expect(screen.getByRole("button", { name: /Open Reminders settings/ })).toBeTruthy();
  act(() =>
    store.set(fileBuffersByPathAtom, {
      [item.file.path]: { editorText: "---\ntype: note\n---\nOrdinary note", savedText: taskText },
    }),
  );
  expect(screen.queryByRole("button", { name: /Open Reminders settings/ })).toBeNull();
  act(() => store.set(fileBuffersByPathAtom, { [item.file.path]: { editorText: taskText, savedText: taskText } }));
  expect(screen.getByRole("button", { name: /Open Reminders settings/ })).toBeTruthy();
});
