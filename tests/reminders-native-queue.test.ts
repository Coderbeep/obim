import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ userData: "", workspace: "/notes-a", spawn: vi.fn(), handle: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: context.spawn }));
vi.mock("node:fs", async (original) => {
  const filesystem = await original<typeof import("node:fs")>();
  return {
    ...filesystem,
    existsSync: (file: import("node:fs").PathLike) =>
      String(file) === "/unused/out/native/apple-reminders" || filesystem.existsSync(file),
  };
});
vi.mock("electron", () => ({
  app: { getPath: () => context.userData, getAppPath: () => "/unused", isPackaged: true },
  shell: {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));
vi.mock("../src/main/app-config", () => ({
  default: {
    getWorkspaceStatusSync: () => ({ status: "ready", path: context.workspace }),
    getWorkspaceGenerationSync: () => 0,
  },
}));
vi.mock("../src/main/trusted-ipc", () => ({ trustedIpcMain: { handle: context.handle } }));
import { invokeAppleReminders } from "../src/main/apple-reminders";
import { assertRemindersRequestScope } from "../src/main/reminders-request-scope";
import { writeRemindersSyncState } from "../src/main/reminders-sync-state";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";
import { emptyRemindersSectionSyncState } from "../src/shared/reminders-section-sync";
import { writeRemindersSectionSyncState } from "../src/main/reminders-section-state";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const resourcesPath = Object.getOwnPropertyDescriptor(process, "resourcesPath");
beforeEach(async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  Object.defineProperty(process, "resourcesPath", { configurable: true, value: "/unused/out/native" });
  context.userData = await mkdtemp(path.join(os.tmpdir(), "obim-reminders-queue-"));
  context.workspace = "/notes-a";
  vi.clearAllMocks();
  const state = {
    ...emptyRemindersSyncState(),
    enabled: true,
    sourceId: "icloud",
    mappings: [{ project: "Work", calendarId: "work" }],
  };
  state.links["12345678-1234-4123-8123-123456789abc"] = {
    path: "Task.md",
    reminderId: "native-task",
    revision: "123",
    base: { calendarId: "work", title: "Task", completed: false },
  };
  await writeRemindersSyncState("/notes-a", state);
});
afterEach(async () => {
  Object.defineProperty(process, "platform", platform);
  if (resourcesPath) Object.defineProperty(process, "resourcesPath", resourcesPath);
  else Reflect.deleteProperty(process, "resourcesPath");
  await rm(context.userData, { recursive: true, force: true });
});

const reminder = { id: "native-task", calendarId: "work", title: "Task", completed: false, revision: "123" };
it.each([
  {
    type: "upsert",
    reminder: { id: "native-task", calendarId: "work", title: "Changed", completed: false },
    expected: reminder,
  },
  { type: "delete", id: "native-task", expected: reminder },
])("a queued $type cannot start after its workspace has changed", async (request) => {
  const child = Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
  context.spawn.mockReturnValue(child);
  const first = invokeAppleReminders({ type: "snapshot", calendarIds: [] });
  await vi.waitFor(() => expect(context.spawn).toHaveBeenCalledOnce());
  const queued = invokeAppleReminders(request, () => assertRemindersRequestScope("/notes-a", request));
  context.workspace = "/notes-b";
  child.stdout.emit("data", Buffer.from(JSON.stringify({ success: true, snapshot: { lists: [], reminders: [] } })));
  child.emit("close", 0);
  expect(await first).toMatchObject({ success: true });
  expect(await queued).toMatchObject({ success: false, error: expect.stringContaining("workspace changed") });
  expect(context.spawn).toHaveBeenCalledOnce();
});

it.each(["workspace switch", "pause"])("a queued section write rechecks its scope after %s", async (change) => {
  await writeRemindersSyncState(context.workspace, { ...emptyRemindersSyncState(), sourceId: "icloud" });
  const state = {
    ...emptyRemindersSectionSyncState(),
    connection: { sourceId: "icloud", calendarId: "test-list" },
    engine: { ...emptyRemindersSyncState(), sourceId: "icloud", enabled: true },
  };
  await writeRemindersSectionSyncState(context.workspace, state);
  const child = Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
  context.spawn.mockReturnValue(child);
  const first = invokeAppleReminders({ type: "snapshot", calendarIds: [] });
  await vi.waitFor(() => expect(context.spawn).toHaveBeenCalledOnce());
  const request = {
    type: "create-section",
    sourceId: "icloud",
    calendarId: "test-list",
    title: "Work",
    expectedSections: [],
    expectedMetadataRevision: "a".repeat(64),
  };
  const queued = invokeAppleReminders(request, () => assertRemindersRequestScope("/notes-a", request));
  if (change === "workspace switch") context.workspace = "/notes-b";
  else
    await writeRemindersSectionSyncState(context.workspace, { ...state, engine: { ...state.engine, enabled: false } });
  child.stdout.emit("data", Buffer.from(JSON.stringify({ success: true, snapshot: { lists: [], reminders: [] } })));
  child.emit("close", 0);
  expect(await first).toMatchObject({ success: true });
  expect(await queued).toMatchObject({
    success: false,
    error: expect.stringContaining(change === "pause" ? "paused" : "workspace changed"),
  });
  expect(context.spawn).toHaveBeenCalledOnce();
});
