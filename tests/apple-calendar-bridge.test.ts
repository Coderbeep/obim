import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { DEFAULT_APPLE_CALENDAR_PREFERENCES } from "../src/shared/config";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  exists: vi.fn(() => true),
  handle: vi.fn(),
  openExternal: vi.fn(),
  openPath: vi.fn(),
  calendarEnabled: true,
  allowEditing: true,
  configChange: undefined as ((keys: string[]) => void) | undefined,
  workspaceGeneration: 0,
  workspacePath: "/notes",
  userData: "",
}));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("node:fs", () => ({ existsSync: mocks.exists }));
vi.mock("electron", () => ({
  app: { isPackaged: false, getAppPath: () => "/obim", getPath: () => mocks.userData },
  shell: { openExternal: mocks.openExternal, openPath: mocks.openPath },
}));
vi.mock("../src/main/trusted-ipc", () => ({ trustedIpcMain: { handle: mocks.handle } }));
vi.mock("../src/main/app-config", () => ({
  default: {
    getConfigValueSync: (key: string) =>
      key === "appleCalendarPreferences"
        ? { ...DEFAULT_APPLE_CALENDAR_PREFERENCES, allowEditing: mocks.allowEditing }
        : mocks.calendarEnabled,
    onConfigChange: (listener: (keys: string[]) => void) => {
      mocks.configChange = listener;
    },
    getWorkspaceGenerationSync: () => mocks.workspaceGeneration,
    getWorkspaceStatusSync: () => ({ status: "ready", path: mocks.workspacePath }),
  },
}));

import { invokeAppleCalendar, registerAppleCalendarIpc } from "../src/main/apple-calendar";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const helperProcess = () =>
  Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
type Helper = ReturnType<typeof helperProcess>;
const finish = (child: Helper, response: unknown) => {
  child.stdout.emit("data", Buffer.from(JSON.stringify(response)));
  child.emit("close", 0);
};
const flush = async () => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};
const setCalendarEnabled = (enabled: boolean) => {
  mocks.calendarEnabled = enabled;
  mocks.configChange?.(["appleCalendarEnabled"]);
};
const range = {
  type: "events" as const,
  start: "2026-11-01T00:00:00.000Z",
  end: "2026-12-01T00:00:00.000Z",
};
const event = {
  id: "occurrence",
  calendarId: "calendar",
  calendarName: "Work",
  color: "#112233",
  title: "Planning",
  start: "2026-11-10T09:00:00.000Z",
  end: "2026-11-10T10:00:00.000Z",
  allDay: false,
  readOnly: true,
  location: "Office",
};
const createInput = {
  calendarId: "calendar",
  title: "Synthetic event",
  interval: { allDay: false, start: event.start, end: event.end, timeZone: "Europe/Warsaw" },
};
const reference = {
  id: "opaque-id",
  calendarId: "calendar",
  sourceId: "source",
  eventIdentifier: "event-id",
  itemIdentifier: "item-id",
  original: event.start,
  lookupStart: event.start,
  displayTimeZone: "Europe/Warsaw",
};
const expectedRevision = "a".repeat(64);

beforeEach(async () => {
  vi.clearAllMocks();
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  mocks.spawn.mockImplementation(helperProcess);
  mocks.exists.mockReturnValue(true);
  mocks.openExternal.mockResolvedValue(undefined);
  mocks.calendarEnabled = true;
  mocks.allowEditing = true;
  mocks.workspaceGeneration = 0;
  mocks.workspacePath = "/notes";
  mocks.userData = await mkdtemp(path.join(tmpdir(), "obim-calendar-bridge-test-"));
});
afterEach(async () => {
  Object.defineProperty(process, "platform", platform);
  vi.useRealTimers();
  await rm(mocks.userData, { recursive: true, force: true });
});

it("does not spawn or open settings on unsupported platforms", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  expect(await invokeAppleCalendar({ type: "connect" })).toEqual({ success: true, status: "unsupported" });
  expect(await invokeAppleCalendar({ type: "open-settings" })).toEqual({ success: true, status: "unsupported" });
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.openExternal).not.toHaveBeenCalled();
});

it("does not access Calendar or open its privacy settings while the integration is off", async () => {
  mocks.calendarEnabled = false;
  for (const request of [
    { type: "status" },
    { type: "connect" },
    { type: "open-settings" },
    { type: "open-calendar" },
    range,
  ]) {
    expect(await invokeAppleCalendar(request)).toMatchObject({
      success: false,
      error: expect.stringContaining("turned off"),
    });
  }
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.openExternal).not.toHaveBeenCalled();
  expect(mocks.openPath).not.toHaveBeenCalled();
});

it("blocks writes in view-only mode and cancels queued writes through an editing off/on cycle", async () => {
  const active = invokeAppleCalendar(range);
  const queued = invokeAppleCalendar({ type: "delete", reference, expectedRevision }, "/notes");
  await flush();
  mocks.allowEditing = false;
  mocks.configChange?.(["appleCalendarPreferences"]);
  for (const request of [
    { type: "prepare-create", input: createInput },
    { type: "create", attemptId: "attempt" },
    { type: "update", reference, expectedRevision, patch: { title: "blocked" } },
    { type: "delete", reference, expectedRevision },
  ]) {
    expect(await invokeAppleCalendar(request, "/notes")).toMatchObject({ success: false, outcome: "not-written" });
  }
  mocks.allowEditing = true;
  mocks.configChange?.(["appleCalendarPreferences"]);
  finish(mocks.spawn.mock.results[0].value, { success: true, status: "authorized", events: [event] });
  expect(await active).toMatchObject({ events: [event] });
  expect(await queued).toMatchObject({ success: false, outcome: "not-written" });
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it.each([false, true])(
  "stops queued Calendar work while preserving the outcome of a dispatched write (re-enabled: %s)",
  async (reenabled) => {
    const update = invokeAppleCalendar(
      { type: "update", reference, expectedRevision, patch: { title: "Planning" } },
      "/notes",
    );
    const read = invokeAppleCalendar(range);
    const deletion = invokeAppleCalendar({ type: "delete", reference, expectedRevision }, "/notes");
    await flush();
    expect(mocks.spawn).toHaveBeenCalledOnce();
    const child = mocks.spawn.mock.results[0].value as Helper;
    expect(child.stdin.end).toHaveBeenCalledOnce();

    setCalendarEnabled(false);
    if (reenabled) setCalendarEnabled(true);
    finish(child, { success: true, status: "authorized", event });
    expect(await update).toEqual({ success: true, status: "authorized", event });
    expect(await read).toMatchObject({ success: false, error: expect.stringContaining("turned off") });
    expect(await deletion).toMatchObject({ success: false, outcome: "not-written" });
    expect(child.kill).not.toHaveBeenCalled();
    expect(mocks.spawn).toHaveBeenCalledOnce();

    if (reenabled) {
      const next = invokeAppleCalendar({ type: "status" });
      await flush();
      expect(mocks.spawn).toHaveBeenCalledTimes(2);
      finish(mocks.spawn.mock.results[1].value, { success: true, status: "authorized" });
      expect(await next).toEqual({ success: true, status: "authorized" });
    }
  },
);

it.each([
  null,
  { type: "create", title: "Never write" },
  { ...range, start: "2026-02-30T00:00:00.000Z" },
  { ...range, end: "2027-01-20T00:00:00.000Z" },
  { ...range, end: range.start },
  { type: "status", requestAccess: true },
  { type: "open-settings", url: "https://example.com" },
])("rejects invalid or mutation requests before native access: %j", async (request) => {
  expect(await invokeAppleCalendar(request)).toMatchObject({ success: false, outcome: "not-written" });
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(mocks.openExternal).not.toHaveBeenCalled();
});

it("classifies an oversized mutation envelope as not written before native access", async () => {
  expect(
    await invokeAppleCalendar(
      { type: "prepare-create", input: { ...createInput, title: "\u0001".repeat(16384) } },
      "/notes",
    ),
  ).toMatchObject({ success: false, error: expect.stringContaining("too large"), outcome: "not-written" });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it.each(["notDetermined", "denied", "restricted", "writeOnly", "authorized"])(
  "returns permission state %s without turning a status read into Connect",
  async (status) => {
    const result = invokeAppleCalendar({ type: "status" });
    await flush();
    const child = mocks.spawn.mock.results[0].value as Helper;
    expect(mocks.spawn).toHaveBeenCalledWith("/obim/out/native/apple-calendar", [], {
      stdio: ["pipe", "pipe", "pipe"],
      shell: false,
    });
    expect(child.stdin.end).toHaveBeenCalledWith(JSON.stringify({ type: "status" }));
    finish(child, { success: true, status });
    expect(await result).toEqual({ success: true, status });
  },
);

it("registers only the trusted IPC boundary and passes explicit Connect unchanged", async () => {
  registerAppleCalendarIpc();
  const registration = mocks.handle.mock.calls.find(([channel]) => channel === "apple-calendar")!;
  expect(registration).toEqual(["apple-calendar", expect.any(Function)]);
  const result = registration[1]({}, { type: "connect" });
  await flush();
  const child = mocks.spawn.mock.results[0].value as Helper;
  expect(child.stdin.end).toHaveBeenCalledWith('{"type":"connect"}');
  finish(child, { success: true, status: "denied" });
  expect(await result).toEqual({ success: true, status: "denied" });
});

it("serializes requests and freezes the requested range before queueing", async () => {
  const first = invokeAppleCalendar({ type: "status" });
  const request = { ...range };
  const second = invokeAppleCalendar(request);
  request.start = "2020-01-01T00:00:00.000Z";
  await flush();
  expect(mocks.spawn).toHaveBeenCalledOnce();
  finish(mocks.spawn.mock.results[0].value, { success: true, status: "authorized" });
  await first;
  await flush();
  const child = mocks.spawn.mock.results[1].value as Helper;
  expect(child.stdin.end).toHaveBeenCalledWith(JSON.stringify(range));
  finish(child, { success: true, status: "authorized", events: [event] });
  expect(await second).toEqual({ success: true, status: "authorized", events: [event] });
});

it.each([
  ["missing events", { success: true, status: "authorized" }],
  ["permission", { success: true, status: "wrong", events: [] }],
  ["instant", { success: true, status: "authorized", events: [{ ...event, start: "2026-11-10" }] }],
  ["color", { success: true, status: "authorized", events: [{ ...event, color: "red" }] }],
  [
    "exclusive end",
    {
      success: true,
      status: "authorized",
      events: [{ ...event, allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-10" }],
    },
  ],
  ["event limit", { success: true, status: "authorized", events: Array.from({ length: 10_001 }, () => event) }],
])("validates native range %s before forwarding it", async (_name, response) => {
  const result = invokeAppleCalendar(range);
  await flush();
  finish(mocks.spawn.mock.results[0].value, response);
  expect(await result).toMatchObject({ success: false, error: expect.stringContaining("invalid response") });
});

it("forwards a normalized one-day all-day event with the following day as its exclusive end", async () => {
  const allDay = {
    ...event,
    allDay: true,
    start: "2026-11-09T23:00:00.000Z",
    end: "2026-11-10T23:00:00.000Z",
    startDay: "2026-11-10",
    endDayExclusive: "2026-11-11",
  };
  const result = invokeAppleCalendar(range);
  await flush();
  finish(mocks.spawn.mock.results[0].value, { success: true, status: "authorized", events: [allDay] });
  expect(await result).toEqual({ success: true, status: "authorized", events: [allDay] });
});

it("opens only the fixed Calendar privacy pane, then reads status without prompting", async () => {
  const result = invokeAppleCalendar({ type: "open-settings" });
  await flush();
  expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars",
  );
  const child = mocks.spawn.mock.results[0].value as Helper;
  expect(child.stdin.end).toHaveBeenCalledWith('{"type":"status"}');
  finish(child, { success: true, status: "denied" });
  expect(await result).toEqual({ success: true, status: "denied" });
});

it("hands off to the system Calendar application and reports launch failures", async () => {
  mocks.openPath.mockResolvedValueOnce("Launch failed");
  expect(await invokeAppleCalendar({ type: "open-calendar" })).toEqual({ success: false, error: "Launch failed" });
  expect(mocks.openPath).toHaveBeenCalledExactlyOnceWith("/System/Applications/Calendar.app");
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it("reports missing helpers and settings failures without starting native access", async () => {
  mocks.exists.mockReturnValue(false);
  expect(await invokeAppleCalendar({ type: "status" })).toMatchObject({
    success: false,
    error: expect.stringContaining("missing"),
  });
  mocks.openExternal.mockRejectedValueOnce(new Error("Settings unavailable"));
  expect(await invokeAppleCalendar({ type: "open-settings" })).toEqual({
    success: false,
    error: "Settings unavailable",
  });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it.each(["stdout", "stderr"])("bounds combined helper %s output and settles once", async (stream) => {
  const result = invokeAppleCalendar({ type: "status" });
  await flush();
  const child = mocks.spawn.mock.results[0].value as Helper;
  child[stream as "stdout" | "stderr"].emit("data", Buffer.alloc(16 * 1024 * 1024 + 1));
  child.emit("close", 1);
  child.stdin.emit("error", new Error("closed"));
  expect(await result).toMatchObject({ success: false, error: expect.stringContaining("too large") });
  expect(child.kill).toHaveBeenCalledOnce();
});

it.each(["error", "stdin", "close"])("recovers its queue after helper %s failure", async (kind) => {
  const result = invokeAppleCalendar({ type: "status" });
  await flush();
  const child = mocks.spawn.mock.results[0].value as Helper;
  if (kind === "stdin") child.stdin.emit("error", new Error("closed"));
  else child.emit(kind, kind === "error" ? new Error("failed") : 1);
  expect(await result).toMatchObject({ success: false });
  const next = invokeAppleCalendar({ type: "status" });
  await flush();
  finish(mocks.spawn.mock.results[1].value, { success: true, status: "authorized" });
  expect(await next).toEqual({ success: true, status: "authorized" });
});

it.each([
  { type: "status", timeout: 30_000 },
  { type: "connect", timeout: 120_000 },
])("bounds $type requests with a $timeout ms timeout", async ({ type, timeout }) => {
  vi.useFakeTimers();
  const result = invokeAppleCalendar({ type });
  await flush();
  const child = mocks.spawn.mock.results[0].value as Helper;
  await vi.advanceTimersByTimeAsync(timeout);
  expect(await result).toMatchObject({ success: false, error: expect.stringContaining("did not respond") });
  expect(child.kill).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("bounds queued requests while allowing the accepted reads to finish", async () => {
  const requests = Array.from({ length: 20 }, () => invokeAppleCalendar({ type: "status" }));
  expect(await invokeAppleCalendar({ type: "status" })).toMatchObject({
    success: false,
    error: expect.stringContaining("busy"),
  });
  for (let index = 0; index < requests.length; index += 1) {
    await flush();
    finish(mocks.spawn.mock.results[index].value, { success: true, status: "authorized" });
    await requests[index];
  }
  expect(mocks.spawn).toHaveBeenCalledTimes(20);
});

it("prepares creations durably and sends only the stored input once for repeated attempt IDs", async () => {
  const prepared = await invokeAppleCalendar({ type: "prepare-create", input: createInput }, "/notes");
  if (!prepared.success || !prepared.attemptId) throw new Error("Expected prepared attempt");
  expect(mocks.spawn).not.toHaveBeenCalled();
  const result = invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes");
  const queuedDuplicate = invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes");
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce());
  const child = mocks.spawn.mock.results[0].value as Helper;
  expect(child.stdin.end).toHaveBeenCalledWith(JSON.stringify({ type: "create", input: createInput }));
  finish(child, { success: true, status: "authorized", event });
  const saved = await result;
  expect(saved).toMatchObject({ success: true, event, attemptId: prepared.attemptId, attemptState: "succeeded" });
  expect(await invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes")).toEqual(saved);
  expect(await queuedDuplicate).toEqual(saved);
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(await invokeAppleCalendar({ type: "create-attempts" })).toMatchObject({
    success: true,
    attempts: [{ state: "succeeded", event }],
  });
});

it("retains an unknown create result after timeout and never blindly retries it", async () => {
  const prepared = await invokeAppleCalendar({ type: "prepare-create", input: createInput }, "/notes");
  if (!prepared.success || !prepared.attemptId) throw new Error("Expected prepared attempt");
  vi.useFakeTimers();
  const spawned = new Promise<Helper>((resolve) =>
    mocks.spawn.mockImplementation(() => {
      const child = helperProcess();
      resolve(child);
      return child;
    }),
  );
  const result = invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes");
  const child = await spawned;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(await result).toMatchObject({ success: false, outcome: "unknown", attemptId: prepared.attemptId });
  expect(child.kill).toHaveBeenCalledOnce();
  expect(await invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes")).toMatchObject({
    success: false,
    outcome: "unknown",
  });
  expect(mocks.spawn).toHaveBeenCalledOnce();
  await invokeAppleCalendar({ type: "resolve-create", attemptId: prepared.attemptId });
  expect(await invokeAppleCalendar({ type: "create-attempts" })).toMatchObject({ success: true, attempts: [] });
  expect(await invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes")).toMatchObject({
    success: false,
    outcome: "unknown",
  });
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it("rejects writes without a current origin workspace and fences A-to-B-to-A queued writes", async () => {
  const deletion = { type: "delete", reference, expectedRevision };
  expect(await invokeAppleCalendar(deletion)).toMatchObject({ success: false, outcome: "not-written" });
  const read = invokeAppleCalendar({ type: "status" });
  const queuedDelete = invokeAppleCalendar(deletion, "/notes");
  mocks.workspaceGeneration += 2;
  await flush();
  finish(mocks.spawn.mock.results[0].value, { success: true, status: "authorized" });
  await read;
  expect(await queuedDelete).toMatchObject({
    success: false,
    outcome: "not-written",
    error: expect.stringContaining("workspace changed"),
  });
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it("does not consume a preparation from another workspace or an earlier A-to-B-to-A generation", async () => {
  const prepared = await invokeAppleCalendar({ type: "prepare-create", input: createInput }, "/notes");
  if (!prepared.success || !prepared.attemptId) throw new Error("Expected prepared attempt");
  mocks.workspacePath = "/other";
  mocks.workspaceGeneration += 1;
  expect(await invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/other")).toMatchObject({
    success: false,
    outcome: "not-written",
  });
  mocks.workspacePath = "/notes";
  mocks.workspaceGeneration += 1;
  expect(await invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes")).toMatchObject({
    success: false,
    outcome: "not-written",
  });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it("finishes receipt handling after an already-dispatched create outlives a workspace switch", async () => {
  const prepared = await invokeAppleCalendar({ type: "prepare-create", input: createInput }, "/notes");
  if (!prepared.success || !prepared.attemptId) throw new Error("Expected prepared attempt");
  const result = invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/notes");
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce());
  mocks.workspacePath = "/other";
  mocks.workspaceGeneration += 1;
  finish(mocks.spawn.mock.results[0].value, { success: true, status: "authorized", event });
  expect(await result).toMatchObject({ success: true, attemptState: "succeeded" });
  expect(await invokeAppleCalendar({ type: "create", attemptId: prepared.attemptId }, "/other")).toMatchObject({
    success: true,
    event,
  });
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it.each(["update", "delete"] as const)(
  "passes fresh references/revisions and reports an uncertain %s exit",
  async (type) => {
    const request = {
      type,
      reference,
      expectedRevision,
      ...(type === "update" ? { patch: { title: "Changed" } } : {}),
    };
    const result = invokeAppleCalendar(request, "/notes");
    await flush();
    const child = mocks.spawn.mock.results[0].value as Helper;
    expect(child.stdin.end).toHaveBeenCalledWith(JSON.stringify(request));
    child.emit("close", 1);
    expect(await result).toMatchObject({ success: false, outcome: "unknown" });
  },
);

it.each(["destination", "calendar"])("verifies a move response on calendar %s", async (calendarId) => {
  const request = { type: "update", reference, expectedRevision, patch: { calendarId: "destination" } };
  const result = invokeAppleCalendar(request, "/notes");
  await flush();
  const child = mocks.spawn.mock.results[0].value as Helper;
  expect(child.stdin.end).toHaveBeenCalledWith(JSON.stringify(request));
  const moved = { ...event, id: "new-occurrence", calendarId };
  finish(child, { success: true, status: "authorized", event: moved });
  if (calendarId === "destination") {
    expect(await result).toEqual({ success: true, status: "authorized", event: moved });
  } else {
    expect(await result).toMatchObject({ success: false, outcome: "unknown" });
  }
});
