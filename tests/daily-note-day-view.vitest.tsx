import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FileItem } from "../src/shared/file-item";
import { createDailyNoteDayWorkspaceItem, createFileWorkspaceItem } from "../src/shared/workspace";
import { workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { currentFileAtom, openWorkspaceItemsByKeyAtom } from "../src/renderer/src/store/workspaceResourceStore";

const open = vi.hoisted(() => ({
  dailyNote:
    vi.fn<ReturnType<typeof import("../src/renderer/src/features/daily-notes/useDailyNoteOpen").useDailyNoteOpen>>(),
}));
vi.mock("../src/renderer/src/features/daily-notes/useDailyNoteOpen", () => ({
  useDailyNoteOpen: () => open.dailyNote,
}));
import { DailyNoteDayView } from "../src/renderer/src/features/daily-notes/DailyNoteDayView";

const item = createDailyNoteDayWorkspaceItem("Journal/2026-10-23.md")!;
const date = new Date(2026, 9, 23, 12);
const options = { paneId: "pane-1", targetTabId: "day-tab", openInNewTab: false, createIfMissing: false };
const note: FileItem = {
  id: "day-note",
  path: "/notes/Journal/2026-10-23.md",
  relativePath: "Journal/2026-10-23.md",
  filename: "2026-10-23.md",
  isDirectory: false,
  mimeType: "text/markdown",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 22, 10));
  open.dailyNote.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => {
  const store = createStore();
  store.set(openWorkspaceItemsByKeyAtom, { [item.key]: item });
  store.set(workspacePanesAtom, [{ id: "pane-1", tabs: ["day-tab"], activeTabId: "day-tab", size: 1 }]);
  store.set(workspaceTabsByIdAtom, { "day-tab": createEditorTab("day-tab", item.key) });
  const view = render(
    <Provider store={store}>
      <DailyNoteDayView item={item} paneId="pane-1" tabId="day-tab" />
    </Provider>,
  );
  return { ...view, store };
};

describe("empty daily-note day view", () => {
  it("shows the selected date and Create action without opening a file or allocating an editable buffer", () => {
    const { store } = setup();
    expect(screen.getByRole("heading", { name: "Friday, October 23, 2026" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create daily note" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Day navigation" })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(store.get(fileBuffersByPathAtom)).toEqual({});
    expect(store.get(currentFileAtom)).toBeNull();
    expect(open.dailyNote).not.toHaveBeenCalled();
  });

  it("moves previous, next, and Today in the current tab without requesting creation", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    await waitFor(() =>
      expect(open.dailyNote).toHaveBeenNthCalledWith(1, new Date(2026, 9, 22, 12), "Journal", options),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Next day" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Next day" }));
    await waitFor(() =>
      expect(open.dailyNote).toHaveBeenNthCalledWith(2, new Date(2026, 9, 24, 12), "Journal", options),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Today" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await waitFor(() =>
      expect(open.dailyNote).toHaveBeenNthCalledWith(3, new Date(2026, 9, 22, 10), "Journal", options),
    );
  });

  it("creates only after clicking Create and coalesces repeated requests while it is pending", async () => {
    let finish!: (opened: boolean) => void;
    open.dailyNote.mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    setup();
    const create = screen.getByRole("button", { name: "Create daily note" });
    fireEvent.click(create);
    fireEvent.click(create);
    expect(open.dailyNote).toHaveBeenCalledTimes(1);
    expect(open.dailyNote).toHaveBeenCalledWith(date, "Journal", {
      ...options,
      createIfMissing: true,
      skipHistoryPush: true,
    });
    expect(screen.getByRole("button", { name: "Creating daily note…" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Next day" }).hasAttribute("disabled")).toBe(true);
    await act(async () => finish(true));
    expect(screen.getByRole("button", { name: "Create daily note" }).hasAttribute("disabled")).toBe(false);
  });

  it("keeps an unsuccessful creation retryable and reports its failure", async () => {
    open.dailyNote.mockResolvedValueOnce(false);
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Create daily note" }));
    expect((await screen.findByRole("alert")).textContent).toContain("could not be created");
    expect(screen.getByRole("heading", { name: "Friday, October 23, 2026" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create daily note" }));
    await waitFor(() => expect(open.dailyNote).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("opens a corresponding file discovered later without creating it or repeatedly reopening it", async () => {
    const { store } = setup();
    act(() => store.set(fileTreeAtom, [{ ...note, path: "/notes/Elsewhere.md", relativePath: "Elsewhere.md" }]));
    expect(open.dailyNote).not.toHaveBeenCalled();
    act(() => store.set(fileTreeAtom, [note]));
    await waitFor(() =>
      expect(open.dailyNote).toHaveBeenCalledWith(date, "Journal", { ...options, skipHistoryPush: true }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    act(() => store.set(fileTreeAtom, [{ ...note }]));
    expect(open.dailyNote).toHaveBeenCalledTimes(1);
  });

  it("opens retained file metadata before the explorer reload reaches the new note", async () => {
    const { store } = setup();
    const file = createFileWorkspaceItem(note);
    act(() => store.set(openWorkspaceItemsByKeyAtom, { [item.key]: item, [file.key]: file }));
    await waitFor(() =>
      expect(open.dailyNote).toHaveBeenCalledWith(date, "Journal", { ...options, skipHistoryPush: true }),
    );
    expect(store.get(fileTreeAtom)).toEqual([]);
    expect(open.dailyNote).toHaveBeenCalledTimes(1);
  });
});
