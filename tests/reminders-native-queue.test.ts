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
  app: { getPath: () => context.userData, getAppPath: () => "/unused", isPackaged: false },
  shell: {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));
vi.mock("../src/main/app-config", () => ({
  default: { getWorkspaceStatusSync: () => ({ status: "ready", path: context.workspace }) },
}));
vi.mock("../src/main/trusted-ipc", () => ({ trustedIpcMain: { handle: context.handle } }));
import { invokeAppleReminders } from "../src/main/apple-reminders";
import { assertRemindersRequestScope } from "../src/main/reminders-request-scope";
import { writeRemindersSyncState } from "../src/main/reminders-sync-state";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
beforeEach(async () => {
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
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
