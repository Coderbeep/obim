import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type {
  AppleCalendarChangeEvent,
  AppleCalendarEvent,
  AppleCalendarRequest,
  AppleCalendarResponse,
} from "../src/shared/apple-calendar";

const workspace = vi.hoisted(() => ({ path: "/notes", generation: 0 }));
vi.mock("../src/renderer/src/config", () => ({ getWorkspacePath: () => workspace.path }));
vi.mock("../src/renderer/src/store/workspaceTransitionStore", () => ({
  getWorkspaceTransitionGeneration: () => workspace.generation,
}));

import {
  publishAppleCalendarMutation,
  useAppleCalendarEvents,
} from "../src/renderer/src/features/daily-notes/useAppleCalendarEvents";
import { calendarEventRanges } from "../src/renderer/src/features/daily-notes/calendarEvents";

const event: AppleCalendarEvent = {
  id: "event-1",
  title: "Review",
  calendarId: "work",
  calendarName: "Work",
  color: "#4385be",
  start: "2026-11-10T12:00:00.000Z",
  end: "2026-11-10T13:00:00.000Z",
  allDay: false,
  readOnly: true,
  location: "",
};
const day = new Date(2026, 10, 10);
let change: ((event: AppleCalendarChangeEvent) => void) | undefined;
const api = {
  appleCalendar: vi.fn<(request: AppleCalendarRequest) => Promise<AppleCalendarResponse>>(),
  setAppleCalendarWatching: vi.fn<(watching: boolean) => Promise<void>>(),
  onAppleCalendarChanged: vi.fn(),
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const options = { enabled: true, month: day, selectedDate: day };
let workspaceNumber = 0;

beforeEach(() => {
  workspace.path = `/notes-${++workspaceNumber}`;
  workspace.generation = 0;
  change = undefined;
  api.appleCalendar.mockReset();
  api.setAppleCalendarWatching.mockReset().mockResolvedValue();
  api.onAppleCalendarChanged.mockReset().mockImplementation((listener) => {
    change = listener;
    return () => {
      change = undefined;
    };
  });
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events"
      ? { success: true, status: "authorized", events: [event] }
      : { success: true, status: "authorized" },
  );
  window.api = api as unknown as Window["api"];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("coalesces equal reads and refcounts the watcher across visible widgets", async () => {
  const first = renderHook(() => useAppleCalendarEvents(options));
  const second = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(first.result.current.status).toBe("authorized"));
  await waitFor(() => expect(second.result.current.eventsByDate.get("2026-11-10")).toEqual([event]));
  expect(api.appleCalendar.mock.calls.filter(([request]) => request.type === "events")).toHaveLength(1);
  expect(api.onAppleCalendarChanged).toHaveBeenCalledTimes(1);
  expect(api.setAppleCalendarWatching).toHaveBeenCalledWith(true);
  first.unmount();
  expect(api.setAppleCalendarWatching).not.toHaveBeenCalledWith(false);
  second.unmount();
  expect(api.setAppleCalendarWatching).toHaveBeenLastCalledWith(false);
});

it("uses the selected calendar IDs in every range and refreshes after the selection changes", async () => {
  const rendered = renderHook(
    ({ ids }: { ids: string[] }) => useAppleCalendarEvents({ ...options, calendarIds: ids }),
    { initialProps: { ids: ["work"] } },
  );
  await waitFor(() => expect(rendered.result.current.status).toBe("authorized"));
  rendered.rerender({ ids: ["personal"] });
  await waitFor(() =>
    expect(
      api.appleCalendar.mock.calls
        .filter(([r]) => r.type === "events")
        .map(([r]) => r.type === "events" && r.calendarIds),
    ).toEqual([["work"], ["personal"]]),
  );
});

it.each(["notDetermined", "writeOnly"] as const)("explains a Connect request that leaves access %s", async (status) => {
  api.appleCalendar.mockResolvedValue({ success: true, status });
  const { result } = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(result.current.status).toBe(status));
  expect(result.current.error).toBeNull();
  await act(() => result.current.connect());
  expect(result.current.status).toBe(status);
  expect(result.current.isRefreshing).toBe(false);
  expect(result.current.error).toContain("Privacy & Security");
  expect(api.setAppleCalendarWatching).not.toHaveBeenCalled();
  expect(api.appleCalendar.mock.calls.map(([request]) => request.type)).toEqual(["status", "connect"]);
});

it("does not request permission until Connect is explicit", async () => {
  let authorized = false;
  api.appleCalendar.mockImplementation(async (request) => {
    if (request.type === "connect") authorized = true;
    return {
      success: true,
      status: authorized ? "authorized" : "notDetermined",
      ...(request.type === "events" ? { events: [] } : {}),
    };
  });
  const { result } = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(result.current.status).toBe("notDetermined"));
  expect(api.appleCalendar).not.toHaveBeenCalledWith({ type: "connect" });
  expect(api.setAppleCalendarWatching).not.toHaveBeenCalled();
  await act(() => result.current.connect());
  expect(result.current.status).toBe("authorized");
});

it("drops a slow old range after selecting another month", async () => {
  const oldRange = calendarEventRanges(day, day)[0].start;
  const old = deferred<AppleCalendarResponse>();
  const later = { ...event, id: "later", start: "2027-01-10T12:00:00.000Z", end: "2027-01-10T13:00:00.000Z" };
  api.appleCalendar.mockImplementation(async (request) =>
    request.type !== "events"
      ? { success: true, status: "authorized" }
      : request.start === oldRange
        ? old.promise
        : { success: true, status: "authorized", events: [later] },
  );
  const { result, rerender } = renderHook((props) => useAppleCalendarEvents(props), { initialProps: options });
  await waitFor(() => expect(api.appleCalendar.mock.calls.some(([request]) => request.type === "events")).toBe(true));
  rerender({ enabled: true, month: new Date(2027, 0, 10), selectedDate: new Date(2027, 0, 10) });
  await waitFor(() => expect(result.current.eventsByDate.get("2027-01-10")).toEqual([later]));
  await act(async () => {
    old.resolve({ success: true, status: "authorized", events: [event] });
  });
  expect(result.current.eventsByDate.has("2026-11-10")).toBe(false);
});

it("does not get stuck when an unrelated file transition occurs during a read", async () => {
  const pending = deferred<AppleCalendarResponse>();
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events" ? pending.promise : { success: true, status: "authorized" },
  );
  const { result } = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(api.appleCalendar.mock.calls.some(([request]) => request.type === "events")).toBe(true));
  workspace.generation += 1;
  await act(async () => {
    pending.resolve({ success: true, status: "authorized", events: [event] });
  });
  expect(result.current.status).toBe("authorized");
  expect(result.current.isRefreshing).toBe(false);
});

it("catches up when the watcher becomes ready and keeps one watcher", async () => {
  const { result } = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(result.current.status).toBe("authorized"));
  const updated = { ...event, title: "Externally edited" };
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events"
      ? { success: true, status: "authorized", events: [updated] }
      : { success: true, status: "authorized" },
  );
  act(() => change?.({ type: "ready" }));
  await waitFor(() => expect(result.current.eventsByDate.get("2026-11-10")?.[0].title).toBe(updated.title));
  expect(api.onAppleCalendarChanged).toHaveBeenCalledTimes(1);
});

it.each([false, true])("purges events when denial follows another range failure (rejected=%s)", async (rejected) => {
  let failing = false;
  const selected = new Date(2027, 0, 10);
  const monthRange = calendarEventRanges(day, selected)[0].start;
  api.appleCalendar.mockImplementation(async (request) => {
    if (request.type !== "events") return { success: true, status: "authorized" };
    if (!failing) return { success: true, status: "authorized", events: [event] };
    if (request.start === monthRange) {
      if (rejected) throw new Error("IPC disconnected");
      return { success: false, error: "Read failed" };
    }
    return { success: true, status: "denied", events: [] };
  });
  const { result } = renderHook(() => useAppleCalendarEvents({ enabled: true, month: day, selectedDate: selected }));
  await waitFor(() => expect(result.current.eventsByDate.get("2026-11-10")).toEqual([event]));
  failing = true;
  await act(() => result.current.refresh());
  expect(result.current.status).toBe("denied");
  expect(result.current.eventsByDate.size).toBe(0);
  expect(api.setAppleCalendarWatching).toHaveBeenLastCalledWith(false);
});

it("pauses hidden hosts without blanking events and refreshes quietly on reactivation", async () => {
  let visibility: DocumentVisibilityState = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  const { result } = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(result.current.status).toBe("authorized"));
  act(() => {
    visibility = "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(result.current.eventsByDate.get("2026-11-10")).toEqual([event]);
  expect(result.current.status).toBe("authorized");
  expect(api.setAppleCalendarWatching).toHaveBeenLastCalledWith(false);
  const previous = api.appleCalendar.mock.calls.length;
  const resume = deferred<AppleCalendarResponse>();
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events" ? resume.promise : { success: true, status: "authorized" },
  );
  act(() => {
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(result.current.status).toBe("authorized");
  expect(result.current.eventsByDate.get("2026-11-10")).toEqual([event]);
  await waitFor(() => expect(api.appleCalendar.mock.calls.length).toBeGreaterThan(previous));
  await act(async () => resume.resolve({ success: true, status: "authorized", events: [event] }));
  expect(result.current.status).toBe("authorized");
});

it("drops pending data after the host is disabled or the workspace changes", async () => {
  const pending = deferred<AppleCalendarResponse>();
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events" ? pending.promise : { success: true, status: "authorized" },
  );
  const { result, rerender } = renderHook((props) => useAppleCalendarEvents(props), { initialProps: options });
  await waitFor(() => expect(api.appleCalendar.mock.calls.some(([request]) => request.type === "events")).toBe(true));
  workspace.path = "/other";
  rerender({ ...options, enabled: false });
  await act(async () => {
    pending.resolve({ success: true, status: "authorized", events: [event] });
  });
  expect(result.current.eventsByDate.size).toBe(0);
  expect(result.current.isRefreshing).toBe(false);
});

it("retains the loaded snapshot through host disable/re-enable and a true remount", async () => {
  const first = renderHook((props) => useAppleCalendarEvents(props), { initialProps: options });
  await waitFor(() => expect(first.result.current.eventsByDate.get("2026-11-10")).toEqual([event]));
  first.rerender({ ...options, enabled: false });
  expect(first.result.current.status).toBe("authorized");
  expect(first.result.current.eventsByDate.get("2026-11-10")).toEqual([event]);
  first.rerender(options);
  expect(first.result.current.status).toBe("authorized");
  expect(first.result.current.eventsByDate.get("2026-11-10")).toEqual([event]);
  await waitFor(() => expect(first.result.current.isRefreshing).toBe(false));
  first.unmount();
  const pending = deferred<AppleCalendarResponse>();
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events" ? pending.promise : { success: true, status: "authorized" },
  );
  const second = renderHook(() => useAppleCalendarEvents(options));
  expect(second.result.current.status).toBe("authorized");
  expect(second.result.current.eventsByDate.get("2026-11-10")).toEqual([event]);
  await act(async () => pending.resolve({ success: true, status: "authorized", events: [event] }));
});

it("clears Calendar data and stops watching when the integration is disabled", async () => {
  const preferences = { ...options, integrationEnabled: true };
  const first = renderHook((props) => useAppleCalendarEvents(props), { initialProps: preferences });
  await waitFor(() => expect(first.result.current.eventsByDate.get("2026-11-10")).toEqual([event]));
  first.rerender({ ...preferences, integrationEnabled: false });
  expect(first.result.current.eventsByDate.size).toBe(0);
  expect(api.setAppleCalendarWatching).toHaveBeenLastCalledWith(false);
  const requests = api.appleCalendar.mock.calls.length;
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await first.result.current.refresh();
  });
  expect(api.appleCalendar.mock.calls).toHaveLength(requests);
  first.unmount();

  const updated = { ...event, id: "fresh", title: "Fresh event" };
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events"
      ? { success: true, status: "authorized", events: [updated] }
      : { success: true, status: "authorized" },
  );
  const resumed = renderHook(() => useAppleCalendarEvents(preferences));
  expect(resumed.result.current.eventsByDate.size).toBe(0);
  await waitFor(() => expect(resumed.result.current.eventsByDate.get("2026-11-10")).toEqual([updated]));
  expect(api.setAppleCalendarWatching).toHaveBeenLastCalledWith(true);
});

it("does not request events when an outstanding status read resolves after disabling the integration", async () => {
  const pendingStatus = deferred<AppleCalendarResponse>();
  api.appleCalendar.mockReturnValue(pendingStatus.promise);
  const preferences = { ...options, integrationEnabled: true };
  const { result, rerender } = renderHook((props) => useAppleCalendarEvents(props), { initialProps: preferences });
  expect(api.appleCalendar).toHaveBeenCalledExactlyOnceWith({ type: "status" });
  rerender({ ...preferences, integrationEnabled: false });
  await act(async () => pendingStatus.resolve({ success: true, status: "authorized" }));
  expect(api.appleCalendar).toHaveBeenCalledExactlyOnceWith({ type: "status" });
  expect(api.setAppleCalendarWatching).not.toHaveBeenCalled();
  expect(result.current.eventsByDate.size).toBe(0);
});

it("still clears retained data and the remount snapshot when permission is revoked", async () => {
  const first = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(first.result.current.status).toBe("authorized"));
  api.appleCalendar.mockResolvedValue({ success: true, status: "denied" });
  await act(() => first.result.current.refresh());
  expect(first.result.current.status).toBe("denied");
  expect(first.result.current.eventsByDate.size).toBe(0);
  first.unmount();
  const second = renderHook(() => useAppleCalendarEvents(options));
  expect(second.result.current.eventsByDate.size).toBe(0);
  await waitFor(() => expect(second.result.current.status).toBe("denied"));
});

it("clears paused widgets too when another widget observes permission loss", async () => {
  const first = renderHook(() => useAppleCalendarEvents(options));
  const second = renderHook((props) => useAppleCalendarEvents(props), { initialProps: options });
  await waitFor(() => expect(second.result.current.eventsByDate.get("2026-11-10")).toEqual([event]));
  second.rerender({ ...options, enabled: false });
  api.appleCalendar.mockResolvedValue({ success: true, status: "denied" });
  await act(() => first.result.current.refresh());
  expect(second.result.current.status).toBe("denied");
  expect(second.result.current.eventsByDate.size).toBe(0);
  api.appleCalendar.mockRejectedValue(new Error("Recheck unavailable"));
  second.rerender(options);
  await waitFor(() => expect(second.result.current.error).toBe("Recheck unavailable"));
  expect(second.result.current.eventsByDate.size).toBe(0);
});

it("does not republish an in-flight authorized read after another widget observes denial", async () => {
  const pending = deferred<AppleCalendarResponse>();
  const future = new Date(2027, 0, 10);
  const futureStart = calendarEventRanges(future, future)[0].start;
  api.appleCalendar.mockImplementation(async (request) =>
    request.type !== "events"
      ? { success: true, status: "authorized" }
      : request.start === futureStart
        ? pending.promise
        : { success: true, status: "denied", events: [] },
  );
  const second = renderHook(() => useAppleCalendarEvents({ ...options, month: future, selectedDate: future }));
  await waitFor(() => expect(api.appleCalendar).toHaveBeenCalledWith(expect.objectContaining({ start: futureStart })));
  const first = renderHook(() => useAppleCalendarEvents(options));
  await waitFor(() => expect(first.result.current.status).toBe("denied"));
  await act(async () => pending.resolve({ success: true, status: "authorized", events: [event] }));
  expect(second.result.current.status).toBe("denied");
  expect(second.result.current.eventsByDate.size).toBe(0);
});

it("publishes a confirmed mutation to visible, paused and remounted views before quiet revalidation", async () => {
  const first = renderHook(() => useAppleCalendarEvents(options));
  const second = renderHook((props) => useAppleCalendarEvents(props), { initialProps: options });
  await waitFor(() => expect(second.result.current.eventsByDate.get("2026-11-10")).toEqual([event]));
  second.rerender({ ...options, enabled: false });
  const pending = deferred<AppleCalendarResponse>();
  api.appleCalendar.mockImplementation(async (request) =>
    request.type === "events" ? pending.promise : { success: true, status: "authorized" },
  );
  const updated = { ...event, id: "updated-native-id", title: "Saved edit" };
  act(() => publishAppleCalendarMutation(workspace.path, event.id, updated));
  expect(first.result.current.eventsByDate.get("2026-11-10")).toEqual([updated]);
  expect(second.result.current.eventsByDate.get("2026-11-10")).toEqual([updated]);
  first.unmount();
  second.unmount();
  const restored = renderHook(() => useAppleCalendarEvents(options));
  expect(restored.result.current.eventsByDate.get("2026-11-10")).toEqual([updated]);
  await act(async () => pending.resolve({ success: false, error: "Refresh unavailable" }));
  await waitFor(() => expect(restored.result.current.error).toBe("Refresh unavailable"));
  expect(restored.result.current.status).toBe("authorized");
  expect(restored.result.current.eventsByDate.get("2026-11-10")).toEqual([updated]);
});
