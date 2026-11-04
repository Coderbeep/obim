import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { isAppleRemindersRequest, isAppleRemindersResponse } from "../src/shared/apple-reminders";
import { migrateRemindersSyncState, validateRemindersSyncFields } from "../src/shared/reminders-sync";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  existsSync: vi.fn(() => true),
  handle: vi.fn(),
  scope: vi.fn(),
  workspaceGeneration: 0,
}));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("node:fs", () => ({ existsSync: mocks.existsSync }));
vi.mock("electron", () => ({ app: { isPackaged: false, getAppPath: () => "/obim" } }));
vi.mock("../src/main/trusted-ipc", () => ({ trustedIpcMain: { handle: mocks.handle } }));
vi.mock("../src/main/app-config", () => ({
  default: { getWorkspaceGenerationSync: () => mocks.workspaceGeneration },
}));
vi.mock("../src/main/reminders-request-scope", () => ({ assertRemindersRequestScope: mocks.scope }));
import { invokeAppleReminders, registerAppleRemindersIpc } from "../src/main/apple-reminders";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
afterEach(() => Object.defineProperty(process, "platform", platform));
beforeEach(() => {
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  vi.clearAllMocks();
  mocks.existsSync.mockReturnValue(true);
  mocks.workspaceGeneration = 0;
});

it("keeps unsupported platforms away from the native helper", async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  expect(await invokeAppleReminders({ type: "snapshot", calendarIds: [] })).toMatchObject({ success: false });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

const helperProcess = () =>
  Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
const finishSnapshot = (child: ReturnType<typeof helperProcess>) => {
  child.stdout.emit("data", Buffer.from(JSON.stringify({ success: true, snapshot: { lists: [], reminders: [] } })));
  child.emit("close", 0);
};

const reminder = {
  calendarId: "calendar-id",
  title: "Call Anna",
  dueDate: "2026-11-03",
  priority: "high",
  completed: false,
};

it("accepts the supported native reminder operations", () => {
  expect(isAppleRemindersRequest({ type: "snapshot", calendarIds: [], requestAccess: true })).toBe(true);
  expect(isAppleRemindersRequest({ type: "snapshot", calendarIds: ["calendar-id"] })).toBe(true);
  expect(isAppleRemindersRequest({ type: "snapshot", calendarIds: [], includeReadOnlyLists: true })).toBe(true);
  expect(isAppleRemindersRequest({ type: "create-list", title: "Research" })).toBe(true);
  expect(isAppleRemindersRequest({ type: "create-list", title: "Research", sourceId: "icloud" })).toBe(true);
  expect(isAppleRemindersRequest({ type: "rename-list", id: "list-id", title: "Research", expectedTitle: "Old" })).toBe(
    true,
  );
  expect(isAppleRemindersRequest({ type: "upsert", reminder })).toBe(true);
  const expected = { ...reminder, id: "reminder-id", revision: "1234" };
  expect(isAppleRemindersRequest({ type: "delete", id: "reminder-id", expected })).toBe(true);
  expect(
    isAppleRemindersRequest({
      type: "delete-list",
      id: "calendar-id",
      sourceId: "icloud",
      expectedTitle: "Research",
      expectedReminders: [expected],
    }),
  ).toBe(true);
  expect(
    isAppleRemindersRequest({
      type: "delete-list",
      id: "calendar-id",
      sourceId: "icloud",
      expectedTitle: "Research",
      expectedReminders: [],
    }),
  ).toBe(true);
  expect(isAppleRemindersRequest({ type: "remove-legacy-marker", id: "reminder-id", expected })).toBe(true);
  expect(isAppleRemindersRequest({ type: "upsert", reminder: { ...reminder, id: "reminder-id" }, expected })).toBe(
    true,
  );
});

it.each(["", "Line one\r\n\t- [ ] Zażółć 📝  \n", "Long note\n".repeat(1000)])(
  "preserves explicit textual notes in native writes, reads and baselines",
  (notes) => {
    const expected = { ...reminder, id: "reminder-id", revision: "1", notes };
    expect(isAppleRemindersRequest({ type: "upsert", reminder: { ...reminder, notes } })).toBe(true);
    expect(
      isAppleRemindersRequest({ type: "upsert", reminder: { ...reminder, id: expected.id, notes }, expected }),
    ).toBe(true);
    expect(isAppleRemindersResponse({ success: true, reminder: expected })).toBe(true);
    expect(validateRemindersSyncFields({ ...reminder, notes })).toBe(true);
  },
);

it.each([null, 42, [], {}, "Bad\0note"])("rejects invalid notes without treating them as empty: %j", (notes) => {
  expect(isAppleRemindersRequest({ type: "upsert", reminder: { ...reminder, notes } })).toBe(false);
  expect(isAppleRemindersResponse({ success: true, reminder: { ...reminder, id: "r", notes } })).toBe(false);
  expect(validateRemindersSyncFields({ ...reminder, notes })).toBe(false);
});

it("retains missing versus explicitly empty notes through old checkpoint migration", () => {
  const id = "7d946bcd-a8f3-41d0-933f-af87d5bc9213";
  const old = {
    version: 2,
    enabled: false,
    mappings: [],
    links: { [id]: { path: "Task.md", reminderId: "r", base: { ...reminder } } },
  };
  expect(migrateRemindersSyncState(old).links[id].base).not.toHaveProperty("notes");
  const withNotes = { ...old, links: { [id]: { ...old.links[id], base: { ...reminder, notes: "" } } } };
  expect(migrateRemindersSyncState(withNotes).links[id].base).toHaveProperty("notes", "");
});

it("rejects notes larger than the existing IPC request limit before native access rather than truncating them", async () => {
  const request = { type: "upsert", reminder: { ...reminder, notes: "é".repeat(1024 * 1024) } };
  expect(isAppleRemindersRequest(request)).toBe(true);
  expect(await invokeAppleReminders(request)).toMatchObject({
    success: false,
    error: expect.stringContaining("too large"),
  });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it.each([
  null,
  { type: "snapshot", calendarIds: "all" },
  { type: "snapshot", calendarIds: [""] },
  { type: "snapshot", calendarIds: [], requestAccess: "yes" },
  { type: "snapshot", calendarIds: [], includeReadOnlyLists: "yes" },
  { type: "snapshot", calendarIds: Array(501).fill("calendar-id") },
  { type: "create-list", title: "   " },
  { type: "create-list", title: "\0Private" },
  { type: "create-list", title: "Research", sourceId: "" },
  { type: "rename-list", id: "list-id", title: "Research" },
  { type: "rename-list", id: "list-id", title: "Research", expectedTitle: "" },
  { type: "delete", id: "reminder-id", syncId: "not-a-uuid" },
  { type: "delete", id: "reminder-id" },
  { type: "delete", id: "reminder-id", expected: { ...reminder, id: "reminder-id" } },
  { type: "delete-list", id: "calendar-id", sourceId: "icloud", expectedTitle: "Research" },
  {
    type: "delete-list",
    id: "calendar-id",
    sourceId: "icloud",
    expectedTitle: "Research",
    expectedReminders: [{ ...reminder, id: "reminder-id" }],
  },
  {
    type: "delete-list",
    id: "another-calendar",
    sourceId: "icloud",
    expectedTitle: "Research",
    expectedReminders: [{ ...reminder, id: "reminder-id", revision: "1234" }],
  },
  {
    type: "delete-list",
    id: "calendar-id",
    sourceId: "icloud",
    expectedTitle: "Research",
    expectedReminders: Array(2).fill({ ...reminder, id: "reminder-id", revision: "1234" }),
  },
  { type: "remove-legacy-marker", id: "reminder-id" },
  { type: "upsert", reminder: { ...reminder, id: "reminder-id" } },
  { type: "upsert", reminder, expected: { ...reminder, id: "reminder-id" } },
  ...[
    { syncId: "not-a-uuid" },
    { syncId: "f53ccb87-e037-4f8f-a327-322e3c275d38" },
    { legacySyncId: "f53ccb87-e037-4f8f-a327-322e3c275d38" },
    { updatedAt: "2026-11-03T09:15:30.125Z" },
    { revision: "1234" },
    { dueDate: "2026-02-30" },
    { dueDate: "0000-01-01" },
    { dueDate: "2026-11-3" },
    { calendarId: "bad\nidentifier" },
    { priority: "urgent" },
    { priority: { toString: () => "high" } },
    { completed: 1 },
    { title: "" },
  ].map((patch) => ({ type: "upsert", reminder: { ...reminder, ...patch } })),
])("rejects malformed native access requests: %j", (request) => {
  expect(isAppleRemindersRequest(request)).toBe(false);
});

it("validates helper output before forwarding it to the renderer", () => {
  const nativeReminder = { ...reminder, id: "reminder-id", externalId: "apple-server-id" };
  expect(isAppleRemindersResponse({ success: true, reminder: nativeReminder })).toBe(true);
  expect(isAppleRemindersResponse({ success: true, snapshot: { lists: [], reminders: [nativeReminder] } })).toBe(true);
  expect(isAppleRemindersResponse({ success: false, error: "Permission denied" })).toBe(true);
  expect(
    isAppleRemindersResponse({
      success: true,
      reminder: { ...nativeReminder, legacySyncId: "f53ccb87-e037-4f8f-a327-322e3c275d38" },
    }),
  ).toBe(true);
  expect(
    isAppleRemindersResponse({
      success: true,
      reminder: { ...nativeReminder, syncId: "f53ccb87-e037-4f8f-a327-322e3c275d38" },
    }),
  ).toBe(false);
  expect(isAppleRemindersResponse({ success: true, reminder: { ...nativeReminder, completed: "yes" } })).toBe(false);
  expect(isAppleRemindersResponse({ success: true, snapshot: { lists: [], reminders: null } })).toBe(false);
  expect(isAppleRemindersResponse({ success: true, list: { id: "x", title: "x" } })).toBe(false);
});

it("keeps identity out of Apple fields and confines marker removal to its explicit migration command", async () => {
  const source = await readFile("native/apple-reminders.swift", "utf8");
  const upsert = source.split('case "upsert":')[1].split('case "delete":')[0];
  expect(upsert).not.toMatch(/reminder\.url\s*=/u);
  expect(upsert).toContain("if let notes = write.notes, !notesMatch(notes, reminder.notes)");
  expect(upsert).toContain("reminder.notes = notes.isEmpty ? nil : notes");
  expect(upsert).not.toContain("obim-task:");
  expect(source).not.toContain("pairedNotes");
  expect(source).not.toMatch(/reminder\.creationDate\s*=/u);
  expect(source).toContain('case "remove-legacy-marker":');
  expect(source).toContain("let cleaned = try removingLegacyMarkers(reminder.notes)");
  expect(source).toContain("reminder.notes = cleaned");
  expect(source).toContain("guard matches.count == 1");
  expect(source).not.toContain('notes.replacingOccurrences(of: markerPattern, with: ""');
  expect(source).toContain("try validateListRename(currentTitle: calendar.title, expectedTitle: expectedTitle)");
});

it("accepts immutable Apple creation timestamps for reads and expected snapshots, never for writes", () => {
  const expected = { ...reminder, id: "reminder-id", createdAt: "2026-11-03T09:15:30.125Z" };
  expect(isAppleRemindersResponse({ success: true, reminder: expected })).toBe(true);
  expect(isAppleRemindersRequest({ type: "upsert", reminder: { ...reminder, id: expected.id }, expected })).toBe(true);
  expect(isAppleRemindersRequest({ type: "upsert", reminder: expected, expected })).toBe(false);
  for (const createdAt of ["2026-02-30T09:15:30.125Z", "2026-11-03T09:15:30Z", "2026-11-03T09:15:30.125+01:00"]) {
    expect(isAppleRemindersResponse({ success: true, reminder: { ...expected, createdAt } })).toBe(false);
  }
});

it("keeps exact Apple revisions read-only and requires them for destructive requests", () => {
  const expected = {
    ...reminder,
    id: "reminder-id",
    updatedAt: "2026-11-03T09:15:30.125Z",
    revision: "18446744073709551615",
  };
  expect(isAppleRemindersResponse({ success: true, reminder: expected })).toBe(true);
  expect(isAppleRemindersRequest({ type: "delete", id: expected.id, expected })).toBe(true);
  expect(isAppleRemindersRequest({ type: "upsert", reminder: { ...reminder, id: expected.id }, expected })).toBe(true);
  expect(isAppleRemindersRequest({ type: "upsert", reminder: expected, expected })).toBe(false);
  for (const revision of ["", "-1", "1.2", "01", "18446744073709551616", "1e3"]) {
    expect(isAppleRemindersResponse({ success: true, reminder: { ...expected, revision } })).toBe(false);
    expect(isAppleRemindersRequest({ type: "delete", id: expected.id, expected: { ...expected, revision } })).toBe(
      false,
    );
  }
});

it("exposes read-only list availability and account catalogs without treating them as writable", () => {
  const list = { id: "calendar-id", title: "Research", sourceId: "icloud", sourceTitle: "iCloud", writable: false };
  expect(
    isAppleRemindersResponse({
      success: true,
      snapshot: { lists: [list], reminders: [], sources: [{ id: "icloud", title: "iCloud" }] },
    }),
  ).toBe(true);
  expect(isAppleRemindersResponse({ success: true, list: { ...list, writable: "yes" } })).toBe(false);
  expect(isAppleRemindersResponse({ success: true, snapshot: { lists: [], reminders: [], sources: [{}] } })).toBe(
    false,
  );
});

it("registers only the trusted IPC boundary and rejects invalid requests without starting the helper", async () => {
  registerAppleRemindersIpc();
  expect(mocks.handle).toHaveBeenCalledWith("apple-reminders", expect.any(Function));
  expect(await invokeAppleReminders({ type: "delete", id: "x" })).toMatchObject({ success: false });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it("captures the workspace generation at IPC entry before any asynchronous module or queue work", async () => {
  registerAppleRemindersIpc();
  const registration = mocks.handle.mock.calls.find(([channel]) => channel === "apple-reminders")!;
  const handler = registration[1] as (event: unknown, request: unknown, workspace: string) => Promise<unknown>;
  const result = handler(
    {},
    {
      type: "create-section",
      sourceId: "icloud",
      calendarId: "fixture-list",
      title: "Fixture project",
      expectedSections: [],
      expectedMetadataRevision: "a".repeat(64),
    },
    "/fixture-workspace",
  );
  mocks.workspaceGeneration += 2;
  expect(await result).toMatchObject({
    success: false,
    error: expect.stringContaining("workspace changed while this Reminders operation was queued"),
  });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it.each([
  { type: "create-list", title: "Personal", sourceId: "icloud" },
  { type: "rename-list", id: "calendar-id", title: "Changed", expectedTitle: "Personal" },
  { type: "delete-list", id: "calendar-id", sourceId: "icloud", expectedTitle: "Personal", expectedReminders: [] },
  { type: "upsert", reminder },
  { type: "delete", id: "reminder-id", expected: { ...reminder, id: "reminder-id", revision: "1" } },
  { type: "remove-legacy-marker", id: "reminder-id", expected: { ...reminder, id: "reminder-id" } },
])("development never launches the native helper for legacy $type writes", async (request) => {
  expect(await invokeAppleReminders(request)).toMatchObject({
    success: false,
    error: expect.stringContaining("Legacy account writes are disabled"),
  });
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it("serializes native operations and captures requests before their caller can change them", async () => {
  const first = helperProcess();
  const second = helperProcess();
  mocks.spawn.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const request = { type: "snapshot", calendarIds: ["original"] };
  const firstResult = invokeAppleReminders(request);
  const secondResult = invokeAppleReminders({ type: "snapshot", calendarIds: [] });
  request.calendarIds.push("changed-after-validation");
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(1));
  expect(JSON.parse(first.stdin.end.mock.calls[0][0])).toEqual({ type: "snapshot", calendarIds: ["original"] });
  expect(mocks.spawn).toHaveBeenCalledWith(
    "/obim/out/native/apple-reminders",
    [],
    expect.objectContaining({ shell: false }),
  );
  finishSnapshot(first);
  expect(await firstResult).toMatchObject({ success: true });
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(2));
  finishSnapshot(second);
  expect(await secondResult).toMatchObject({ success: true });
});

it("kills a helper whose input pipe fails and allows subsequent syncs", async () => {
  const child = helperProcess();
  mocks.spawn.mockReturnValueOnce(child);
  const result = invokeAppleReminders({ type: "snapshot", calendarIds: [] });
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(1));
  child.stdin.emit("error", new Error("EPIPE"));
  expect(await result).toMatchObject({ success: false, error: expect.stringContaining("could not be sent") });
  expect(child.kill).toHaveBeenCalledWith("SIGKILL");
});

it("rejects malformed or oversized helper responses", async () => {
  const malformed = helperProcess();
  mocks.spawn.mockReturnValueOnce(malformed);
  const result = invokeAppleReminders({ type: "snapshot", calendarIds: [] });
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(1));
  malformed.stdout.emit("data", Buffer.from('{"success":true}'));
  malformed.emit("close", 0);
  expect(await result).toMatchObject({ success: false, error: expect.stringContaining("invalid response") });

  const oversized = helperProcess();
  mocks.spawn.mockReturnValueOnce(oversized);
  const oversizedResult = invokeAppleReminders({ type: "snapshot", calendarIds: [] });
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(2));
  oversized.stdout.emit("data", Buffer.alloc(16 * 1024 * 1024 + 1));
  expect(await oversizedResult).toMatchObject({ success: false, error: expect.stringContaining("too large") });
  expect(oversized.kill).toHaveBeenCalledWith("SIGKILL");
});

it("never accepts a successful section operation without its complete metadata readback", async () => {
  const child = helperProcess();
  mocks.spawn.mockReturnValueOnce(child);
  const result = invokeAppleReminders({ type: "section-snapshot", sourceId: "icloud", calendarId: "test-list" });
  await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledTimes(1));
  child.stdout.emit("data", Buffer.from(JSON.stringify({ success: true })));
  child.emit("close", 0);
  expect(await result).toMatchObject({ success: false, error: expect.stringContaining("invalid response") });
});
