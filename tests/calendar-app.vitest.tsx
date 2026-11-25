import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider, useAtomValue } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { APP_CONFIG_CHANGED_EVENT } from "../src/renderer/src/config";
import type { FileItem } from "../src/shared/file-item";
import { createCalendarWorkspaceItem, isCalendarWorkspaceItem } from "../src/shared/workspace";
import { calendarSelectedDateAtom } from "../src/renderer/src/store/calendarStore";
import { activePaneIdAtom, workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { fileLoadStatesByPathAtom } from "../src/renderer/src/store/fileLoadStore";
import { currentFilePathAtom, openWorkspaceItemsByKeyAtom } from "../src/renderer/src/store/workspaceResourceStore";

const fileActions = vi.hoisted(() => ({
  createMarkdownFile:
    vi.fn<
      ReturnType<typeof import("../src/renderer/src/features/files/fileActions").useFileCreate>["createMarkdownFile"]
    >(),
  open: vi.fn(),
  remove: vi.fn(),
}));
const io = vi.hoisted(() => ({
  readTextFile: vi.fn<typeof import("../src/renderer/src/features/files/workspaceFileService").readTextFile>(),
  saveDirtyFileBuffers:
    vi.fn<typeof import("../src/renderer/src/features/files/dirtyFileBuffers").saveDirtyFileBuffers>(),
}));
vi.mock("../src/renderer/src/features/files/fileActions", () => ({
  useFileCreate: () => ({ createMarkdownFile: fileActions.createMarkdownFile }),
  useFileOpen: () => ({ open: fileActions.open }),
  useFileRemove: () => ({ remove: fileActions.remove }),
}));
vi.mock("../src/renderer/src/features/files/workspaceFileService", () => ({ readTextFile: io.readTextFile }));
vi.mock("../src/renderer/src/features/files/dirtyFileBuffers", () => ({
  saveDirtyFileBuffers: io.saveDirtyFileBuffers,
}));
vi.mock("../src/renderer/src/features/task-board/taskBoardWorkspace", () => ({
  useTaskBoardWorkspace: () => ({ discoveredTasks: [], error: null, isLoading: false }),
}));
vi.mock("../src/renderer/src/features/editor/editorLoader", () => ({
  LazyObimEditor: ({ filePath, paneId, tabId }: { filePath: string; paneId: string; tabId?: string }) => {
    const buffer = useAtomValue(fileBuffersByPathAtom)[filePath];
    return (
      <div data-testid="daily-editor" data-file-path={filePath} data-pane-id={paneId} data-tab-id={tabId}>
        {buffer?.editorText}
      </div>
    );
  },
}));

import { CalendarApp } from "../src/renderer/src/features/daily-notes/CalendarApp";

const date = new Date(2026, 9, 22);
const version = { id: "disk-version", mtimeMs: 100, sizeBytes: 20 };
const fileForDay = (day: number): FileItem => ({
  id: `daily-${day}`,
  filename: `2026-10-${day}.md`,
  relativePath: `Journal/2026-10-${day}.md`,
  path: `/notes/Journal/2026-10-${day}.md`,
  isDirectory: false,
  mimeType: "text/markdown",
  sizeBytes: 20,
});
const note = fileForDay(22);
const nextNote = fileForDay(23);
const calendar = createCalendarWorkspaceItem();

beforeEach(() => {
  vi.stubGlobal("config", {
    getMainDirectoryPathSync: () => "/notes",
    getConfigValue: vi.fn(async () => "Journal"),
  });
  fileActions.createMarkdownFile.mockReset().mockResolvedValue(null);
  fileActions.open.mockReset().mockResolvedValue(true);
  fileActions.remove.mockReset().mockResolvedValue(true);
  io.readTextFile.mockReset().mockResolvedValue({ success: true, content: "Saved daily note", version });
  io.saveDirtyFileBuffers.mockReset().mockResolvedValue({ success: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderCalendar(files: FileItem[] = [note], store = createStore()) {
  const tab = createEditorTab("calendar-tab", calendar.key);
  store.set(fileTreeAtom, files);
  store.set(openWorkspaceItemsByKeyAtom, { [calendar.key]: calendar });
  store.set(workspaceTabsByIdAtom, { [tab.id]: tab });
  store.set(workspacePanesAtom, [{ id: "calendar-pane", tabs: [tab.id], activeTabId: tab.id, size: 1 }]);
  store.set(activePaneIdAtom, "calendar-pane");
  const result = render(
    <Provider store={store}>
      <CalendarApp paneId="calendar-pane" tabId={tab.id} openLinkedFile={vi.fn()} initialDate={date} />
    </Provider>,
  );
  return { ...result, store, tab };
}

const displayedFile = (store: ReturnType<typeof createStore>) => {
  const item = store.get(openWorkspaceItemsByKeyAtom)[calendar.key];
  return isCalendarWorkspaceItem(item) ? item.file : undefined;
};

describe("Calendar app daily-note lifecycle", () => {
  it("waits for an existing note to hydrate before showing an editable buffer", async () => {
    let finishRead!: (result: Awaited<ReturnType<typeof io.readTextFile>>) => void;
    io.readTextFile.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    const { store } = renderCalendar();
    await waitFor(() => expect(io.readTextFile).toHaveBeenCalledWith(note.path));
    expect(screen.queryByTestId("daily-editor")).toBeNull();
    expect(await screen.findByText("Opening daily note…")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Thursday, October 22, 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous day" })).toBeTruthy();
    await act(async () => finishRead({ success: true, content: "Loaded from disk", version }));
    expect((await screen.findByTestId("daily-editor")).textContent).toBe("Loaded from disk");
    expect(store.get(fileBuffersByPathAtom)[note.path]).toEqual({
      savedText: "Loaded from disk",
      editorText: "Loaded from disk",
      version,
    });
    expect(displayedFile(store)?.path).toBe(note.path);
    expect(store.get(currentFilePathAtom)).toBe(note.path);
  });

  it("reuses an already open dirty daily-note buffer without reading over it", async () => {
    const store = createStore();
    store.set(fileBuffersByPathAtom, { [note.path]: { savedText: "Saved", editorText: "Unsaved draft", version } });
    renderCalendar([note], store);
    expect((await screen.findByTestId("daily-editor")).textContent).toBe("Unsaved draft");
    expect(io.readTextFile).not.toHaveBeenCalled();
    expect(store.get(fileBuffersByPathAtom)[note.path]?.editorText).toBe("Unsaved draft");
  });

  it("browses days without creating files or opening extra tabs", async () => {
    const { store, tab } = renderCalendar([]);
    await screen.findByRole("button", { name: "Create daily note" });
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => expect(store.get(calendarSelectedDateAtom)).toEqual(new Date(2026, 9, 23)));
    expect(screen.getByRole("heading", { name: "Friday, October 23, 2026" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Saturday, October 24/u }));
    await waitFor(() => expect(store.get(calendarSelectedDateAtom)).toEqual(new Date(2026, 9, 24)));
    expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
    expect(fileActions.open).not.toHaveBeenCalled();
    expect(store.get(workspaceTabsByIdAtom)).toEqual({ [tab.id]: tab });
  });

  it("keeps the current day and draft when saving fails during navigation", async () => {
    const store = createStore();
    store.set(fileBuffersByPathAtom, { [note.path]: { savedText: "Saved", editorText: "Unsaved draft", version } });
    io.saveDirtyFileBuffers.mockResolvedValueOnce({ success: false, error: "Disk full" });
    renderCalendar([note], store);
    await screen.findByTestId("daily-editor");
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be saved");
    expect(store.get(calendarSelectedDateAtom)).toEqual(date);
    expect(displayedFile(store)?.path).toBe(note.path);
    expect(store.get(fileBuffersByPathAtom)[note.path]?.editorText).toBe("Unsaved draft");
    const matches = io.saveDirtyFileBuffers.mock.lastCall?.[1];
    expect(matches?.(note.path)).toBe(true);
    expect(matches?.("/notes/other.md")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() => expect(store.get(calendarSelectedDateAtom)).toEqual(new Date(2026, 9, 23)));
  });

  it("creates only on request and edits the new note inside the same Calendar tab", async () => {
    fileActions.createMarkdownFile.mockResolvedValueOnce(note);
    const { store, tab } = renderCalendar([]);
    fireEvent.click(await screen.findByRole("button", { name: "Create daily note" }));
    expect((await screen.findByTestId("daily-editor")).getAttribute("data-tab-id")).toBe(tab.id);
    expect(fileActions.createMarkdownFile).toHaveBeenCalledWith(
      "/notes/Journal",
      "2026-10-22.md",
      expect.any(String),
      false,
    );
    expect(fileActions.createMarkdownFile).toHaveBeenCalledTimes(1);
    expect(fileActions.open).not.toHaveBeenCalled();
    expect(displayedFile(store)?.path).toBe(note.path);
    expect(store.get(workspaceTabsByIdAtom)).toEqual({ [tab.id]: tab });
  });

  it("preserves the selected note while a second split loads its daily-note directory", async () => {
    const { store, tab } = renderCalendar();
    await screen.findByTestId("daily-editor");
    expect(displayedFile(store)?.path).toBe(note.path);
    let finishDirectory!: (value: string) => void;
    const pendingDirectory = new Promise<string>((resolve) => {
      finishDirectory = resolve;
    });
    vi.mocked(window.config.getConfigValue).mockReturnValue(pendingDirectory);
    const secondTab = createEditorTab("second-calendar-tab", calendar.key);
    act(() => {
      store.set(workspaceTabsByIdAtom, { [tab.id]: tab, [secondTab.id]: secondTab });
      store.set(workspacePanesAtom, [
        { id: "calendar-pane", tabs: [tab.id], activeTabId: tab.id, size: 1 },
        { id: "second-calendar-pane", tabs: [secondTab.id], activeTabId: secondTab.id, size: 1 },
      ]);
    });
    render(
      <Provider store={store}>
        <CalendarApp paneId="second-calendar-pane" tabId={secondTab.id} openLinkedFile={vi.fn()} initialDate={date} />
      </Provider>,
    );
    expect(screen.queryByText("Opening calendar…")).toBeNull();
    expect(screen.getAllByTestId("daily-editor")).toHaveLength(2);
    expect(displayedFile(store)?.path).toBe(note.path);
    expect(store.get(currentFilePathAtom)).toBe(note.path);
    await act(async () => finishDirectory("Journal"));
    await waitFor(() => expect(screen.getAllByTestId("daily-editor")).toHaveLength(2));
    expect(displayedFile(store)?.path).toBe(note.path);
    expect(io.readTextFile).toHaveBeenCalledTimes(1);
  });

  it("keeps split views on the same note when changed-directory reads resolve at different times", async () => {
    const movedNote = {
      ...note,
      id: "new-journal-note",
      path: "/notes/NewJournal/2026-10-22.md",
      relativePath: "NewJournal/2026-10-22.md",
    };
    const { store, tab } = renderCalendar([note, movedNote]);
    await screen.findByTestId("daily-editor");
    const secondTab = createEditorTab("second-calendar-tab", calendar.key);
    act(() => {
      store.set(workspaceTabsByIdAtom, { [tab.id]: tab, [secondTab.id]: secondTab });
      store.set(workspacePanesAtom, [
        { id: "calendar-pane", tabs: [tab.id], activeTabId: tab.id, size: 1 },
        { id: "second-calendar-pane", tabs: [secondTab.id], activeTabId: secondTab.id, size: 1 },
      ]);
    });
    render(
      <Provider store={store}>
        <CalendarApp paneId="second-calendar-pane" tabId={secondTab.id} openLinkedFile={vi.fn()} initialDate={date} />
      </Provider>,
    );
    await waitFor(() => expect(screen.getAllByTestId("daily-editor")).toHaveLength(2));
    // Let both views finish their initial directory lookup before changing the setting.
    await act(async () => {
      await Promise.resolve();
    });
    let finishFirstDirectory!: (value: string) => void;
    let finishSecondDirectory!: (value: string) => void;
    const firstDirectory = new Promise<string>((resolve) => {
      finishFirstDirectory = resolve;
    });
    const secondDirectory = new Promise<string>((resolve) => {
      finishSecondDirectory = resolve;
    });
    vi.mocked(window.config.getConfigValue)
      .mockReset()
      .mockReturnValueOnce(firstDirectory)
      .mockReturnValueOnce(secondDirectory)
      .mockResolvedValue("NewJournal");
    act(() =>
      window.dispatchEvent(
        new CustomEvent(APP_CONFIG_CHANGED_EVENT, {
          detail: { key: "dailyNoteCreationDirectory", value: "NewJournal" },
        }),
      ),
    );
    expect(displayedFile(store)?.path).toBe(note.path);
    await act(async () => finishFirstDirectory("NewJournal"));
    await waitFor(() =>
      expect(screen.getAllByTestId("daily-editor").map((editor) => editor.getAttribute("data-file-path"))).toEqual([
        movedNote.path,
        movedNote.path,
      ]),
    );
    expect(displayedFile(store)?.path).toBe(movedNote.path);
    await act(async () => finishSecondDirectory("NewJournal"));
    expect(screen.getAllByTestId("daily-editor").map((editor) => editor.getAttribute("data-file-path"))).toEqual([
      movedNote.path,
      movedNote.path,
    ]);
    expect(store.get(currentFilePathAtom)).toBe(movedNote.path);
    expect(displayedFile(store)?.path).toBe(movedNote.path);
    expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
  });

  it("shares a newly created note across split Calendar views before the explorer reload", async () => {
    fileActions.createMarkdownFile.mockResolvedValueOnce(note);
    const { store, tab, rerender } = renderCalendar([]);
    const secondTab = createEditorTab("second-calendar-tab", calendar.key);
    act(() => {
      store.set(workspaceTabsByIdAtom, { [tab.id]: tab, [secondTab.id]: secondTab });
      store.set(workspacePanesAtom, [
        { id: "calendar-pane", tabs: [tab.id], activeTabId: tab.id, size: 1 },
        { id: "second-calendar-pane", tabs: [secondTab.id], activeTabId: secondTab.id, size: 1 },
      ]);
    });
    rerender(
      <Provider store={store}>
        <CalendarApp paneId="calendar-pane" tabId={tab.id} openLinkedFile={vi.fn()} initialDate={date} />
        <CalendarApp paneId="second-calendar-pane" tabId={secondTab.id} openLinkedFile={vi.fn()} initialDate={date} />
      </Provider>,
    );
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Create daily note" })).toHaveLength(2));
    fireEvent.click(screen.getAllByRole("button", { name: "Create daily note" })[0]);
    await waitFor(() => expect(screen.getAllByTestId("daily-editor")).toHaveLength(2));
    expect(screen.getAllByTestId("daily-editor").map((editor) => editor.getAttribute("data-file-path"))).toEqual([
      note.path,
      note.path,
    ]);
    expect(screen.getAllByTestId("daily-editor").map((editor) => editor.getAttribute("data-pane-id"))).toEqual([
      "calendar-pane",
      "second-calendar-pane",
    ]);
    expect(store.get(fileTreeAtom)).toEqual([]);
    expect(displayedFile(store)?.path).toBe(note.path);
    expect(store.get(currentFilePathAtom)).toBe(note.path);
    expect(fileActions.createMarkdownFile).toHaveBeenCalledTimes(1);
    expect(store.get(workspaceTabsByIdAtom)).toEqual({ [tab.id]: tab, [secondTab.id]: secondTab });
  });

  it("shows a read failure without an empty editor, then retries the same note", async () => {
    io.readTextFile.mockResolvedValueOnce({ success: false, error: "Permission denied" });
    const { store } = renderCalendar();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Permission denied"));
    expect(screen.queryByTestId("daily-editor")).toBeNull();
    expect(store.get(fileBuffersByPathAtom)[note.path]).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Retry opening note" }));
    expect((await screen.findByTestId("daily-editor")).textContent).toBe("Saved daily note");
    expect(io.readTextFile).toHaveBeenNthCalledWith(2, note.path);
    expect(displayedFile(store)?.path).toBe(note.path);
  });

  it("discards a stale read after switching to another date", async () => {
    let finishOldRead!: (result: Awaited<ReturnType<typeof io.readTextFile>>) => void;
    io.readTextFile.mockReturnValueOnce(
      new Promise((resolve) => {
        finishOldRead = resolve;
      }),
    );
    const { store } = renderCalendar([note, nextNote]);
    await waitFor(() => expect(io.readTextFile).toHaveBeenCalledWith(note.path));
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    const editor = await screen.findByTestId("daily-editor");
    expect(editor.getAttribute("data-file-path")).toBe(nextNote.path);
    await act(async () => finishOldRead({ success: true, content: "Stale prior day", version }));
    expect(store.get(fileBuffersByPathAtom)[note.path]).toBeUndefined();
    expect(store.get(fileBuffersByPathAtom)[nextNote.path]?.editorText).toBe("Saved daily note");
    expect(displayedFile(store)?.path).toBe(nextNote.path);
    expect(store.get(fileLoadStatesByPathAtom)[nextNote.path]).toBeUndefined();
  });
});
