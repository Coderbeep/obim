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
import * as nativeBridge from "../src/main/apple-reminders";
import { invokeAppleReminders } from "../src/main/apple-reminders";
import { readRawRemindersSectionSyncState, readRawRemindersSyncState } from "../src/main/reminders-state-files";
import { assertRemindersRequestScope, assertRemindersWatchScope } from "../src/main/reminders-request-scope";
import { writeRemindersSyncState } from "../src/main/reminders-sync-state";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";
import { emptyRemindersSectionSyncState } from "../src/shared/reminders-section-sync";
import { writeRemindersSectionSyncState } from "../src/main/reminders-section-state";
import { sectionCalendarId } from "../src/shared/reminders-sections";
import type { AppleRemindersRequest } from "../src/shared/apple-reminders";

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
  vi.restoreAllMocks();
  Object.defineProperty(process, "platform", platform);
  if (resourcesPath) Object.defineProperty(process, "resourcesPath", resourcesPath);
  else Reflect.deleteProperty(process, "resourcesPath");
  await rm(context.userData, { recursive: true, force: true });
});

const reminder = { id: "native-task", calendarId: "work", title: "Task", completed: false, revision: "123" };
const reminderWrite = { id: "native-task", calendarId: "work", title: "Task", completed: false, notes: "New notes" };

it("allows watching only the active, enabled and owned legacy workspace", async () => {
  expect(assertRemindersWatchScope("/notes-a")).toBe("/notes-a");
  expect(() => assertRemindersWatchScope("/notes-b")).toThrow("workspace changed");
  const state = readRawRemindersSyncState("/notes-a");
  await writeRemindersSyncState("/notes-a", { ...state, enabled: false });
  expect(() => assertRemindersWatchScope("/notes-a")).toThrow("paused");
});

it("development cannot watch the installed legacy connection", async () => {
  const { app } = await import("electron");
  const packaged = Object.getOwnPropertyDescriptor(app, "isPackaged")!;
  Object.defineProperty(app, "isPackaged", { ...packaged, value: false });
  try {
    expect(() => assertRemindersWatchScope("/notes-a")).toThrow("Legacy account sync is paused");
  } finally {
    Object.defineProperty(app, "isPackaged", packaged);
  }
});

it("watches an owned section connection and stops allowing it after pause", async () => {
  await writeRemindersSyncState("/notes-a", { ...emptyRemindersSyncState(), sourceId: "icloud" });
  const section = {
    ...emptyRemindersSectionSyncState(),
    connection: { sourceId: "icloud", calendarId: "test-list" },
    engine: { ...emptyRemindersSyncState(), enabled: true, sourceId: "icloud" },
  };
  await writeRemindersSectionSyncState("/notes-a", section);
  expect(assertRemindersWatchScope("/notes-a")).toBe("/notes-a");
  const { app } = await import("electron");
  const packaged = Object.getOwnPropertyDescriptor(app, "isPackaged")!;
  Object.defineProperty(app, "isPackaged", { ...packaged, value: false });
  try {
    expect(assertRemindersWatchScope("/notes-a")).toBe("/notes-a");
  } finally {
    Object.defineProperty(app, "isPackaged", packaged);
  }
  await writeRemindersSectionSyncState("/notes-a", { ...section, engine: { ...section.engine, enabled: false } });
  expect(() => assertRemindersWatchScope("/notes-a")).toThrow("paused");
});

it.each(["legacy", "sections"] as const)(
  "%s notes-off waits for the running write and rejects stale note writes across off/on",
  async (mode) => {
    const id = "12345678-1234-4123-8123-123456789abc";
    const rootList = "test-list";
    let request: AppleRemindersRequest;
    let turnOff: () => Promise<void>;
    let result: Record<string, unknown>;
    if (mode === "legacy") {
      request = {
        type: "upsert",
        reminder: reminderWrite,
        expected: { ...reminder, notes: "Old notes" },
      };
      const state = readRawRemindersSyncState(context.workspace);
      turnOff = () => writeRemindersSyncState(context.workspace, { ...state, syncNotes: false });
      result = { success: true, reminder: { ...reminder, notes: "New notes" } };
    } else {
      await writeRemindersSyncState(context.workspace, { ...emptyRemindersSyncState(), sourceId: "icloud" });
      const virtual = sectionCalendarId(rootList, "section-work");
      const state = {
        ...emptyRemindersSectionSyncState(),
        connection: { sourceId: "icloud", calendarId: rootList },
        engine: {
          ...emptyRemindersSyncState(),
          enabled: true,
          sourceId: "icloud",
          mappings: [{ project: "Work", calendarId: virtual }],
          links: {
            [id]: {
              path: "Task.md",
              reminderId: reminder.id,
              revision: "123",
              base: { calendarId: virtual, title: "Task", completed: false, tags: [] },
            },
          },
        },
      };
      await writeRemindersSectionSyncState(context.workspace, state);
      const native = { ...reminder, calendarId: rootList, sectionId: "section-work", tags: [], notes: "Old notes" };
      request = {
        type: "section-upsert",
        sourceId: "icloud",
        calendarId: rootList,
        expectedMetadataRevision: "a".repeat(64),
        expectedSections: [{ id: "section-work", title: "Work" }],
        reminder: { ...reminderWrite, calendarId: rootList, sectionId: "section-work", tags: [] },
        expected: native,
      };
      turnOff = () =>
        writeRemindersSectionSyncState(context.workspace, { ...state, engine: { ...state.engine, syncNotes: false } });
      result = {
        success: true,
        reminder: { ...native, notes: "New notes" },
        sectionSnapshot: {
          list: { id: rootList, title: "Test", sourceId: "icloud", sourceTitle: "iCloud", writable: true },
          sections: [{ id: "section-work", title: "Work" }],
          reminders: [{ ...native, notes: "New notes" }],
          metadataRevision: "b".repeat(64),
        },
      };
    }
    const child = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    });
    context.spawn.mockReturnValue(child);
    const first = invokeAppleReminders(request, () => assertRemindersRequestScope(context.workspace, request));
    await vi.waitFor(() => expect(context.spawn).toHaveBeenCalledOnce());
    const preferenceQueue = vi.spyOn(nativeBridge, "queueRemindersPreferenceChange");
    let changed = false;
    const off = turnOff().then(() => {
      changed = true;
    });
    await vi.waitFor(() => expect(preferenceQueue).toHaveBeenCalledOnce());
    expect(changed).toBe(false);
    const later = invokeAppleReminders(request, () => assertRemindersRequestScope(context.workspace, request));
    child.stdout.emit("data", Buffer.from(JSON.stringify(result)));
    child.emit("close", 0);
    expect(await first).toMatchObject({ success: true });
    await off;
    expect(changed).toBe(true);
    expect(
      mode === "legacy"
        ? readRawRemindersSyncState(context.workspace).syncNotes
        : readRawRemindersSectionSyncState(context.workspace).engine.syncNotes,
    ).toBe(false);
    expect(await later).toMatchObject({ success: false, error: expect.stringContaining("Note syncing is off") });
    expect(context.spawn).toHaveBeenCalledOnce();

    if (mode === "legacy") {
      const offState = readRawRemindersSyncState(context.workspace);
      await writeRemindersSyncState(context.workspace, { ...offState, syncNotes: true });
      const cleanup = { type: "remove-legacy-marker", id: reminder.id, expected: reminder };
      expect(() => assertRemindersRequestScope(context.workspace, cleanup)).toThrow(
        "Notes synchronization settings changed",
      );
      assertRemindersRequestScope(context.workspace, { ...cleanup, notesSyncRevision: 2 });
    } else {
      const offState = readRawRemindersSectionSyncState(context.workspace);
      await writeRemindersSectionSyncState(context.workspace, {
        ...offState,
        engine: { ...offState.engine, syncNotes: true },
      });
    }
    expect(
      await invokeAppleReminders(request, () => assertRemindersRequestScope(context.workspace, request)),
    ).toMatchObject({
      success: false,
      error: expect.stringContaining("Notes synchronization settings changed"),
    });
    expect(context.spawn).toHaveBeenCalledOnce();
    const freshRequest = { ...request, notesSyncRevision: 2 };
    for (const notesSyncRevision of [null, -1, 0.5, "2", Number.MAX_SAFE_INTEGER + 1])
      expect(await invokeAppleReminders({ ...freshRequest, notesSyncRevision })).toMatchObject({
        success: false,
        error: "The Apple Reminders request is invalid.",
      });
    const freshChild = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    });
    context.spawn.mockReturnValue(freshChild);
    const fresh = invokeAppleReminders(freshRequest, () =>
      assertRemindersRequestScope(context.workspace, freshRequest),
    );
    await vi.waitFor(() => expect(context.spawn).toHaveBeenCalledTimes(2));
    freshChild.stdout.emit("data", Buffer.from(JSON.stringify(result)));
    freshChild.emit("close", 0);
    expect(await fresh).toMatchObject({ success: true });
    preferenceQueue.mockRestore();
  },
);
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
