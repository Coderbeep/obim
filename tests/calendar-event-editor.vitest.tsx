import { isAppleCalendarInterval, MAX_CALENDAR_EVENT_MS } from "../src/shared/apple-calendar";
import { DEFAULT_APPLE_CALENDAR_PREFERENCES as prefs } from "../src/shared/config";
import { appleCalendarEnabledAtom, appleCalendarPreferencesAtom } from "../src/renderer/src/store/calendarStore";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  AppleCalendarCalendar,
  AppleCalendarDetail,
  AppleCalendarEvent,
  AppleCalendarRequest,
  AppleCalendarResponse,
} from "../src/shared/apple-calendar";
import {
  CalendarEventEditorHost,
  useCalendarEventEditor,
} from "../src/renderer/src/features/daily-notes/CalendarEventEditor";
import { calendarEventEditorAtom } from "../src/renderer/src/store/calendarEventEditorStore";
import { APP_CONFIG_CHANGED_EVENT } from "../src/renderer/src/config";
import {
  fieldsForCalendarDetail,
  newCalendarEventFields,
} from "../src/renderer/src/features/daily-notes/calendarEventDraft";

const context = vi.hoisted(() => ({
  workspace: "/notes",
  generation: 0,
  publish: vi.fn(),
  permission: undefined as
    ((permission: import("../src/shared/apple-calendar").AppleCalendarPermission) => void) | undefined,
}));
vi.mock("../src/renderer/src/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/renderer/src/config")>()),
  getWorkspacePath: () => context.workspace,
}));
vi.mock("../src/renderer/src/store/workspaceTransitionStore", async () => {
  const { atom } = await import("jotai");
  return {
    getWorkspaceTransitionGeneration: () => context.generation,
    runWorkspaceMutation: (operation: () => Promise<unknown>) => operation(),
    workspaceTransitionAtom: atom(null),
  };
});
vi.mock("../src/renderer/src/features/daily-notes/useAppleCalendarEvents", () => ({
  publishAppleCalendarMutation: context.publish,
  clearAppleCalendarSnapshots: vi.fn(),
  subscribeAppleCalendarPermission: (listener: typeof context.permission) => {
    context.permission = listener;
    return () => {
      context.permission = undefined;
    };
  },
}));

const day = new Date(2026, 10, 10);
const event: AppleCalendarEvent = {
  id: "event",
  title: "Planning",
  calendarId: "work",
  calendarName: "Work",
  color: "#112233",
  start: "2026-11-10T09:00:17.000Z",
  end: "2026-11-10T10:00:23.000Z",
  allDay: false,
  readOnly: false,
  location: "Office",
};
const detail: AppleCalendarDetail = {
  event,
  reference: {
    id: event.id,
    calendarId: "work",
    sourceId: "source",
    eventIdentifier: "native-id",
    itemIdentifier: "item-id",
    original: event.start,
    lookupStart: event.start,
    displayTimeZone: "UTC",
  },
  revision: "a".repeat(64),
  interval: { allDay: false, start: event.start, end: event.end, timeZone: "UTC" },
  canEdit: true,
  readOnlyReason: null,
};
const workCalendar = {
  id: "work",
  title: "Work",
  sourceId: detail.reference.sourceId,
  sourceTitle: "iCloud",
  color: "#112233",
  readOnly: false,
};
const calendarChoices: AppleCalendarCalendar[] = [
  workCalendar,
  { ...workCalendar, id: "personal", title: "Personal", color: "#223344" },
  { ...workCalendar, id: "shared", title: "Shared", readOnly: true },
  { ...workCalendar, id: "local", title: "Local", sourceId: "local", sourceTitle: "On My Mac" },
];
const read = vi.fn<(request: AppleCalendarRequest, workspace?: string) => Promise<AppleCalendarResponse>>();
const success = (extra: object = {}): AppleCalendarResponse => ({ success: true, status: "authorized", ...extra });
const defaultRead = async (request: AppleCalendarRequest): Promise<AppleCalendarResponse> => {
  switch (request.type) {
    case "calendars":
      return success({
        calendars: [workCalendar],
        defaultCalendarId: "work",
      });
    case "detail":
      return success({ detail });
    case "resolve-wall-time":
      return success({ times: [`${request.day}T${request.time}:00.000Z`] });
    case "prepare-create":
      return success({ attemptId: "attempt", attemptState: "prepared" });
    case "create":
      return success({ event, attemptId: request.attemptId, attemptState: "succeeded" });
    case "update":
      return success({ event: { ...event, ...request.patch } });
    case "delete":
      return success({ deleted: true });
    case "create-attempts":
      return success({ attempts: [] });
    default:
      return success();
  }
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
function Launcher({ source }: { source?: AppleCalendarEvent }) {
  const { openEvent, recoverEvents } = useCalendarEventEditor();
  return (
    <>
      <button onClick={(click) => openEvent(day, source, click.currentTarget)}>Open editor</button>
      <button onClick={recoverEvents}>Recover saves</button>
    </>
  );
}
const setup = (source?: AppleCalendarEvent) => {
  const store = createStore();
  const content = (launcher = true) => (
    <Provider store={store}>
      {launcher && <Launcher source={source} />}
      <CalendarEventEditorHost />
    </Provider>
  );
  const rendered = render(content());
  fireEvent.click(screen.getByText("Open editor"));
  return { ...rendered, store, content };
};
const loaded = async () =>
  waitFor(() => expect(screen.getByLabelText<HTMLInputElement>("Event title").disabled).toBe(false));

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  context.workspace = "/notes";
  context.generation = 0;
  context.publish.mockReset();
  read.mockReset().mockImplementation(defaultRead);
  window.localStorage.clear();
  window.api = { appleCalendar: read } as unknown as Window["api"];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("creates once through a prepared receipt, keeps its draft while pending and publishes only after confirmation", async () => {
  const pending = deferred<AppleCalendarResponse>();
  read.mockImplementation((request) => (request.type === "create" ? pending.promise : defaultRead(request)));
  const { store } = setup();
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "New planning" } });
  fireEvent.click(screen.getByLabelText("All day"));
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter", metaKey: true });
  await waitFor(() => expect(read.mock.calls.filter(([request]) => request.type === "create")).toHaveLength(1));
  expect(read).toHaveBeenCalledWith(
    {
      type: "prepare-create",
      input: {
        title: "New planning",
        calendarId: "work",
        interval: { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-11" },
      },
    },
    "/notes",
  );
  expect(store.get(calendarEventEditorAtom)?.pending).toBe(true);
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Start date" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "End date" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Choose start date" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Choose end date" }).disabled).toBe(true);
  expect(context.publish).not.toHaveBeenCalled();
  await act(async () => pending.resolve(success({ event })));
  expect(context.publish).toHaveBeenCalledWith("/notes", undefined, event);
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("title-only edits use fresh detail/revision and leave the exact native interval untouched", async () => {
  const user = userEvent.setup();
  setup(event);
  await loaded();
  await user.click(screen.getByRole("button", { name: "Choose start time" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Renamed planning" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      {
        type: "update",
        reference: detail.reference,
        expectedRevision: detail.revision,
        patch: { title: "Renamed planning" },
      },
      "/notes",
    ),
  );
  expect(read.mock.calls.some(([request]) => request.type === "resolve-wall-time")).toBe(false);
});

it.each(["same dates", "edited dates"] as const)("restores a saved event's previous hours on %s", async (dates) => {
  const dateChanged = dates === "edited dates";
  const timeZone = "America/New_York";
  const timedInterval = { allDay: false, start: event.start, end: event.end, timeZone } as const;
  const allDayInterval = { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-11" } as const;
  const allDayEvent = {
    ...event,
    ...allDayInterval,
    id: "all-day-event",
    start: "2026-11-10T00:00:00.000Z",
    end: "2026-11-11T00:00:00.000Z",
  };
  const allDayDetail = {
    ...detail,
    event: allDayEvent,
    interval: allDayInterval,
    reference: { ...detail.reference, id: allDayEvent.id, lookupStart: allDayEvent.start },
    revision: "b".repeat(64),
  };
  const restoredInterval = dateChanged
    ? { ...timedInterval, start: "2026-11-11T09:00:00.000Z", end: "2026-11-11T10:00:00.000Z" }
    : timedInterval;
  const restoredEvent = { ...event, id: "restored-event", start: restoredInterval.start, end: restoredInterval.end };
  read.mockImplementation(async (request) => {
    if (request.type === "detail")
      return success({ detail: request.id === event.id ? { ...detail, interval: timedInterval } : allDayDetail });
    if (request.type === "update")
      return success({ event: request.patch.interval?.allDay ? allDayEvent : restoredEvent });
    if (request.type === "resolve-wall-time")
      return success({ times: [request.time === "04:00" ? restoredInterval.start : restoredInterval.end] });
    return defaultRead(request);
  });

  const first = setup(event);
  await loaded();
  const startDate = screen.getByRole<HTMLInputElement>("textbox", { name: "Start date" });
  const endDate = screen.getByRole<HTMLInputElement>("textbox", { name: "End date" });
  const startTime = screen.getByRole<HTMLInputElement>("textbox", { name: "Start time" });
  const endTime = screen.getByRole<HTMLInputElement>("textbox", { name: "End time" });
  const endLabel = screen.getByText("Ends");
  const timePicker = screen.getByLabelText("Choose start time");
  const timezoneHint = screen.queryByText(`Times in ${timeZone}`);
  fireEvent.change(startTime, { target: { value: "04:15" } });
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  expect(screen.getByRole("textbox", { name: "Start date" })).toBe(startDate);
  expect(screen.getByRole("textbox", { name: "End date" })).toBe(endDate);
  expect(screen.getByRole("textbox", { name: "Start time", hidden: true })).toBe(startTime);
  expect(screen.getByRole("textbox", { name: "End time", hidden: true })).toBe(endTime);
  expect(screen.getByText("Ends")).toBe(endLabel);
  expect(screen.getByLabelText("Choose start time")).toBe(timePicker);
  expect(screen.queryByText(`Times in ${timeZone}`)).toBe(timezoneHint);
  expect(endDate.value).toBe("10-11-2026");
  expect(startDate.disabled).toBe(false);
  expect(endDate.disabled).toBe(false);
  expect(startTime.disabled).toBe(true);
  expect(endTime.disabled).toBe(true);
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  expect(startTime.disabled).toBe(false);
  expect(endTime.disabled).toBe(false);
  expect(startTime.value).toBe("04:15");
  expect(endTime.value).toBe("05:15");
  fireEvent.change(startTime, { target: { value: "04:00" } });
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(context.publish).toHaveBeenCalledWith("/notes", event.id, allDayEvent));
  expect(read).toHaveBeenLastCalledWith(
    {
      type: "update",
      reference: detail.reference,
      expectedRevision: detail.revision,
      patch: { interval: allDayInterval },
    },
    "/notes",
  );
  first.unmount();

  setup(allDayEvent);
  await loaded();
  if (dateChanged) {
    fireEvent.change(screen.getByRole("textbox", { name: "Start date" }), { target: { value: "11-11-2026" } });
    fireEvent.change(screen.getByRole("textbox", { name: "End date" }), { target: { value: "11-11-2026" } });
  }
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Start time" }).value).toBe("04:00");
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "End time" }).value).toBe("05:00");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(context.publish).toHaveBeenCalledWith("/notes", allDayEvent.id, restoredEvent));
  expect(read).toHaveBeenLastCalledWith(
    {
      type: "update",
      reference: allDayDetail.reference,
      expectedRevision: allDayDetail.revision,
      patch: { interval: restoredInterval },
    },
    "/notes",
  );
  expect(
    read.mock.calls.filter(([request]) => request.type === "resolve-wall-time").map(([request]) => request),
  ).toEqual(
    dateChanged
      ? [
          { type: "resolve-wall-time", day: "2026-11-11", time: "04:00", timeZone },
          { type: "resolve-wall-time", day: "2026-11-11", time: "05:00", timeZone },
        ]
      : [],
  );
});

it("moves an existing event to a writable calendar in its account only when saved", async () => {
  const user = userEvent.setup();
  const moved = { ...event, id: "moved", calendarId: "personal", calendarName: "Personal", color: "#223344" };
  read.mockImplementation(async (request) => {
    if (request.type === "calendars") return success({ calendars: calendarChoices, defaultCalendarId: "work" });
    if (request.type === "update") return success({ event: moved });
    return defaultRead(request);
  });
  setup(event);
  await loaded();
  const editor = screen.getByRole("dialog", { name: "Event details" });
  const calendar = screen.getByRole("button", { name: "Calendar: Work" });
  await user.click(calendar);
  expect(screen.getByRole("menuitemradio", { name: "Work · iCloud" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.queryByRole("menuitemradio", { name: "Shared · iCloud" })).toBeNull();
  expect(screen.queryByRole("menuitemradio", { name: "Local · On My Mac" })).toBeNull();
  await user.click(screen.getByRole("menuitemradio", { name: "Personal · iCloud" }));
  expect(screen.getByRole("dialog", { name: "Event details" })).toBe(editor);
  expect(screen.getByRole("button", { name: "Calendar: Personal" })).toBe(calendar);
  expect(read.mock.calls.map(([request]) => request.type)).toEqual(["calendars", "detail"]);
  expect(context.publish).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(context.publish).toHaveBeenCalledWith("/notes", event.id, moved));
  expect(read).toHaveBeenLastCalledWith(
    {
      type: "update",
      reference: detail.reference,
      expectedRevision: detail.revision,
      patch: { calendarId: "personal" },
    },
    "/notes",
  );
  expect(read.mock.calls.map(([request]) => request.type)).toEqual(["calendars", "detail", "update"]);
  expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
});

it("keeps the original event timezone when editing dates and times without a timezone control", async () => {
  const user = userEvent.setup();
  const timeZone = "America/New_York";
  read.mockImplementation((request) => {
    if (request.type === "detail")
      return Promise.resolve(success({ detail: { ...detail, interval: { ...detail.interval, timeZone } } }));
    if (request.type === "resolve-wall-time")
      return Promise.resolve(
        success({ times: [`${request.day}T${request.time === "10:15" ? "15:15" : "16:15"}:00.000Z`] }),
      );
    return defaultRead(request);
  });
  setup(event);
  await loaded();
  expect(screen.queryByLabelText("Timezone")).toBeNull();
  if (Intl.DateTimeFormat().resolvedOptions().timeZone !== timeZone)
    expect(screen.getByText(`Times in ${timeZone}`)).toBeTruthy();
  const startDate = screen.getByRole<HTMLInputElement>("textbox", { name: "Start date" });
  const endDate = screen.getByRole<HTMLInputElement>("textbox", { name: "End date" });
  expect(startDate.type).toBe("text");
  expect(startDate.placeholder).toBe("DD-MM-YYYY");
  await user.clear(startDate);
  await user.type(startDate, "11112026");
  await user.clear(endDate);
  await user.type(endDate, "11112026");
  expect(startDate.value).toBe("11-11-2026");
  expect(endDate.value).toBe("11-11-2026");
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "10:15" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "11:15" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      {
        type: "update",
        reference: detail.reference,
        expectedRevision: detail.revision,
        patch: {
          interval: { allDay: false, start: "2026-11-11T15:15:00.000Z", end: "2026-11-11T16:15:00.000Z", timeZone },
        },
      },
      "/notes",
    ),
  );
  expect(read).toHaveBeenCalledWith(
    { type: "resolve-wall-time", day: "2026-11-11", time: "10:15", timeZone },
    undefined,
  );
});

it("navigates and selects the house calendar without submitting or dismissing its parent draft", async () => {
  const user = userEvent.setup();
  const { store } = setup();
  await loaded();
  const title = screen.getByRole<HTMLInputElement>("textbox", { name: "Event title" });
  fireEvent.change(title, { target: { value: "Keep this calendar draft" } });
  const editor = screen.getByRole("dialog", { name: "New event" });
  expect(editor.querySelector('input[type="date"], input[type="time"], select')).toBeNull();
  const initialDay = store.get(calendarEventEditorAtom)?.fields.startDay;
  await user.click(screen.getByRole("button", { name: "Choose start date" }));
  const picker = screen.getByRole("dialog", { name: "Choose start date" });
  const nextMonth = within(picker).getByRole("button", { name: /next month/iu });
  act(() => nextMonth.focus());
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  expect(within(picker).getByText("December 2026")).toBeTruthy();
  expect(store.get(calendarEventEditorAtom)?.fields.startDay).toBe(initialDay);
  const selectedDay = within(picker).getByRole("button", { name: /December 12.*2026/iu });
  act(() => selectedDay.focus());
  await user.keyboard("{Control>}{Enter}{/Control}");
  expect(store.get(calendarEventEditorAtom)?.fields.startDay).toBe(initialDay);
  expect(
    read.mock.calls.some(([request]) => ["resolve-wall-time", "prepare-create", "create"].includes(request.type)),
  ).toBe(false);
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Choose start date" })).toBeNull());
  expect(screen.getByRole("dialog", { name: "New event" })).toBe(editor);
  expect(screen.getByRole("textbox", { name: "Event title" })).toBe(title);
  expect(title.value).toBe("Keep this calendar draft");
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Start date" }).value).toBe("12-12-2026");
  expect(store.get(calendarEventEditorAtom)?.fields.startDay).toBe("2026-12-12");
  await user.click(screen.getByRole("button", { name: "Choose end date" }));
  expect(screen.getByRole("dialog", { name: "Choose end date" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Choose end date" })).toBeNull());
  expect(screen.getByRole("dialog", { name: "New event" })).toBe(editor);
  expect(screen.queryByText("Discard your unsaved changes?")).toBeNull();
  expect(title.value).toBe("Keep this calendar draft");
  expect(
    read.mock.calls.some(([request]) => ["resolve-wall-time", "prepare-create", "create"].includes(request.type)),
  ).toBe(false);
});

it("keeps time-picker choices local until Apply and dismisses only the inner picker", async () => {
  const user = userEvent.setup();
  const { store } = setup(event);
  await loaded();
  const title = screen.getByLabelText<HTMLInputElement>("Event title");
  fireEvent.change(title, { target: { value: "Time picker draft" } });
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "10:17" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "11:17" } });
  const editor = screen.getByRole("dialog", { name: "Event details" });
  const trigger = screen.getByRole("button", { name: "Choose start time" });
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Increase hours" }));
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
  expect(screen.getByRole("dialog", { name: "Event details" })).toBe(editor);
  expect(screen.getByLabelText("Event title")).toBe(title);
  expect(title.value).toBe("Time picker draft");
  expect(screen.getByLabelText<HTMLInputElement>("Start time").value).toBe("10:17");
  expect(screen.queryByText("Discard your unsaved changes?")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Start earlier by 15 minutes" }));
  await user.click(trigger);
  const hours = screen.getByRole("spinbutton", { name: "Hours" });
  await user.clear(hours);
  await user.type(hours, "09");
  const minute = screen.getByRole("spinbutton", { name: "Minutes" });
  await user.clear(minute);
  await user.type(minute, "38");
  fireEvent.keyDown(minute, { key: "Enter", metaKey: true });
  fireEvent.keyDown(minute, { key: "Enter", ctrlKey: true });
  expect(screen.getByLabelText<HTMLInputElement>("Start time").value).toBe("10:17");
  await user.click(screen.getByRole("button", { name: "Apply time" }));
  await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
  expect(screen.getByLabelText<HTMLInputElement>("Start time").value).toBe("09:38");
  expect(store.get(calendarEventEditorAtom)?.fields.timeZone).toBe("UTC");
  expect(title.value).toBe("Time picker draft");
  expect(
    read.mock.calls.some(([request]) =>
      ["resolve-wall-time", "prepare-create", "create", "update"].includes(request.type),
    ),
  ).toBe(false);
});

it.each([
  { label: "Start date", typed: "31112026", displayed: "31-11-2026" },
  { label: "End time", typed: "25:00", displayed: "25:00" },
])("keeps invalid $label text and blocks native writes", async ({ label, typed, displayed }) => {
  const user = userEvent.setup();
  const { store } = setup();
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Preserve invalid draft" } });
  const input = screen.getByRole<HTMLInputElement>("textbox", { name: label });
  await user.clear(input);
  await user.type(input, typed);
  expect(input.value).toBe(displayed);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(true);
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(store.get(calendarEventEditorAtom)?.pending).toBe(false));
  expect(input.value).toBe(displayed);
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Preserve invalid draft");
  expect(
    read.mock.calls.some(([request]) => ["resolve-wall-time", "prepare-create", "create"].includes(request.type)),
  ).toBe(false);
});

it("keeps exact draft values on a definitely not-written conflict and confirms dirty close", async () => {
  read.mockImplementation((request) =>
    request.type === "update"
      ? Promise.resolve({ success: false, error: "Event changed elsewhere.", outcome: "not-written" })
      : defaultRead(request),
  );
  setup(event);
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "My exact draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("changed elsewhere"));
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("My exact draft");
  expect(context.publish).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(screen.getByText("Discard your unsaved changes?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("My exact draft");
});

it("preserves a draft across the originating widget unmount and app-host remount", async () => {
  const { store, content, rerender, unmount } = setup();
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Retained" } });
  rerender(content(false));
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Retained");
  unmount();
  render(
    <Provider store={store}>
      <CalendarEventEditorHost />
    </Provider>,
  );
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Retained");
});

it("keeps a dirty draft and disables all write actions while editing is off", async () => {
  const { store } = setup(event);
  await loaded();
  const title = screen.getByLabelText<HTMLInputElement>("Event title");
  fireEvent.change(title, { target: { value: "Still here" } });
  act(() => store.set(appleCalendarPreferencesAtom, { ...prefs, allowEditing: false }));
  expect(title.disabled).toBe(true);
  expect(title.value).toBe("Still here");
  expect(screen.queryByRole("button", { name: "More event actions" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Save event" })).toBeNull();
  fireEvent.keyDown(title, { key: "Enter", metaKey: true });
  expect(read.mock.calls.some(([r]) => r.type === "update")).toBe(false);
  act(() => store.set(appleCalendarPreferencesAtom, prefs));
  expect(title.disabled).toBe(false);
  expect(title.value).toBe("Still here");
});

it.each([
  ["personal", "Personal"],
  ["shared", "Choose a calendar"],
  ["missing", "Choose a calendar"],
  ["work", "Choose a calendar"],
])("resolves the preferred calendar %s against current visibility and writability", async (preferred, expected) => {
  const pending = deferred<AppleCalendarResponse>();
  read.mockImplementation((r) => (r.type === "calendars" ? pending.promise : defaultRead(r)));
  const { store } = setup();
  await waitFor(() => expect(read).toHaveBeenCalledWith({ type: "calendars" }, undefined));
  act(() =>
    store.set(appleCalendarPreferencesAtom, {
      ...prefs,
      visibleCalendarIds: ["personal", "shared"],
      defaultCalendarId: preferred,
    }),
  );
  await act(async () => pending.resolve(success({ calendars: calendarChoices, defaultCalendarId: "work" })));
  await loaded();
  expect(screen.getByRole("button", { name: "Calendar: " + expected })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "New event" } });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(expected !== "Personal");
});

it("parks a dirty event draft while Apple Calendar is off", async () => {
  const { store } = setup(event);
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Retained while off" } });
  const setCalendarEnabled = (value: boolean) =>
    act(() => {
      window.dispatchEvent(
        new CustomEvent(APP_CONFIG_CHANGED_EVENT, { detail: { key: "appleCalendarEnabled", value } }),
      );
    });

  setCalendarEnabled(false);
  expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
  expect(store.get(calendarEventEditorAtom)?.fields.title).toBe("Retained while off");
  setCalendarEnabled(true);
  expect(screen.queryByRole("dialog", { name: "Event details" })).toBeNull();
  fireEvent.click(screen.getByText("Open editor"));
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Retained while off");
  expect(read.mock.calls.map(([request]) => request.type)).toEqual(["calendars", "detail"]);
});

it("requires an explicit delete confirmation and publishes removal only after native acknowledgement", async () => {
  const pending = deferred<AppleCalendarResponse>();
  read.mockImplementation((request) => (request.type === "delete" ? pending.promise : defaultRead(request)));
  setup(event);
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Unsaved name" } });
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "12-11-2026" } });
  await userEvent.click(screen.getByRole("button", { name: "More event actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete event…" }));
  expect(screen.getByText(/Delete “Planning” from Work on 2026-11-10/u)).toBeTruthy();
  expect(read.mock.calls.some(([request]) => request.type === "delete")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Delete event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      { type: "delete", reference: detail.reference, expectedRevision: detail.revision },
      "/notes",
    ),
  );
  expect(context.publish).not.toHaveBeenCalled();
  await act(async () => pending.resolve(success({ deleted: true })));
  expect(context.publish).toHaveBeenCalledWith("/notes", event.id, undefined);
});

it("does not retry an unknown creation and exposes review of the durable attempt", async () => {
  read.mockImplementation((request) =>
    request.type === "create" ? Promise.reject(new Error("IPC interrupted")) : defaultRead(request),
  );
  setup();
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Uncertain save" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(screen.getByText(/The change may already be saved/u)).toBeTruthy());
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(true);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter", metaKey: true });
  expect(read.mock.calls.filter(([request]) => request.type === "create")).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Review unfinished save" })).toBeTruthy();
});

it("asks for a fold offset, rejects a gap and does not silently normalize wall times", async () => {
  let gap = false;
  read.mockImplementation((request) =>
    request.type === "resolve-wall-time"
      ? Promise.resolve(
          success({
            times: gap
              ? []
              : request.time === "09:00"
                ? ["2026-11-10T08:00:00.000Z", "2026-11-10T09:00:00.000Z"]
                : ["2026-11-10T10:00:00.000Z"],
          }),
        )
      : defaultRead(request),
  );
  setup();
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "DST choice" } });
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:00" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "10:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Start offset: Choose an offset" })).toBeTruthy());
  expect(read.mock.calls.some(([request]) => request.type === "prepare-create")).toBe(false);
  gap = true;
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "02:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("does not exist"));
});

it("rejects saving after a workspace generation change without losing the draft", async () => {
  setup(event);
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Old workspace draft" } });
  context.generation += 1;
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("workspace changed"));
  expect(read.mock.calls.some(([request]) => request.type === "update")).toBe(false);
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Old workspace draft");
});

it("closes clean event views on revoked permission while retaining a dirty draft with saving blocked", async () => {
  const { store } = setup(event);
  await loaded();
  act(() => context.permission?.("denied"));
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("Open editor"));
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Keep my draft" } });
  act(() => context.permission?.("writeOnly"));
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Keep my draft");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>("switch", { name: "All day" }).disabled).toBe(true);
  expect(store.get(calendarEventEditorAtom)?.source?.location).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Recheck access" }));
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(false),
  );
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Keep my draft");
});

it("freezes a chosen fold offset while the captured save is pending", async () => {
  const user = userEvent.setup();
  const pending = deferred<AppleCalendarResponse>();
  let hold = false;
  read.mockImplementation((request) =>
    request.type === "resolve-wall-time"
      ? request.time === "09:00"
        ? hold
          ? pending.promise
          : Promise.resolve(success({ times: ["2026-11-10T08:00:00.000Z", "2026-11-10T09:00:00.000Z"] }))
        : Promise.resolve(success({ times: ["2026-11-10T10:00:00.000Z"] }))
      : defaultRead(request),
  );
  setup();
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Repeated hour" } });
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:00" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "10:00" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await user.click(await screen.findByRole("button", { name: "Start offset: Choose an offset" }));
  const firstOffset = screen.getAllByRole("menuitemradio")[0];
  await user.click(firstOffset);
  const offset = screen.getByRole<HTMLButtonElement>("button", { name: /^Start offset:/u });
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  expect(screen.getByRole("button", { name: /^Start offset:/u })).toBe(offset);
  expect(offset.disabled).toBe(true);
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  expect(offset.disabled).toBe(false);
  expect(offset.textContent).toBe(firstOffset.textContent);
  hold = true;
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: /^Start offset:/u }).disabled).toBe(true);
  await act(async () => pending.resolve(success({ times: ["2026-11-10T08:00:00.000Z", "2026-11-10T09:00:00.000Z"] })));
});

it("does not let an older authorized recheck undo a newer permission revocation", async () => {
  setup(event);
  await loaded();
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Keep draft" } });
  act(() => context.permission?.("denied"));
  const pending = deferred<AppleCalendarResponse>();
  read.mockImplementation((request) => (request.type === "calendars" ? pending.promise : defaultRead(request)));
  fireEvent.click(screen.getByRole("button", { name: "Recheck access" }));
  act(() => context.permission?.("restricted"));
  await act(async () => pending.resolve(await defaultRead({ type: "calendars" })));
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(true);
  expect(screen.getByRole("alert").textContent).toContain("restricted");
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Keep draft");
});

it.each([false, true])(
  "presents clean recurring events as readable details with Close focus, all-day %s",
  async (allDay) => {
    const interval = allDay
      ? { allDay: true as const, startDay: "2026-11-10", endDayExclusive: "2026-11-13" }
      : detail.interval;
    const source = allDay ? { ...event, allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-13" } : event;
    read.mockImplementation(async (request) => {
      if (request.type === "detail")
        return success({
          detail: {
            ...detail,
            event: source,
            interval,
            canEdit: false,
            readOnlyReason: "Recurring events are view-only.",
          },
        });
      return defaultRead(request);
    });
    setup(source);
    await screen.findByText("Recurring events are view-only.");
    const card = screen.getByRole("dialog", { name: "Event details" });
    expect(within(card).getByRole("heading", { name: event.title })).toBeTruthy();
    expect(within(card).getByText("Work")).toBeTruthy();
    expect(within(card).getByText("Office")).toBeTruthy();
    expect(within(card).getByText("Starts")).toBeTruthy();
    expect(within(card).getByText("Ends")).toBeTruthy();
    if (allDay) {
      expect(within(card).getByText("All day")).toBeTruthy();
      expect(within(card).getByText("10-11-2026")).toBeTruthy();
      expect(within(card).getByText("12-11-2026")).toBeTruthy();
    } else {
      expect(within(card).getByText("10-11-2026 · 09:00")).toBeTruthy();
      expect(within(card).getByText("10-11-2026 · 10:00")).toBeTruthy();
    }
    expect(within(card).queryByRole("textbox")).toBeNull();
    expect(within(card).queryByRole("switch")).toBeNull();
    expect(within(card).queryByRole("button", { name: "More event actions" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Save event" })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" })));
    fireEvent.click(screen.getByRole("button", { name: "Open Apple Calendar" }));
    expect(read).toHaveBeenCalledWith({ type: "open-calendar" }, undefined);
    expect(read.mock.calls.some(([request]) => request.type === "update" || request.type === "delete")).toBe(false);
  },
);

it("presents a clean event as readable details while editing is off and restores editing when enabled", async () => {
  const { store } = setup(event);
  await loaded();
  act(() => store.set(appleCalendarPreferencesAtom, { ...prefs, allowEditing: false }));
  expect(screen.queryByRole("textbox", { name: "Event title" })).toBeNull();
  expect(screen.getByRole("heading", { name: event.title })).toBeTruthy();
  expect(screen.getByText("Editing is off in Settings → Integrations.")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" })));
  expect(screen.getByRole("button", { name: "Open Apple Calendar" })).toBeTruthy();
  act(() => store.set(appleCalendarPreferencesAtom, prefs));
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe(event.title);
  expect(screen.getByLabelText<HTMLInputElement>("Event title").disabled).toBe(false);
  expect(read.mock.calls.some(([request]) => request.type === "update")).toBe(false);
});

it("shows the listed interval while details are unavailable and retries in place", async () => {
  const source = {
    ...event,
    start: new Date(2026, 10, 10, 15).toISOString(),
    end: new Date(2026, 10, 10, 16).toISOString(),
  };
  let fail = true;
  read.mockImplementation(async (request) =>
    request.type === "detail" && fail ? { success: false, error: "Detail unavailable" } : defaultRead(request),
  );
  setup(source);
  await screen.findByText("Detail unavailable");
  const startTime = screen.getByLabelText<HTMLInputElement>("Start time");
  expect(startTime.value).toBe("15:00");
  expect(startTime.disabled).toBe(true);
  fail = false;
  fireEvent.click(screen.getByRole("button", { name: "Retry loading event details" }));
  await loaded();
  expect(screen.getByLabelText("Start time")).toBe(startTime);
  expect(startTime.value).toBe("09:00");
});

it("preserves the latest valid duration when moving a partly typed start across midnight", async () => {
  setup(event);
  await loaded();
  const start = screen.getByLabelText("Start time");
  fireEvent.change(start, { target: { value: "" } });
  fireEvent.change(start, { target: { value: "23:30" } });
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("11-11-2026");
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("00:30");
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "00:45" } });
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "10-11-2026" } });
  fireEvent.change(start, { target: { value: "23:35" } });
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("11-11-2026");
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("00:50");
});

it("moves a multi-day all-day event across a month and confirms before discarding the draft", async () => {
  const interval = { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-13" } as const;
  const source = { ...event, ...interval, start: "2026-11-10T00:00:00.000Z", end: "2026-11-13T00:00:00.000Z" };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  const start = screen.getByLabelText("Start date");
  const end = screen.getByLabelText<HTMLInputElement>("End date");
  fireEvent.change(start, { target: { value: "" } });
  fireEvent.change(start, { target: { value: "30-11-2026" } });
  expect(end.value).toBe("02-12-2026");
  fireEvent.change(end, { target: { value: "04-12-2026" } });
  fireEvent.change(start, { target: { value: "01-12-2026" } });
  expect(end.value).toBe("05-12-2026");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Discard your unsaved changes?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(read.mock.calls.some(([request]) => request.type === "update")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Open editor" }));
  await loaded();
  expect(screen.getByLabelText<HTMLInputElement>("Start date").value).toBe("10-11-2026");
});

it("keeps the last all-day span when the typed end precedes the start", async () => {
  setup(event);
  await loaded();
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  const end = screen.getByLabelText<HTMLInputElement>("End date");
  fireEvent.change(end, { target: { value: "12-11-2026" } });
  fireEvent.change(end, { target: { value: "09-11-2026" } });
  expect(end.value).toBe("09-11-2026");
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "27-03-2027" } });
  expect(end.value).toBe("29-03-2027");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: { interval: { allDay: true, startDay: "2027-03-27", endDayExclusive: "2027-03-30" } },
      }),
      "/notes",
    ),
  );
});

it("preserves elapsed duration across a spring clock change in the event's timezone", async () => {
  const source = { ...event, start: "2026-03-28T00:30:00.000Z", end: "2026-03-28T01:30:00.000Z" };
  const interval = { allDay: false as const, start: source.start, end: source.end, timeZone: "Europe/Warsaw" };
  read.mockImplementation(async (request) => {
    if (request.type === "detail") return success({ detail: { ...detail, event: source, interval } });
    if (request.type === "resolve-wall-time") return success({ times: ["2026-03-29T00:30:00.000Z"] });
    return defaultRead(request);
  });
  setup(source);
  await loaded();
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "29-03-2026" } });
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("03:30");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: {
          interval: { ...interval, start: "2026-03-29T00:30:00.000Z", end: "2026-03-29T01:30:00.000Z" },
        },
      }),
      "/notes",
    ),
  );
});

it("recomputes the end from the chosen occurrence of a repeated start hour", async () => {
  const user = userEvent.setup();
  const source = { ...event, start: "2026-10-24T00:30:00.000Z", end: "2026-10-24T01:30:00.000Z" };
  const interval = { allDay: false as const, start: source.start, end: source.end, timeZone: "Europe/Warsaw" };
  const times = ["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"];
  read.mockImplementation(async (request) => {
    if (request.type === "detail") return success({ detail: { ...detail, event: source, interval } });
    if (request.type === "resolve-wall-time") return success({ times });
    return defaultRead(request);
  });
  setup(source);
  await loaded();
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "25-10-2026" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await user.click(await screen.findByRole("button", { name: "Start offset: Choose an offset" }));
  await user.click(screen.getAllByRole("menuitemradio")[0]);
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("02:30");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({ type: "update", patch: { interval: { ...interval, start: times[0], end: times[1] } } }),
      "/notes",
    ),
  );
});

it("returns keyboard focus to the originating row after closing", async () => {
  setup(event);
  await loaded();
  const trigger = screen.getByRole("button", { name: "Open editor", hidden: true });
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it.each([false, true])("focuses the loading card and respects Tab before details arrive (%s)", async (tabToCancel) => {
  const pending = deferred<AppleCalendarResponse>();
  read.mockImplementation((request) => (request.type === "detail" ? pending.promise : defaultRead(request)));
  setup(event);
  const card = await screen.findByRole("dialog", { name: "Event details" });
  await waitFor(() => expect(document.activeElement).toBe(card));
  const cancel = screen.getByRole("button", { name: "Close" });
  if (tabToCancel) {
    await userEvent.setup().tab();
    expect(document.activeElement).toBe(cancel);
  }
  await act(async () => pending.resolve(success({ detail })));
  await loaded();
  expect(document.activeElement).toBe(tabToCancel ? cancel : screen.getByLabelText("Event title"));
});

it("closes on an outside click without blocking or stealing focus from the outside control", async () => {
  const user = userEvent.setup();
  const action = vi.fn();
  const { store } = setup(event);
  render(<button onClick={action}>Outside action</button>);
  await loaded();
  expect(screen.getByRole("dialog", { name: "Event details" })).toBeTruthy();
  expect(document.body.style.pointerEvents).not.toBe("none");
  const outside = screen.getByRole("button", { name: "Outside action" });
  await user.click(outside);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(outside));
  expect(action).toHaveBeenCalledOnce();
  expect(store.get(calendarEventEditorAtom)).toBeNull();
});

it("keeps an exact dirty draft when an outside click asks to discard it", async () => {
  const user = userEvent.setup();
  const { store } = setup(event);
  render(<button>Outside action</button>);
  await loaded();
  const title = screen.getByLabelText<HTMLInputElement>("Event title");
  fireEvent.change(title, { target: { value: "My retained draft" } });
  await user.click(screen.getByRole("button", { name: "Outside action" }));
  expect(screen.getByText("Discard your unsaved changes?")).toBeTruthy();
  expect(screen.getByLabelText("Event title")).toBe(title);
  expect(title.value).toBe("My retained draft");
  expect(store.get(calendarEventEditorAtom)?.open).toBe(true);
  await user.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.queryByText("Discard your unsaved changes?")).toBeNull();
  expect(title.value).toBe("My retained draft");
  expect(read.mock.calls.some(([request]) => ["create", "update", "delete"].includes(request.type))).toBe(false);
});

it("keeps the editor open while choosing a writable calendar or dismissing its nested menu", async () => {
  const user = userEvent.setup();
  read.mockImplementation((request) =>
    request.type === "calendars"
      ? Promise.resolve(success({ calendars: calendarChoices, defaultCalendarId: "work" }))
      : defaultRead(request),
  );
  const { store } = setup();
  await loaded();
  const title = screen.getByLabelText<HTMLInputElement>("Event title");
  fireEvent.change(title, { target: { value: "Calendar draft" } });
  const calendar = screen.getByRole("button", { name: "Calendar: Work" });
  await user.click(calendar);
  expect(screen.getByRole("menu")).toBeTruthy();
  expect(screen.getByRole("menuitemradio", { name: "Work · iCloud" }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("menuitemradio", { name: "Personal · iCloud" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("menuitemradio", { name: "Local · On My Mac" })).toBeTruthy();
  expect(screen.queryByText("Shared · iCloud")).toBeNull();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.getByRole("dialog", { name: "New event" })).toBeTruthy();
  await user.click(calendar);
  act(() => screen.getByRole("menuitemradio", { name: "Personal · iCloud" }).focus());
  await user.keyboard("{Meta>}{Enter}{/Meta}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.getByLabelText("Event title")).toBe(title);
  expect(title.value).toBe("Calendar draft");
  expect(store.get(calendarEventEditorAtom)?.fields.calendarId).toBe("personal");
  expect(store.get(calendarEventEditorAtom)?.open).toBe(true);
  expect(read.mock.calls.some(([request]) => ["prepare-create", "create"].includes(request.type))).toBe(false);
  await waitFor(() => expect(document.activeElement).toBe(calendar));
  expect(screen.getByRole("button", { name: "Calendar: Personal" })).toBe(calendar);
  await user.click(calendar);
  expect(screen.getByRole("menuitemradio", { name: "Personal · iCloud" }).getAttribute("aria-checked")).toBe("true");
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  expect(screen.getByRole("dialog", { name: "New event" })).toBeTruthy();
  expect(title.value).toBe("Calendar draft");
});

it.each(["pending", "unknown"] as const)(
  "hides and reopens an unchanged %s draft on outside dismissal without another creation",
  async (outcome) => {
    const user = userEvent.setup();
    const pending = deferred<AppleCalendarResponse>();
    read.mockImplementation((request) =>
      request.type === "create"
        ? outcome === "pending"
          ? pending.promise
          : Promise.resolve({ success: false, error: "Check Calendar before trying again.", outcome: "unknown" })
        : defaultRead(request),
    );
    const { store } = setup();
    render(<button>Outside action</button>);
    await loaded();
    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Retained save" } });
    await user.click(screen.getByRole("button", { name: "Save event" }));
    await waitFor(() =>
      expect(store.get(calendarEventEditorAtom)?.[outcome === "pending" ? "pending" : "unknown"]).toBe(true),
    );
    const id = store.get(calendarEventEditorAtom)?.id;
    await user.click(screen.getByRole("button", { name: "Outside action" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(store.get(calendarEventEditorAtom)?.open).toBe(false);
    await user.click(screen.getByRole("button", { name: "Open editor" }));
    expect(store.get(calendarEventEditorAtom)?.id).toBe(id);
    expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Retained save");
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: outcome === "pending" ? "Saving…" : "Save event" })
        .disabled,
    ).toBe(true);
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Start time" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Choose start time" }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Choose end time" }).disabled).toBe(true);
    expect(read.mock.calls.filter(([request]) => request.type === "create")).toHaveLength(1);
    if (outcome === "pending") {
      await act(async () => pending.resolve(success({ event })));
      await waitFor(() => expect(store.get(calendarEventEditorAtom)).toBeNull());
    }
  },
);

it("keeps the same popover input after its measured row disappears and returns focus to the selected day", async () => {
  const user = userEvent.setup();
  const store = createStore();
  const content = (launcher = true) => (
    <Provider store={store}>
      <div className="daily-notes-widget-inspector">
        <div className="rdp-selected">
          <button className="rdp-day_button">Selected day</button>
        </div>
      </div>
      {launcher && <Launcher source={event} />}
      <CalendarEventEditorHost />
    </Provider>
  );
  const { rerender } = render(content());
  const trigger = screen.getByRole("button", { name: "Open editor" });
  const rect = new DOMRect(900, 180, 260, 32);
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(rect);
  await user.click(trigger);
  await loaded();
  const title = screen.getByLabelText<HTMLInputElement>("Event title");
  expect(store.get(calendarEventEditorAtom)?.anchorRect).toEqual(rect);
  rerender(content(false));
  expect(trigger.isConnected).toBe(false);
  expect(screen.getByLabelText("Event title")).toBe(title);
  expect(title.value).toBe(event.title);
  expect(store.get(calendarEventEditorAtom)?.anchorRect).toEqual(rect);
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Selected day" })));
});

it("reviews a durable unknown attempt without submitting another creation", async () => {
  const attempt = {
    attemptId: "interrupted",
    state: "unknown",
    createdAt: "2026-11-10T09:00:00.000Z",
    expiresAt: "2026-11-10T09:15:00.000Z",
    input: {
      title: "Interrupted meeting",
      calendarId: "work",
      interval: { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-11" },
    },
  };
  let resolved = false;
  read.mockImplementation((request) => {
    if (request.type === "create-attempts") return Promise.resolve(success({ attempts: resolved ? [] : [attempt] }));
    if (request.type === "resolve-create") {
      resolved = true;
      return Promise.resolve(success());
    }
    return defaultRead(request);
  });
  render(
    <Provider>
      <Launcher />
      <CalendarEventEditorHost />
    </Provider>,
  );
  fireEvent.click(screen.getByText("Recover saves"));
  await waitFor(() => expect(screen.getByText("Interrupted meeting")).toBeTruthy());
  fireEvent.click(screen.getByRole("button", { name: "I reviewed this save" }));
  await waitFor(() => expect(screen.getByText("No unfinished event saves.")).toBeTruthy());
  expect(read.mock.calls.some(([request]) => ["create", "prepare-create"].includes(request.type))).toBe(false);
});

it("retains all-day date-only boundaries and default next-half-hour rollover", () => {
  const now = new Date(2026, 10, 10, 23, 50);
  const fields = newCalendarEventFields(now, now);
  expect(fields.startDay).toBe("2026-11-11");
  expect(fields.startTime).toBe("00:00");
  expect(fields.endTime).toBe("00:30");
  const allDay = fieldsForCalendarDetail({
    ...detail,
    event: { ...event, allDay: true, startDay: "2026-12-31", endDayExclusive: "2027-01-02" },
    interval: { allDay: true, startDay: "2026-12-31", endDayExclusive: "2027-01-02" },
  });
  expect(allDay.startDay).toBe("2026-12-31");
  expect(allDay.endDay).toBe("2027-01-01");
  expect(allDay.startTime).toBe("09:00");
  expect(allDay.endTime).toBe("09:30");
  expect(() =>
    fieldsForCalendarDetail({
      ...detail,
      interval: null,
      canEdit: false,
      reference: { ...detail.reference, displayTimeZone: "GMT+0100" },
    }),
  ).not.toThrow();
});

it("steps the exact timed range by keyboard, adopts an extended end, and disables steps while saving", async () => {
  const user = userEvent.setup();
  const pending = deferred<AppleCalendarResponse>();
  read.mockImplementation((request) => (request.type === "update" ? pending.promise : defaultRead(request)));
  setup(event);
  await loaded();
  const startLater = screen.getByRole("button", { name: "Start later by 15 minutes" });
  startLater.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByLabelText<HTMLInputElement>("Start time").value).toBe("09:15");
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("10:15");
  await user.click(screen.getByRole("button", { name: "End later by 15 minutes" }));
  startLater.focus();
  await user.keyboard(" ");
  expect(screen.getByLabelText<HTMLInputElement>("Start time").value).toBe("09:30");
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("10:45");
  expect(read.mock.calls.some(([request]) => request.type === "resolve-wall-time")).toBe(false);
  await user.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: {
          interval: {
            allDay: false,
            start: "2026-11-10T09:30:17.000Z",
            end: "2026-11-10T10:45:23.000Z",
            timeZone: "UTC",
          },
        },
      }),
      "/notes",
    ),
  );
  for (const button of screen.getAllByRole<HTMLButtonElement>("button", { name: /by 15 minutes$/u }))
    expect(button.disabled).toBe(true);
  await act(async () => pending.resolve(success({ event })));
});

it("moves a single-day all-day range and uses an edited inclusive end date as its new span", async () => {
  const interval = { allDay: true as const, startDay: "2026-11-10", endDayExclusive: "2026-11-11" };
  const source = { ...event, ...interval };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  expect(screen.queryByRole("textbox", { name: "Start time" })).toBeNull();
  expect(screen.getByText("Ends")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Start later by 1 day" }));
  expect(screen.getByLabelText<HTMLInputElement>("Start date").value).toBe("11-11-2026");
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("11-11-2026");
  fireEvent.click(screen.getByRole("button", { name: "End later by 1 day" }));
  fireEvent.click(screen.getByRole("button", { name: "Start earlier by 1 day" }));
  expect(screen.getByLabelText<HTMLInputElement>("Start date").value).toBe("10-11-2026");
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("11-11-2026");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: { interval: { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-12" } },
      }),
      "/notes",
    ),
  );
});

it("keeps an untouched exact start when an end is typed, then retains that new duration through incomplete input", async () => {
  setup(event);
  await loaded();
  const end = screen.getByLabelText("End time");
  fireEvent.change(end, { target: { value: "11:30" } });
  fireEvent.change(end, { target: { value: "" } });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "End later by 15 minutes" }).disabled).toBe(true);
  const start = screen.getByLabelText("Start time");
  fireEvent.change(start, { target: { value: "" } });
  fireEvent.change(start, { target: { value: "23:30" } });
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("11-11-2026");
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("01:59");
  fireEvent.change(start, { target: { value: "23:35" } });
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("02:04");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: {
          interval: {
            allDay: false,
            start: "2026-11-10T23:35:00.000Z",
            end: "2026-11-11T02:04:43.000Z",
            timeZone: "UTC",
          },
        },
      }),
      "/notes",
    ),
  );
});

it("steps across the spring gap by elapsed minutes without writing or normalizing typed wall times", async () => {
  const interval = {
    allDay: false as const,
    start: "2026-03-29T00:45:17.000Z",
    end: "2026-03-29T01:45:23.000Z",
    timeZone: "Europe/Warsaw",
  };
  const source = { ...event, start: interval.start, end: interval.end };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  fireEvent.click(screen.getByRole("button", { name: "Start later by 15 minutes" }));
  expect(screen.getByLabelText<HTMLInputElement>("Start time").value).toBe("03:00");
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("04:00");
  expect(read.mock.calls.some(([request]) => request.type === "resolve-wall-time" || request.type === "update")).toBe(
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: { interval: { ...interval, start: "2026-03-29T01:00:17.000Z", end: "2026-03-29T02:00:23.000Z" } },
      }),
      "/notes",
    ),
  );
});

it("saves a different fold occurrence after four steps return to identical displayed times", async () => {
  const interval = {
    allDay: false as const,
    start: "2026-10-25T00:15:17.000Z",
    end: "2026-10-25T00:45:23.000Z",
    timeZone: "Europe/Warsaw",
  };
  const source = { ...event, start: interval.start, end: interval.end };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  const start = screen.getByLabelText<HTMLInputElement>("Start time");
  const end = screen.getByLabelText<HTMLInputElement>("End time");
  const previous = [start.value, end.value];
  for (let index = 0; index < 4; index++)
    fireEvent.click(screen.getByRole("button", { name: "Start later by 15 minutes" }));
  expect([start.value, end.value]).toEqual(previous);
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Save event" }).disabled).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: { interval: { ...interval, start: "2026-10-25T01:15:17.000Z", end: "2026-10-25T01:45:23.000Z" } },
      }),
      "/notes",
    ),
  );
});

it("keeps an exact derived end inside a fold when that end is subsequently stepped", async () => {
  const interval = {
    allDay: false as const,
    start: "2026-10-24T22:30:00.000Z",
    end: "2026-10-25T00:00:00.000Z",
    timeZone: "Europe/Warsaw",
  };
  const source = { ...event, start: interval.start, end: interval.end };
  read.mockImplementation(async (request) => {
    if (request.type === "detail") return success({ detail: { ...detail, event: source, interval } });
    if (request.type === "resolve-wall-time") return success({ times: ["2026-10-24T23:15:00.000Z"] });
    return defaultRead(request);
  });
  setup(source);
  await loaded();
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "01:15" } });
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("02:45");
  fireEvent.click(screen.getByRole("button", { name: "End later by 15 minutes" }));
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("02:00");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: { interval: { ...interval, start: "2026-10-24T23:15:00.000Z", end: "2026-10-25T01:00:00.000Z" } },
      }),
      "/notes",
    ),
  );
});

it("retains the last valid duration while a typed end is unresolved in a repeated hour", async () => {
  const interval = {
    allDay: false as const,
    start: "2026-10-25T00:00:00.000Z",
    end: "2026-10-25T02:00:00.000Z",
    timeZone: "Europe/Warsaw",
  };
  const source = { ...event, start: interval.start, end: interval.end };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "02:30" } });
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "26-10-2026" } });
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("04:00");
});

it("preserves the untouched native start precision when saving a directly typed end", async () => {
  setup(event);
  await loaded();
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "11:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: { interval: { allDay: false, start: event.start, end: "2026-11-10T11:30:00.000Z", timeZone: "UTC" } },
      }),
      "/notes",
    ),
  );
});

it("uses a newly chosen repeated end occurrence as the duration for subsequent start edits", async () => {
  const user = userEvent.setup();
  const interval = {
    allDay: false as const,
    start: "2026-10-24T23:30:00.000Z",
    end: "2026-10-25T02:30:00.000Z",
    timeZone: "Europe/Warsaw",
  };
  const source = { ...event, start: interval.start, end: interval.end };
  read.mockImplementation(async (request) => {
    if (request.type === "detail") return success({ detail: { ...detail, event: source, interval } });
    if (request.type === "resolve-wall-time")
      return success({ times: ["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"] });
    return defaultRead(request);
  });
  setup(source);
  await loaded();
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "02:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await user.click(await screen.findByRole("button", { name: "End offset: Choose an offset" }));
  await user.click(screen.getAllByRole("menuitemradio")[1]);
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "26-10-2026" } });
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("03:30");
});

it("restores the next-day end visibly when an overnight timed draft returns from one all-day date", async () => {
  const interval = {
    allDay: false as const,
    start: "2026-11-10T09:00:00.000Z",
    end: "2026-11-10T09:45:00.000Z",
    timeZone: "UTC",
  };
  const source = { ...event, start: interval.start, end: interval.end };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "23:45" } });
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("11-11-2026");
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  fireEvent.click(screen.getByRole("button", { name: "End earlier by 1 day" }));
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("10-11-2026");
  fireEvent.click(screen.getByRole("switch", { name: "All day" }));
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("11-11-2026");
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("00:30");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() =>
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "update",
        patch: { interval: { ...interval, start: "2026-11-10T23:45:00.000Z", end: "2026-11-11T00:30:00.000Z" } },
      }),
      "/notes",
    ),
  );
});

it.each([false, true])(
  "recovers the previous valid range after an oversized end and mode changes, all-day %s",
  async (allDay) => {
    const interval = allDay
      ? { allDay: true as const, startDay: "2026-11-10", endDayExclusive: "2026-11-11" }
      : detail.interval!;
    const source = allDay ? { ...event, allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-11" } : event;
    read.mockImplementation(async (request) =>
      request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
    );
    setup(source);
    await loaded();
    const endDate = screen.getByLabelText<HTMLInputElement>("End date");
    fireEvent.change(endDate, { target: { value: "10-11-2028" } });
    expect(endDate.value).toBe("10-11-2028");
    fireEvent.click(screen.getByRole("switch", { name: "All day" }));
    fireEvent.click(screen.getByRole("switch", { name: "All day" }));
    expect(endDate.value).toBe("10-11-2028");
    fireEvent.change(endDate, { target: { value: "" } });
    fireEvent.click(
      screen.getByRole("button", { name: allDay ? "Start later by 1 day" : "Start later by 15 minutes" }),
    );
    expect(endDate.value).toBe(allDay ? "11-11-2026" : "10-11-2026");
    if (!allDay) expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("10:15");
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
    await waitFor(() => expect(read.mock.calls.some(([request]) => request.type === "update")).toBe(true));
    const request = read.mock.calls.map(([request]) => request).find((request) => request.type === "update");
    expect(request?.type === "update" && isAppleCalendarInterval(request.patch.interval)).toBe(true);
  },
);

it("retains a timed duration at the native maximum and ignores a further end step", async () => {
  const interval = {
    allDay: false as const,
    start: "2026-11-10T09:00:00.000Z",
    end: "2026-11-10T09:45:00.000Z",
    timeZone: "UTC",
  };
  const source = { ...event, start: interval.start, end: interval.end };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  const endDate = screen.getByLabelText<HTMLInputElement>("End date");
  fireEvent.change(endDate, { target: { value: "11-11-2027" } });
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "09:00" } });
  fireEvent.click(screen.getByRole("button", { name: "End later by 15 minutes" }));
  expect(screen.getByLabelText<HTMLInputElement>("End time").value).toBe("09:15");
  fireEvent.change(endDate, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Start later by 15 minutes" }));
  expect(endDate.value).toBe("11-11-2027");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(read.mock.calls.some(([request]) => request.type === "update")).toBe(true));
  const request = read.mock.calls.map(([request]) => request).find((request) => request.type === "update");
  const saved = request?.type === "update" && request.patch.interval;
  expect(saved && isAppleCalendarInterval(saved)).toBe(true);
  expect(saved && !saved.allDay && Date.parse(saved.end) - Date.parse(saved.start)).toBe(MAX_CALENDAR_EVENT_MS);
});

it("counts the inclusive end date within the native maximum and ignores a further end day", async () => {
  const interval = { allDay: true as const, startDay: "2026-11-10", endDayExclusive: "2026-11-11" };
  const source = { ...event, ...interval };
  read.mockImplementation(async (request) =>
    request.type === "detail" ? success({ detail: { ...detail, event: source, interval } }) : defaultRead(request),
  );
  setup(source);
  await loaded();
  const endDate = screen.getByLabelText<HTMLInputElement>("End date");
  fireEvent.change(endDate, { target: { value: "10-11-2027" } });
  fireEvent.click(screen.getByRole("button", { name: "End later by 1 day" }));
  expect(endDate.value).toBe("11-11-2027");
  fireEvent.change(endDate, { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Start later by 1 day" }));
  expect(endDate.value).toBe("11-11-2027");
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(read.mock.calls.some(([request]) => request.type === "update")).toBe(true));
  const request = read.mock.calls.map(([request]) => request).find((request) => request.type === "update");
  const saved = request?.type === "update" && request.patch.interval;
  expect(saved && isAppleCalendarInterval(saved)).toBe(true);
  expect(saved && saved.allDay && Date.parse(saved.endDayExclusive) - Date.parse(saved.startDay)).toBe(
    MAX_CALENDAR_EVENT_MS,
  );
});

function RelatedEventOrigin({ label, source }: { label: string; source?: AppleCalendarEvent }) {
  const { openEvent } = useCalendarEventEditor();
  return (
    <button
      aria-haspopup="dialog"
      aria-expanded="false"
      onClick={(click) => openEvent(day, source, click.currentTarget)}
    >
      {label}
    </button>
  );
}

it.each([false, true])(
  "relates only the invoking origin to the live card and restores it on reanchor/close/unmount, existing event %s",
  async (existing) => {
    const source = existing ? event : undefined;
    const store = createStore();
    const view = render(
      <Provider store={store}>
        <RelatedEventOrigin label="Workspace origin" source={source} />
        <RelatedEventOrigin label="Inspector origin" source={source} />
        <CalendarEventEditorHost />
      </Provider>,
    );
    const first = screen.getByRole("button", { name: "Workspace origin" });
    const second = screen.getByRole("button", { name: "Inspector origin" });
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 180, 32));
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(400, 100, 180, 32));
    fireEvent.click(first);
    await loaded();
    const card = screen.getByRole("dialog", { name: existing ? "Event details" : "New event" });
    expect(first.getAttribute("aria-controls")).toBe(card.id);
    expect(document.getElementById(card.id)).toBe(card);
    expect(first.getAttribute("aria-expanded")).toBe("true");
    expect(second.getAttribute("aria-expanded")).toBe("false");
    expect(second.hasAttribute("aria-controls")).toBe(false);
    fireEvent.change(screen.getByLabelText("Event title"), { target: { value: "Keep this draft" } });
    fireEvent.keyDown(card, { key: "Escape" });
    expect(screen.getByText("Discard your unsaved changes?")).toBeTruthy();
    expect(first.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(second);
    expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Keep this draft");
    expect(first.getAttribute("aria-expanded")).toBe("false");
    expect(first.hasAttribute("aria-controls")).toBe(false);
    expect(second.getAttribute("aria-expanded")).toBe("true");
    expect(second.getAttribute("aria-controls")).toBe(card.id);
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(second.getAttribute("aria-expanded")).toBe("false");
    expect(second.hasAttribute("aria-controls")).toBe(false);
    expect(second.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(second);
    await loaded();
    expect(second.getAttribute("aria-expanded")).toBe("true");
    view.unmount();
    expect(second.getAttribute("aria-expanded")).toBe("false");
    expect(second.hasAttribute("aria-controls")).toBe(false);
  },
);

it("keeps a partially visible origin related and clears fully clipped, hidden, offscreen, parked and detached relations", async () => {
  const rendered = setup(event);
  await loaded();
  const trigger = screen.getByRole("button", { name: "Open editor" });
  const parent = trigger.parentElement!;
  let rowBounds = new DOMRect(100, 100, 180, 32);
  let viewportBounds = new DOMRect(0, 0, 400, 120);
  vi.spyOn(trigger, "getBoundingClientRect").mockImplementation(() => rowBounds);
  vi.spyOn(parent, "getBoundingClientRect").mockImplementation(() => viewportBounds);
  act(() => {
    parent.style.overflowY = "auto";
  });
  fireEvent.scroll(parent);
  await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  const title = screen.getByLabelText<HTMLInputElement>("Event title");
  fireEvent.change(title, { target: { value: "Retained related draft" } });
  viewportBounds = new DOMRect(0, 0, 400, 80);
  fireEvent.scroll(parent);
  expect(trigger.hasAttribute("aria-controls")).toBe(false);
  expect(screen.getByLabelText("Event title")).toBe(title);
  viewportBounds = new DOMRect(0, 0, 400, 300);
  fireEvent.scroll(parent);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  act(() => {
    trigger.hidden = true;
  });
  await waitFor(() => expect(trigger.hasAttribute("aria-controls")).toBe(false));
  act(() => {
    trigger.hidden = false;
  });
  await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  rowBounds = new DOMRect(window.innerWidth + 10, 100, 180, 32);
  fireEvent.resize(window);
  expect(trigger.hasAttribute("aria-controls")).toBe(false);
  rowBounds = new DOMRect(100, 100, 180, 32);
  fireEvent.resize(window);
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  act(() => rendered.store.set(appleCalendarEnabledAtom, false));
  expect(trigger.hasAttribute("aria-controls")).toBe(false);
  expect(rendered.store.get(calendarEventEditorAtom)?.fields.title).toBe("Retained related draft");
  act(() => rendered.store.set(appleCalendarEnabledAtom, true));
  fireEvent.click(trigger);
  await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  rendered.rerender(rendered.content(false));
  expect(trigger.isConnected).toBe(false);
  await waitFor(() => expect(trigger.hasAttribute("aria-controls")).toBe(false));
  expect(rendered.store.get(calendarEventEditorAtom)?.trigger).toBe(trigger);
  expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe("Retained related draft");
});

it.each(["known read-only", "editing off"] as const)(
  "keeps %s listing details readable through delayed/failed detail and Retry",
  async (mode) => {
    const pending = deferred<AppleCalendarResponse>();
    const source = { ...event, readOnly: mode === "known read-only" };
    read.mockImplementation((request) => (request.type === "detail" ? pending.promise : defaultRead(request)));
    const { store } = setup(source);
    if (mode === "editing off") {
      await screen.findByRole("dialog", { name: "Event details" });
      act(() => store.set(appleCalendarPreferencesAtom, { ...prefs, allowEditing: false }));
    }
    await screen.findByRole("heading", { name: event.title });
    expect(screen.queryByRole("textbox", { name: "Event title" })).toBeNull();
    expect(screen.getByText("Loading calendar…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save event" })).toBeNull();
    expect(screen.getByRole("button", { name: "Open Apple Calendar" })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" })));
    await act(async () => pending.resolve({ success: false, error: "Detail unavailable" }));
    expect(screen.getByRole("alert").textContent).toBe("Detail unavailable");
    expect(screen.getByRole("heading", { name: event.title })).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    read.mockImplementation(async (request) =>
      request.type === "detail"
        ? success({ detail: { ...detail, event: { ...source, readOnly: false }, canEdit: true } })
        : defaultRead(request),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry loading event details" }));
    if (mode === "editing off") {
      await waitFor(() => expect(store.get(calendarEventEditorAtom)?.loading).toBe(false));
      expect(screen.queryByRole("textbox")).toBeNull();
      act(() => store.set(appleCalendarPreferencesAtom, prefs));
    }
    await loaded();
    expect(screen.getByLabelText<HTMLInputElement>("Event title").value).toBe(event.title);
    expect(read.mock.calls.some(([request]) => request.type === "update" || request.type === "delete")).toBe(false);
  },
);
