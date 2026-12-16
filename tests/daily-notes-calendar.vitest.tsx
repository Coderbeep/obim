import { DEFAULT_APPLE_CALENDAR_PREFERENCES as prefs } from "../src/shared/config";
import { appleCalendarPreferencesAtom } from "../src/renderer/src/store/calendarStore";
import { format } from "date-fns";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { FileItem } from "../src/shared/file-item";
import type { AppleCalendarEvent, AppleCalendarPermission } from "../src/shared/apple-calendar";
import { APP_CONFIG_CHANGED_EVENT } from "../src/renderer/src/config";
import { WidgetVisibilityProvider } from "../src/renderer/src/features/workspace/WidgetVisibility";
import { activePaneIdAtom, workspacePanesAtom } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "../src/renderer/src/store/editorTabStore";
import { notificationsAtom } from "../src/renderer/src/store/NotificationsStore";
import { inspectorCalendarViewAtom } from "../src/renderer/src/store/calendarStore";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { createDailyNoteDayWorkspaceItem, createFileWorkspaceItemKey } from "../src/shared/workspace";
import { calendarEventEditorAtom } from "../src/renderer/src/store/calendarEventEditorStore";

const workspace = vi.hoisted(() => ({
  discoveredTasks: [] as import("../src/renderer/src/features/task-board/taskBoardModel").TaskBoardTask[],
  error: null as string | null,
  isLoading: false,
}));

const calendar = vi.hoisted(() => ({
  status: "authorized" as AppleCalendarPermission | "loading" | "error",
  eventsByDate: new Map<string, AppleCalendarEvent[]>(),
  isRefreshing: false,
  error: null as string | null,
  connect: vi.fn(async () => undefined),
  refresh: vi.fn(async () => undefined),
  openSettings: vi.fn(async () => undefined),
  read: vi.fn(),
}));
vi.mock("../src/renderer/src/features/daily-notes/useAppleCalendarEvents", () => ({
  useAppleCalendarEvents: (options: unknown) => {
    calendar.read(options);
    return calendar;
  },
  publishAppleCalendarMutation: vi.fn(),
  clearAppleCalendarSnapshots: vi.fn(),
  subscribeAppleCalendarPermission: () => () => {},
}));
vi.mock("../src/renderer/src/features/task-board/taskBoardWorkspace", () => ({
  useTaskBoardWorkspace: () => workspace,
}));

const fileActions = vi.hoisted(() => ({
  createMarkdownFile: vi.fn(),
  open: vi.fn(),
  openWorkspaceItem: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("../src/renderer/src/features/files/useFileCreate", () => ({
  useFileCreate: () => ({ createMarkdownFile: fileActions.createMarkdownFile }),
}));
vi.mock("../src/renderer/src/features/files/useFileOpen", () => ({
  useFileOpen: () => ({ open: fileActions.open, openWorkspaceItem: fileActions.openWorkspaceItem }),
}));
vi.mock("../src/renderer/src/features/files/fileActions", () => ({
  useFileRemove: () => ({ remove: fileActions.remove }),
}));

const editor = vi.hoisted(() => ({
  openEvent: vi.fn(),
  recoverEvents: vi.fn(),
  newTask: vi.fn(),
  real: false,
  hasConflictingDraft: vi.fn(() => false),
  canDeleteEvent: vi.fn(() => true),
  requestDeleteEvent: vi.fn(),
}));
vi.mock("../src/renderer/src/features/daily-notes/CalendarEventEditor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/renderer/src/features/daily-notes/CalendarEventEditor")>();
  return {
    ...actual,
    useCalendarEventEditor: () => {
      const original = actual.useCalendarEventEditor();
      return editor.real ? original : editor;
    },
  };
});
vi.mock("../src/renderer/src/features/daily-notes/CalendarTaskActions", () => ({
  useCalendarTaskActions: () => ({ newTask: editor.newTask }),
  CalendarTaskRow: ({
    task,
  }: {
    task: import("../src/renderer/src/features/task-board/taskBoardModel").TaskBoardTask;
  }) => (
    <li>
      <button onClick={() => fileActions.open(task, { focusEditor: true, openInNewTab: true })}>{task.title}</button>
    </li>
  ),
}));

import { DailyNotesCalendar } from "../src/renderer/src/features/daily-notes/DailyNotesCalendar";
import { ContextMenuHost } from "../src/renderer/src/features/context-menu/ContextMenuHost";
import { CalendarEventEditorHost } from "../src/renderer/src/features/daily-notes/CalendarEventEditor";

const dailyNote: FileItem = {
  id: "daily-2026-09-16",
  filename: "2026-09-16",
  relativePath: "Journal/2026-09-16.md",
  path: "/notes/Journal/2026-09-16.md",
  isDirectory: false,
  mimeType: "text/markdown",
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  editor.real = false;
  workspace.discoveredTasks = [];
  workspace.error = null;
  workspace.isLoading = false;
  calendar.status = "authorized";
  calendar.eventsByDate = new Map();
  calendar.isRefreshing = false;
  calendar.error = null;
  fileActions.createMarkdownFile.mockResolvedValue(null);
  fileActions.open.mockResolvedValue(true);
  fileActions.openWorkspaceItem.mockResolvedValue(true);
  fileActions.remove.mockResolvedValue(true);
  window.config = {
    getMainDirectoryPathSync: () => "/notes",
    getConfigValue: vi.fn(async (key: string) => {
      if (key === "dailyNoteCreationDirectory") return "Journal";
      if (key === "appleCalendarEnabled") return true;
      if (key === "appleCalendarPreferences") return undefined;
      throw new Error(`Missing config value: ${key}`);
    }),
  } as unknown as Window["config"];
});

const eventForDay = (overrides: Partial<AppleCalendarEvent> = {}): AppleCalendarEvent => ({
  id: "meeting-1",
  title: "Planning meeting",
  calendarId: "work-calendar",
  calendarName: "Work",
  color: "#3171b2",
  start: new Date(2026, 8, 16, 10).toISOString(),
  end: new Date(2026, 8, 16, 11).toISOString(),
  allDay: false,
  readOnly: false,
  location: "Office",
  ...overrides,
});

function renderInspector(selectedDate?: Date) {
  const store = createStore();
  store.set(fileTreeAtom, [dailyNote]);
  return {
    store,
    ...render(
      <Provider store={store}>
        <DailyNotesCalendar initialMonth={new Date(2026, 8, 2)} selectedDate={selectedDate} />
      </Provider>,
    ),
  };
}

it("selects and focuses inspector days without opening notes, then opens once on the full double-click sequence", async () => {
  calendar.eventsByDate.set("2026-09-16", [eventForDay()]);
  renderInspector();
  const day = screen.getByRole("button", { name: /Wednesday, September 16/u });
  await waitFor(() => expect(day.closest(".rdp-day")?.classList.contains("daily-note-exists")).toBe(true));
  fireEvent.click(day, { detail: 1 });
  expect(document.activeElement).toBe(day);
  expect(
    within(screen.getByRole("region", { name: "Events on selected day" })).getByText("Planning meeting"),
  ).toBeTruthy();
  expect(fileActions.open).not.toHaveBeenCalled();
  expect(fileActions.openWorkspaceItem).not.toHaveBeenCalled();
  fireEvent.click(day, { detail: 2 });
  fireEvent.doubleClick(day, { detail: 2 });
  await waitFor(() =>
    expect(fileActions.open).toHaveBeenCalledExactlyOnceWith(dailyNote, { focusEditor: true, openInNewTab: true }),
  );
  expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
});

it("shares the synchronous pending guard between double-click and keyboard note opening", async () => {
  let finishOpen!: (opened: boolean) => void;
  fileActions.open.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finishOpen = resolve;
      }),
  );
  renderInspector();
  const day = screen.getByRole("button", { name: /Wednesday, September 16/u });
  await waitFor(() => expect(day.closest(".rdp-day")?.classList.contains("daily-note-exists")).toBe(true));
  fireEvent.doubleClick(day);
  fireEvent.doubleClick(day);
  fireEvent.keyDown(day, { key: "Enter", altKey: true });
  expect(fileActions.open).toHaveBeenCalledOnce();
  await act(async () => finishOpen(true));
});

it("opens a missing inspector day with the keyboard without creating its note", async () => {
  renderInspector();
  const day = screen.getByRole("button", { name: /Thursday, September 17/u });
  await waitFor(() =>
    expect(
      screen
        .getByRole("button", { name: /Wednesday, September 16/u })
        .closest(".rdp-day")
        ?.classList.contains("daily-note-exists"),
    ).toBe(true),
  );
  fireEvent.click(day);
  fireEvent.keyDown(day, { key: "Enter", altKey: true });
  await waitFor(() =>
    expect(fileActions.openWorkspaceItem).toHaveBeenCalledWith(
      createDailyNoteDayWorkspaceItem("Journal/2026-09-17.md"),
      { focusEditor: true, openInNewTab: true },
    ),
  );
  expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
});

it("uses the host date as an inspector anchor while allowing another day to be selected", async () => {
  const { store, rerender } = renderInspector(new Date(2026, 8, 16));
  fireEvent.click(screen.getByRole("button", { name: /Thursday, September 17/u }));
  expect(await screen.findByRole("heading", { name: "Thu 17 Sep" })).toBeTruthy();
  rerender(
    <Provider store={store}>
      <DailyNotesCalendar selectedDate={new Date(2026, 8, 18)} />
    </Provider>,
  );
  expect(screen.getByRole("heading", { name: "Thu 17 Sep" })).toBeTruthy();
  expect(fileActions.open).not.toHaveBeenCalled();
});

it("allows inspector date selection while the note directory is loading", async () => {
  let finishDirectory!: (directory: string) => void;
  const directory = new Promise<string>((resolve) => {
    finishDirectory = resolve;
  });
  window.config.getConfigValue = vi.fn((key: string) =>
    key === "appleCalendarEnabled" ? Promise.resolve(true) : directory,
  ) as typeof window.config.getConfigValue;
  renderInspector();
  const day = screen.getByRole("button", { name: /Thursday, September 17/u });
  expect(day.hasAttribute("disabled")).toBe(false);
  fireEvent.click(day);
  expect(await screen.findByRole("heading", { name: "Thu 17 Sep" })).toBeTruthy();
  expect(fileActions.openWorkspaceItem).not.toHaveBeenCalled();
  await act(async () => finishDirectory("Journal"));
  expect(screen.getByRole("heading", { name: "Thu 17 Sep" })).toBeTruthy();
});

it("opens or creates the selected note explicitly and uses the grid selection for the agenda, add menu and note after paging months", async () => {
  calendar.eventsByDate.set("2026-10-17", [
    eventForDay({
      title: "October meeting",
      start: new Date(2026, 9, 17, 10).toISOString(),
      end: new Date(2026, 9, 17, 11).toISOString(),
    }),
  ]);
  workspace.discoveredTasks = [
    { ...dailyNote, title: "October task", status: "open", dueDate: "2026-10-17", metadataIssues: [] },
  ];
  renderInspector(new Date(2026, 8, 16));
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Wed 16 Sep, day actions" }));
  await user.click(await screen.findByRole("menuitem", { name: "Open daily note" }));
  await waitFor(() =>
    expect(fileActions.open).toHaveBeenCalledWith(dailyNote, { focusEditor: true, openInNewTab: true }),
  );
  fireEvent.click(screen.getByRole("button", { name: /Thursday, September 17/u }));
  fireEvent.click(screen.getByRole("button", { name: /next month/iu }));
  expect(screen.getByText("October 2026")).toBeTruthy();
  expect(screen.getByRole("gridcell", { selected: true }).textContent).toContain("17");
  expect(screen.getByRole("heading", { name: "Sat 17 Oct" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Events on selected day" }).textContent).toContain("October meeting");
  expect(screen.getByRole("region", { name: "Tasks due on selected day" }).textContent).toContain("October task");
  const addEvent = screen.getByRole("button", { name: /Add event for Oct 17, 2026/u });
  await user.click(addEvent);
  expect(editor.openEvent).toHaveBeenCalledWith(new Date(2026, 9, 17), undefined, addEvent);
  expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Sat 17 Oct, day actions" }));
  await user.click(screen.getByRole("menuitem", { name: "Create daily note" }));
  await waitFor(() =>
    expect(fileActions.createMarkdownFile).toHaveBeenCalledWith(
      "/notes/Journal",
      "2026-10-17.md",
      expect.any(String),
      true,
      { openInNewTab: true },
    ),
  );
});

it.each([
  [2027, 28],
  [2028, 29],
])("clamps January 31 to the selected February day in %i", async (year, lastDay) => {
  renderInspector(new Date(year, 0, 31));
  fireEvent.click(screen.getByRole("button", { name: /next month/iu }));
  expect(await screen.findByRole("heading", { name: year === 2027 ? "Sun 28 Feb" : "Tue 29 Feb" })).toBeTruthy();
  expect(screen.getByRole("gridcell", { selected: true }).textContent).toBe(String(lastDay));
  expect(fileActions.open).not.toHaveBeenCalled();
  expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
});

it("moves the grid highlight with the agenda across New Year and back to Today", async () => {
  renderInspector(new Date(2026, 11, 31));
  fireEvent.click(screen.getByRole("button", { name: /Friday, January 1/u }));
  expect(await screen.findByRole("heading", { name: "Fri 1 Jan" })).toBeTruthy();
  expect(screen.getByText("January 2027")).toBeTruthy();
  expect(screen.getByRole("gridcell", { selected: true }).getAttribute("data-day")).toBe("2027-01-01");
  fireEvent.click(screen.getByRole("button", { name: /Thursday, December 31/u }));
  expect(screen.getByRole("gridcell", { selected: true }).getAttribute("data-day")).toBe("2026-12-31");
  fireEvent.click(screen.getByRole("button", { name: "Today" }));
  const today = new Date();
  expect(screen.getByRole("gridcell", { selected: true }).classList.contains("rdp-today")).toBe(true);
  expect(
    screen.getByRole("heading", {
      name: format(today, "EEE d MMM"),
    }),
  ).toBeTruthy();
});

it("retains one pending note-open gesture until the directory lookup finishes", async () => {
  let finishDirectory!: (directory: string) => void;
  const directory = new Promise<string>((resolve) => {
    finishDirectory = resolve;
  });
  window.config.getConfigValue = vi.fn((key: string) =>
    key === "appleCalendarEnabled" ? Promise.resolve(true) : directory,
  ) as typeof window.config.getConfigValue;
  renderInspector();
  const day = screen.getByRole("button", { name: /Wednesday, September 16/u });
  fireEvent.click(day, { detail: 1 });
  fireEvent.click(day, { detail: 2 });
  fireEvent.doubleClick(day, { detail: 2 });
  fireEvent.doubleClick(day);
  fireEvent.keyDown(day, { key: "Enter", altKey: true });
  expect(fileActions.open).not.toHaveBeenCalled();
  expect(fileActions.openWorkspaceItem).not.toHaveBeenCalled();
  await act(async () => finishDirectory("Journal"));
  await waitFor(() =>
    expect(fileActions.open).toHaveBeenCalledExactlyOnceWith(dailyNote, { focusEditor: true, openInNewTab: true }),
  );
  expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
});

it("adds bounded calendar dots, preserves note/task indicators and lists synced tasks only once", async () => {
  calendar.eventsByDate.set("2026-09-16", [
    eventForDay(),
    eventForDay({ id: "other", calendarId: "home", calendarName: "Home", color: "#af3029" }),
    eventForDay({ id: "third", calendarId: "shared", calendarName: "Shared", color: "#66800b" }),
  ]);
  workspace.discoveredTasks = [
    { ...dailyNote, title: "Synced reminder", status: "open", dueDate: "2026-09-16", metadataIssues: [] },
  ];
  renderInspector();
  const day = await screen.findByRole("button", { name: /Wednesday, September 16.*1 open task due.*3 events/u });
  await waitFor(() => expect(day.closest(".rdp-day")?.classList.contains("daily-note-exists")).toBe(true));
  expect(day.querySelectorAll(".daily-note-event-dot")).toHaveLength(2);
  expect(day.querySelector(".daily-note-event-dot")?.getAttribute("style")).toContain("rgb(49, 113, 178)");
  expect(day.querySelector(".daily-note-task-count")?.textContent).toBe("1");
  expect(day.querySelectorAll(".daily-note-dot:not(.daily-note-event-dot)")).toHaveLength(1);
  fireEvent.click(day);
  expect(screen.getByRole("heading", { name: "Tasks" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: /Tasks \/ reminders/u })).toBeNull();
  expect(screen.getAllByRole("button", { name: "Synced reminder" })).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Synced reminder" }));
  expect(fileActions.open).toHaveBeenCalledWith(workspace.discoveredTasks[0], {
    focusEditor: true,
    openInNewTab: true,
  });
});

it("applies calendar visibility to rows and dots and keeps local day actions available", async () => {
  const work = eventForDay();
  const home = eventForDay({ id: "other", title: "Lunch", calendarId: "home", calendarName: "Home" });
  calendar.eventsByDate.set("2026-09-16", [work, home]);
  const { store } = renderInspector(new Date(2026, 8, 16));
  await screen.findByText("Lunch");
  const day = screen.getByRole("button", { name: /Wednesday, September 16/u });
  const selected = { ...prefs, visibleCalendarIds: ["home"], allowEditing: false };
  act(() => store.set(appleCalendarPreferencesAtom, selected));
  expect(screen.queryByText("Planning meeting")).toBeNull();
  expect(day.querySelectorAll(".daily-note-event-dot")).toHaveLength(1);
  expect(day.getAttribute("aria-label")).toContain("1 event, Home");
  expect(screen.getByRole("button", { name: /Lunch.*read-only/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Add task for/ })).toBeTruthy();
  act(() => store.set(appleCalendarPreferencesAtom, { ...selected, showMonthDots: false }));
  expect(day.querySelector(".daily-note-event-dot")).toBeNull();
  expect(screen.getByText("Lunch")).toBeTruthy();
  act(() => store.set(appleCalendarPreferencesAtom, { ...selected, visibleCalendarIds: [] }));
  expect(screen.getByText("No calendars selected.")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Wed 16 Sep" })).toBeTruthy();
  expect(calendar.read.mock.lastCall?.[0]).toMatchObject({ enabled: false });
});

it("toggles Apple events and their actions without remounting the calendar or changing the task date", async () => {
  const user = userEvent.setup();
  const selectedDate = new Date(2026, 8, 16);
  calendar.eventsByDate.set("2026-09-16", [eventForDay()]);
  workspace.discoveredTasks = [
    { ...dailyNote, title: "Due task", status: "open", dueDate: "2026-09-16", metadataIssues: [] },
  ];
  renderInspector(selectedDate);
  await screen.findByRole("button", { name: /Planning meeting.*Work/u });
  const day = screen.getByRole("button", { name: /Wednesday, September 16/u });
  const task = screen.getByRole("button", { name: "Due task" });
  expect(day.querySelector(".daily-note-event-dot")).toBeTruthy();

  const changeSetting = (value: boolean) => {
    act(() => {
      window.dispatchEvent(
        new CustomEvent(APP_CONFIG_CHANGED_EVENT, { detail: { key: "appleCalendarEnabled", value } }),
      );
    });
  };
  changeSetting(false);
  expect(screen.queryByRole("region", { name: "Events on selected day" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Wed 16 Sep" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Wednesday, September 16/u })).toBe(day);
  expect(screen.getByRole("button", { name: "Due task" })).toBe(task);
  expect(day.querySelector(".daily-note-event-dot")).toBeNull();
  expect(calendar.read.mock.lastCall?.[0]).toMatchObject({ enabled: false, integrationEnabled: false, selectedDate });
  await user.click(screen.getByRole("button", { name: /day actions/u }));
  expect(screen.queryByRole("menuitem", { name: "New event" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Review unfinished event saves…" })).toBeNull();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: /^Add task for /u }));
  expect(editor.newTask).toHaveBeenCalledWith(selectedDate);
  editor.newTask.mockClear();

  changeSetting(true);
  expect(screen.getByRole("heading", { name: "Wed 16 Sep" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Planning meeting.*Work/u })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /day actions/u }));
  await user.click(screen.getByRole("menuitem", { name: "New task" }));
  expect(editor.newTask).toHaveBeenCalledWith(selectedDate);
  expect(day.querySelector(".daily-note-event-dot")).toBeTruthy();
  expect(calendar.read.mock.lastCall?.[0]).toMatchObject({ enabled: true, integrationEnabled: true, selectedDate });
});

it("restores the inspector month and selected day after a host remount", async () => {
  const { store, unmount } = renderInspector(new Date(2026, 8, 16));
  fireEvent.click(screen.getByRole("button", { name: /Thursday, September 17/u }));
  fireEvent.click(screen.getByRole("button", { name: /next month/iu }));
  expect(screen.getByText("October 2026")).toBeTruthy();
  unmount();
  const restored = render(
    <Provider store={store}>
      <DailyNotesCalendar />
    </Provider>,
  );
  expect(screen.getByText("October 2026")).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Sat 17 Oct" })).toBeTruthy();
  restored.unmount();
  render(
    <Provider store={store}>
      <DailyNotesCalendar initialMonth={new Date(2026, 7, 1)} />
    </Provider>,
  );
  expect(screen.getByText("October 2026")).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Sat 17 Oct" })).toBeTruthy();
});

it("does not restore another workspace's inspector date, including a change while still mounted", async () => {
  const store = createStore();
  store.set(inspectorCalendarViewAtom, {
    workspacePath: "/notes",
    selectedDate: new Date(2026, 8, 17),
  });
  const content = (
    <Provider store={store}>
      <DailyNotesCalendar />
    </Provider>
  );
  const { rerender, unmount } = render(content);
  expect(screen.getByText("September 2026")).toBeTruthy();
  window.config.getMainDirectoryPathSync = () => "/other-workspace";
  rerender(
    <Provider store={store}>
      <DailyNotesCalendar />
    </Provider>,
  );
  const today = new Date();
  expect(screen.getByText(today.toLocaleDateString(undefined, { month: "long", year: "numeric" }))).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Thu 17 Sep" })).toBeNull();
  await waitFor(() => expect(store.get(inspectorCalendarViewAtom)?.workspacePath).toBe("/other-workspace"));
  unmount();
  window.config.getMainDirectoryPathSync = () => "/third-workspace";
  render(
    <Provider store={store}>
      <DailyNotesCalendar />
    </Provider>,
  );
  expect(screen.queryByRole("heading", { name: "Thu 17 Sep" })).toBeNull();
  expect(screen.getByText(today.toLocaleDateString(undefined, { month: "long", year: "numeric" }))).toBeTruthy();
});

it("keeps background refresh out of the row layout for populated and empty days", async () => {
  calendar.eventsByDate.set("2026-09-16", [eventForDay()]);
  const { store, rerender } = renderInspector(new Date(2026, 8, 16));
  const row = await screen.findByRole("button", { name: /Planning meeting.*Work/u });
  const calendarRegion = screen.getByRole("region", { name: "Calendar" });
  calendar.isRefreshing = true;
  rerender(
    <Provider store={store}>
      <DailyNotesCalendar selectedDate={new Date(2026, 8, 16)} />
    </Provider>,
  );
  expect(screen.queryByText("Loading events…")).toBeNull();
  expect(screen.getByRole("button", { name: /Planning meeting.*Work/u })).toBe(row);
  expect(screen.getByRole("region", { name: "Calendar" })).toBe(calendarRegion);
  expect(screen.getByRole("region", { name: "Events on selected day" }).getAttribute("aria-busy")).toBe("true");
  calendar.eventsByDate = new Map();
  calendar.isRefreshing = false;
  rerender(
    <Provider store={store}>
      <DailyNotesCalendar selectedDate={new Date(2026, 8, 16)} />
    </Provider>,
  );
  const empty = screen.getByText("No events on this date.");
  calendar.isRefreshing = true;
  rerender(
    <Provider store={store}>
      <DailyNotesCalendar selectedDate={new Date(2026, 8, 16)} />
    </Provider>,
  );
  expect(screen.getByText("No events on this date.")).toBe(empty);
  expect(screen.queryByText("Loading events…")).toBeNull();
});

it("reveals event locations on hover or keyboard focus outside the agenda rows", async () => {
  const user = userEvent.setup();
  calendar.eventsByDate.set("2026-09-16", [
    eventForDay(),
    eventForDay({ id: "no-location", title: "Remote meeting", location: "" }),
  ]);
  renderInspector(new Date(2026, 8, 16));
  const row = await screen.findByRole("button", { name: /Planning meeting.*Work/u });
  const remote = screen.getByRole("button", { name: /Remote meeting.*Work/u });
  expect(screen.queryByText("Office")).toBeNull();
  expect(within(row).getByText("Work")).toBeTruthy();

  await user.hover(row);
  const tooltip = await screen.findByRole("tooltip");
  expect(tooltip.textContent).toBe("Location: Office");
  expect(row.contains(tooltip)).toBe(false);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

  act(() => row.focus());
  expect((await screen.findByRole("tooltip")).textContent).toBe("Location: Office");
  await user.tab();
  expect(document.activeElement).toBe(remote);
  await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
});

it("opens read-only event details and retains failed refresh data separately from task failures", async () => {
  calendar.eventsByDate.set("2026-09-16", [eventForDay({ readOnly: true })]);
  calendar.error = "Calendar refresh failed";
  workspace.error = "Task read failed";
  renderInspector(new Date(2026, 8, 16));
  expect((await screen.findByRole("alert")).textContent).toContain("Calendar refresh failed");
  expect(screen.getByText("Tasks could not be loaded.")).toBeTruthy();
  const row = screen.getByRole("button", { name: /Planning meeting.*Work, read-only/u });
  const bar = row.querySelector<HTMLElement>(".daily-note-event-bar");
  expect(bar?.style.backgroundColor).toBe("rgb(49, 113, 178)");
  expect(bar?.getAttribute("aria-hidden")).toBe("true");
  fireEvent.click(row);
  expect(editor.openEvent).toHaveBeenCalledWith(new Date(2026, 8, 16), eventForDay({ readOnly: true }), row);
});

it("labels all-day date ranges and overnight event times without changing their selected-day grouping", async () => {
  calendar.eventsByDate.set("2026-09-16", [
    eventForDay({
      id: "all-day",
      title: "Conference",
      allDay: true,
      startDay: "2026-09-16",
      endDayExclusive: "2026-09-18",
    }),
    eventForDay({
      id: "overnight",
      title: "Late shift",
      start: new Date(2026, 8, 16, 23).toISOString(),
      end: new Date(2026, 8, 17, 1).toISOString(),
    }),
  ]);
  renderInspector(new Date(2026, 8, 16));
  expect(await screen.findByRole("button", { name: /Conference, All day · Sep 16–Sep 17/u })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Late shift, Sep 16 .*Sep 17/u })).toBeTruthy();
});

it("leaves editor ownership outside refreshed day rows", async () => {
  calendar.eventsByDate.set("2026-09-16", [eventForDay()]);
  const { store, rerender } = renderInspector(new Date(2026, 8, 16));
  const row = await screen.findByRole("button", { name: /Planning meeting.*Work/u });
  fireEvent.click(row);
  expect(editor.openEvent).toHaveBeenCalledOnce();
  calendar.eventsByDate = new Map();
  rerender(
    <Provider store={store}>
      <DailyNotesCalendar selectedDate={new Date(2026, 8, 16)} />
    </Provider>,
  );
  expect(editor.openEvent).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
});

async function renderEventMenu() {
  editor.real = true;
  const source = eventForDay();
  calendar.eventsByDate.set("2026-09-16", [source, eventForDay({ id: "other", title: "Other meeting" })]);
  const store = createStore();
  store.set(fileTreeAtom, [dailyNote]);
  window.api = {
    appleCalendar: vi.fn(async (request) => ({
      success: true,
      status: "authorized",
      ...(request.type === "calendars"
        ? {
            calendars: [
              {
                id: source.calendarId,
                title: "Work",
                sourceId: "icloud",
                sourceTitle: "iCloud",
                color: source.color,
                readOnly: false,
              },
            ],
            defaultCalendarId: source.calendarId,
          }
        : request.type === "detail"
          ? {
              detail: {
                event: request.id === source.id ? source : eventForDay({ id: "other", title: "Other meeting" }),
                reference: {
                  id: request.id,
                  calendarId: source.calendarId,
                  sourceId: "icloud",
                  eventIdentifier: "native",
                  itemIdentifier: "item",
                  original: source.start,
                  lookupStart: source.start,
                  displayTimeZone: "UTC",
                },
                revision: "a".repeat(64),
                interval: { allDay: false, start: source.start, end: source.end, timeZone: "UTC" },
                canEdit: true,
                readOnlyReason: null,
              },
            }
          : request.type === "delete"
            ? { deleted: true }
            : {}),
    })),
  } as unknown as Window["api"];
  render(
    <Provider store={store}>
      <DailyNotesCalendar selectedDate={new Date(2026, 8, 16)} />
      <CalendarEventEditorHost />
      <ContextMenuHost />
    </Provider>,
  );
  const row = await screen.findByRole("button", { name: /Planning meeting.*Work/u });
  const other = screen.getByRole("button", { name: /Other meeting.*Work/u });
  return { source, store, row, other, user: userEvent.setup() };
}

it("opens event options by keyboard and dismisses just the menu back to its row", async () => {
  const { row, user } = await renderEventMenu();
  row.focus();
  await user.keyboard("{Shift>}{F10}{/Shift}");
  const open = await screen.findByRole("menuitem", { name: "Open event" });
  expect(document.activeElement).toBe(open);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(row);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("loads authoritative details before confirming a row deletion and writes only after confirmation", async () => {
  const { row, user } = await renderEventMenu();
  fireEvent.contextMenu(row, { clientX: 100, clientY: 200 });
  await user.click(screen.getByRole("menuitem", { name: "Delete event…" }));
  const confirm = await screen.findByRole("button", { name: "Delete event" });
  expect(vi.mocked(window.api.appleCalendar).mock.calls.some(([request]) => request.type === "delete")).toBe(false);
  await user.click(confirm);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(vi.mocked(window.api.appleCalendar).mock.calls.filter(([request]) => request.type === "delete")).toHaveLength(
    1,
  );
  await waitFor(() => expect(document.activeElement).toBe(row));
});

it("retains the same dirty draft through menu Escape and delete cancellation, and disables a foreign switch", async () => {
  const { row, other, user, store } = await renderEventMenu();
  await user.click(row);
  const title = await screen.findByLabelText<HTMLInputElement>("Event title");
  await waitFor(() => expect(title.disabled).toBe(false));
  await user.clear(title);
  await user.type(title, "Retained draft");
  await user.click(other);
  expect(title.value).toBe("Retained draft");
  expect(store.get(calendarEventEditorAtom)?.confirm).toBeUndefined();
  fireEvent.contextMenu(row);
  await user.keyboard("{Escape}");
  expect(title.value).toBe("Retained draft");
  expect(store.get(calendarEventEditorAtom)?.confirm).toBeUndefined();
  fireEvent.contextMenu(other);
  expect(screen.getByRole("menuitem", { name: "Open event" }).getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByRole("menuitem", { name: "Delete event…" }).getAttribute("aria-disabled")).toBe("true");
  await user.keyboard("{Escape}");
  fireEvent.contextMenu(row);
  await user.click(screen.getByRole("menuitem", { name: "Delete event…" }));
  expect(screen.getByRole("button", { name: "Delete event" })).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(title.value).toBe("Retained draft");
  expect(store.get(calendarEventEditorAtom)?.source?.id).toBe("meeting-1");
  expect(vi.mocked(window.api.appleCalendar).mock.calls.some(([request]) => request.type === "delete")).toBe(false);
});

it("switches a clean card to the exact event selected in its row menu", async () => {
  const { row, other, user, store } = await renderEventMenu();
  await user.click(row);
  await waitFor(() => expect(store.get(calendarEventEditorAtom)?.loading).toBe(false));
  fireEvent.contextMenu(other);
  await user.click(screen.getByRole("menuitem", { name: "Open event" }));
  await waitFor(() => expect(store.get(calendarEventEditorAtom)?.detail?.event.id).toBe("other"));
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Other meeting");
  expect(store.get(calendarEventEditorAtom)?.trigger).toBe(other);
});

it("switches the open card to another event on one click", async () => {
  const { row, other, user, store } = await renderEventMenu();
  await user.click(row);
  await waitFor(() => expect(store.get(calendarEventEditorAtom)?.loading).toBe(false));
  const card = screen.getByRole("dialog", { name: "Event details" });

  await user.click(other);

  await waitFor(() => expect(store.get(calendarEventEditorAtom)?.detail?.event.id).toBe("other"));
  expect(screen.getByRole("dialog", { name: "Event details" })).toBe(card);
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Other meeting");
  expect(store.get(calendarEventEditorAtom)?.trigger).toBe(other);
});

it.each(["permission", "detached"] as const)("ignores stale row deletion after %s changes", async (change) => {
  const { row, user, store } = await renderEventMenu();
  fireEvent.contextMenu(row);
  const remove = screen.getByRole("menuitem", { name: "Delete event…" });
  if (change === "permission") {
    await act(async () => {
      store.set(appleCalendarPreferencesAtom, { ...prefs, allowEditing: false });
    });
  } else row.remove();
  await user.click(remove);
  expect(store.get(calendarEventEditorAtom)).toBeNull();
  expect(
    vi
      .mocked(window.api.appleCalendar)
      .mock.calls.some(([request]) => request.type === "detail" || request.type === "delete"),
  ).toBe(false);
});

it.each(["pending", "unknown", "permissionBlocked", "confirm", "readonly"] as const)(
  "disables row deletion for a retained %s session even while its card is hidden",
  async (state) => {
    const { row, store, user } = await renderEventMenu();
    await user.click(row);
    await waitFor(() => expect(store.get(calendarEventEditorAtom)?.detail).toBeTruthy());
    act(() =>
      store.set(
        calendarEventEditorAtom,
        (value) =>
          value && {
            ...value,
            open: false,
            ...(state === "confirm"
              ? { confirm: "delete" as const }
              : state === "readonly"
                ? { detail: { ...value.detail!, canEdit: false } }
                : { [state]: true }),
          },
      ),
    );
    fireEvent.contextMenu(row);
    expect(screen.getByRole("menuitem", { name: "Delete event…" }).getAttribute("aria-disabled")).toBe("true");
  },
);

it.each(["readonly", "failure"] as const)("clears delete intent after %s details, including Retry", async (outcome) => {
  const { row, user, store } = await renderEventMenu();
  const read = vi.mocked(window.api.appleCalendar);
  const original = read.getMockImplementation()!;
  let fail = true;
  read.mockImplementation(async (...args) => {
    if (args[0].type === "detail" && fail) {
      if (outcome === "failure") throw new Error("Detail unavailable");
      const response = await original(...args);
      if (response.success && response.detail)
        return {
          ...response,
          detail: {
            ...response.detail,
            event: { ...response.detail.event, readOnly: true },
            canEdit: false,
            readOnlyReason: "Recurring event",
          },
        };
      return response;
    }
    return original(...args);
  });
  fireEvent.contextMenu(row);
  await user.click(screen.getByRole("menuitem", { name: "Delete event…" }));
  await waitFor(() => expect(store.get(calendarEventEditorAtom)?.loading).toBe(false));
  expect(store.get(calendarEventEditorAtom)?.deleteOnLoad).toBeUndefined();
  expect(screen.queryByRole("button", { name: "Delete event" })).toBeNull();
  if (outcome === "failure") {
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry loading event details" }));
    await waitFor(() => expect(store.get(calendarEventEditorAtom)?.detail).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Delete event" })).toBeNull();
  }
  expect(read.mock.calls.some(([request]) => request.type === "delete")).toBe(false);
});

it.each(["create", "edit", "delete"] as const)(
  "keeps the same anchor and keyboard focus through the %s flow",
  async (action) => {
    const user = userEvent.setup();
    editor.real = true;
    const source = eventForDay();
    calendar.eventsByDate.set("2026-09-16", [source]);
    const store = createStore();
    store.set(fileTreeAtom, [dailyNote]);
    window.api = {
      appleCalendar: vi.fn(async (request) => ({
        success: true,
        status: "authorized",
        ...(request.type === "calendars"
          ? {
              calendars: [
                {
                  id: source.calendarId,
                  title: "Work",
                  sourceId: "icloud",
                  sourceTitle: "iCloud",
                  color: source.color,
                  readOnly: false,
                },
              ],
              defaultCalendarId: source.calendarId,
            }
          : request.type === "detail"
            ? {
                detail: {
                  event: source,
                  reference: {
                    id: source.id,
                    calendarId: source.calendarId,
                    sourceId: "icloud",
                    eventIdentifier: "native",
                    itemIdentifier: "item",
                    original: source.start,
                    lookupStart: source.start,
                    displayTimeZone: "UTC",
                  },
                  revision: "a".repeat(64),
                  interval: { allDay: false, start: source.start, end: source.end, timeZone: "UTC" },
                  canEdit: true,
                  readOnlyReason: null,
                },
              }
            : {}),
      })),
    } as unknown as Window["api"];
    render(
      <Provider store={store}>
        <DailyNotesCalendar initialMonth={new Date(2026, 8, 2)} selectedDate={new Date(2026, 8, 16)} />
        <CalendarEventEditorHost />
      </Provider>,
    );
    const row = await screen.findByRole("button", { name: /Planning meeting.*Work/u });
    const plus = screen.getByRole("button", { name: /^Add event for /u });
    const anchor = action === "create" ? plus : row;
    const rect = new DOMRect(900, 180, 260, 32);
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(rect);
    await user.click(anchor);
    const card = screen.getByRole("dialog", { name: action === "create" ? "New event" : "Event details" });
    const title = within(card).getByLabelText<HTMLInputElement>("Event title");
    await waitFor(() => expect(title.disabled).toBe(false));
    await waitFor(() => expect(document.activeElement).toBe(title));
    if (action !== "create") {
      expect(title.value).toBe(source.title);
      expect(within(card).getByText(source.location)).toBeTruthy();
      expect(within(card).queryByRole("button", { name: "Edit" })).toBeNull();
      expect(within(card).getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(true);
      await user.keyboard("{Meta>}{Enter}{/Meta}");
      expect(screen.getByRole("dialog")).toBe(card);
    }
    expect(screen.queryByRole("menu")).toBeNull();
    expect(store.get(calendarEventEditorAtom)?.trigger).toBe(anchor);
    expect(store.get(calendarEventEditorAtom)?.anchorRect).toEqual(rect);
    expect(document.body.style.pointerEvents).not.toBe("none");
    if (action === "delete") {
      await user.click(screen.getByRole("button", { name: "More event actions" }));
      await user.click(screen.getByRole("menuitem", { name: "Delete event…" }));
      expect(screen.getByRole("button", { name: "Delete event" })).toBeTruthy();
      await user.keyboard("{Escape}");
      expect(screen.getByRole("dialog")).toBe(card);
    }
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(anchor));
  },
);

it("exposes connection and permission recovery without affecting local date navigation", async () => {
  calendar.status = "notDetermined";
  const { store, rerender } = renderInspector(new Date(2026, 8, 16));
  fireEvent.click(await screen.findByRole("button", { name: "Connect Apple Calendar" }));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Add event for /u }).disabled).toBe(true);
  expect(calendar.connect).toHaveBeenCalledOnce();
  calendar.status = "denied";
  rerender(
    <Provider store={store}>
      <DailyNotesCalendar selectedDate={new Date(2026, 8, 16)} />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Calendar privacy settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Recheck access" }));
  expect(calendar.openSettings).toHaveBeenCalledOnce();
  expect(calendar.refresh).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: /Thursday, September 17/u }));
  expect(screen.getByRole("heading", { name: "Thu 17 Sep" })).toBeTruthy();
});

it("only enables Apple reads while the widget is visible", async () => {
  const store = createStore();
  const { rerender } = render(
    <Provider store={store}>
      <WidgetVisibilityProvider visible={false}>
        <DailyNotesCalendar />
      </WidgetVisibilityProvider>
    </Provider>,
  );
  expect(calendar.read.mock.lastCall?.[0].enabled).toBe(false);
  rerender(
    <Provider store={store}>
      <WidgetVisibilityProvider visible>
        <DailyNotesCalendar />
      </WidgetVisibilityProvider>
    </Provider>,
  );
  await waitFor(() => expect(calendar.read.mock.lastCall?.[0].enabled).toBe(true));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("marks and opens existing notes, and browses missing dates without creating files", async () => {
  const store = createStore();
  store.set(fileTreeAtom, [dailyNote]);

  render(
    <Provider store={store}>
      <DailyNotesCalendar initialMonth={new Date(2026, 8, 2)} />
    </Provider>,
  );

  expect(screen.getByRole("region", { name: "Calendar" })).toBeTruthy();
  const september16 = screen.getByRole("button", { name: /Wednesday, September 16/u });
  await waitFor(() => expect(september16.closest(".rdp-day")?.classList.contains("daily-note-exists")).toBe(true));
  expect(screen.queryByText("Select a day to open or create its note.")).toBeNull();

  fireEvent.doubleClick(september16);
  await waitFor(() =>
    expect(fileActions.open).toHaveBeenCalledWith(dailyNote, { focusEditor: true, openInNewTab: true }),
  );

  expect(store.get(notificationsAtom)).toEqual([]);
  fireEvent.doubleClick(screen.getByRole("button", { name: /Thursday, September 17/u }));
  await waitFor(() =>
    expect(fileActions.openWorkspaceItem).toHaveBeenCalledWith(
      createDailyNoteDayWorkspaceItem("Journal/2026-09-17.md"),
      { focusEditor: true, openInNewTab: true },
    ),
  );
  expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
  expect(store.get(notificationsAtom)).toEqual([]);
});

it("activates an existing daily-note tab before opening the file again", async () => {
  const store = createStore();
  const dailyTab = createEditorTab("daily-tab", createFileWorkspaceItemKey(dailyNote.path));
  store.set(fileTreeAtom, [dailyNote]);
  store.set(workspacePanesAtom, [
    { id: "pane-1", tabs: [], activeTabId: null, size: 1 },
    { id: "pane-2", tabs: [dailyTab.id], activeTabId: dailyTab.id, size: 1 },
  ]);
  store.set(workspaceTabsByIdAtom, { [dailyTab.id]: dailyTab });

  render(
    <Provider store={store}>
      <DailyNotesCalendar initialMonth={new Date(2026, 8, 2)} />
    </Provider>,
  );

  const september16 = screen.getByRole("button", { name: /Wednesday, September 16/u });
  await waitFor(() => expect(september16.closest(".rdp-day")?.classList.contains("daily-note-exists")).toBe(true));
  fireEvent.doubleClick(september16);

  expect(store.get(activePaneIdAtom)).toBe("pane-2");
  expect(fileActions.open).not.toHaveBeenCalled();
});

it("does not create or announce a note when opening an empty day fails", async () => {
  fileActions.openWorkspaceItem.mockResolvedValueOnce(false);
  const store = createStore();
  render(
    <Provider store={store}>
      <DailyNotesCalendar initialMonth={new Date(2026, 8, 2)} />
    </Provider>,
  );
  const day = screen.getByRole("button", { name: /Thursday, September 17/u });
  await waitFor(() => expect(day.hasAttribute("disabled")).toBe(false));
  await act(async () => fireEvent.doubleClick(day));
  expect(fileActions.openWorkspaceItem).toHaveBeenCalled();
  expect(fileActions.createMarkdownFile).not.toHaveBeenCalled();
  expect(store.get(notificationsAtom)).toEqual([]);
});

it("shows live due-task counts and opens tasks independently of daily notes", async () => {
  const task = {
    ...dailyNote,
    path: "/notes/task.md",
    relativePath: "task.md",
    title: "Ship calendar",
    status: "open" as const,
    dueDate: "2026-09-16",
    metadataIssues: [],
  };
  workspace.discoveredTasks = [
    task,
    { ...task, path: "/notes/done.md", status: "done" },
    { ...task, path: "/notes/undated.md", dueDate: undefined },
  ];
  const store = createStore();
  store.set(fileTreeAtom, [dailyNote]);
  const view = render(
    <Provider store={store}>
      <DailyNotesCalendar initialMonth={new Date(2026, 8, 2)} />
    </Provider>,
  );
  const day = await screen.findByRole("button", { name: /Wednesday, September 16.*1 open task due/u });
  await waitFor(() => expect(day.hasAttribute("disabled")).toBe(false));
  expect(day.title).toContain("Ship calendar");
  expect(day.querySelector(".daily-note-task-count")?.textContent).toBe("1");
  fireEvent.click(day);
  fireEvent.click(screen.getByRole("button", { name: "Ship calendar" }));
  await waitFor(() => expect(fileActions.open).toHaveBeenCalledWith(task, { focusEditor: true, openInNewTab: true }));
  workspace.discoveredTasks = [{ ...task, dueDate: "2026-09-17" }];
  view.rerender(
    <Provider store={store}>
      <DailyNotesCalendar initialMonth={new Date(2026, 8, 2)} />
    </Provider>,
  );
  expect(day.querySelector(".daily-note-task-count")).toBeNull();
  expect(screen.getByRole("button", { name: /Thursday, September 17.*1 open task due/u })).toBeTruthy();
  expect(screen.getByText("No open tasks due.")).toBeTruthy();
});
