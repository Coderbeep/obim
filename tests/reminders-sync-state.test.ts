import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";

const context = vi.hoisted(() => ({ userData: "", workspace: "/notes" }));
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
}));
vi.mock("electron", () => ({
  app: { getPath: () => context.userData, isPackaged: true },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));
vi.mock("../src/main/app-config", () => ({
  default: { getWorkspaceStatusSync: () => ({ status: "ready", path: context.workspace }) },
}));

import {
  readRemindersSyncState,
  remindersTaskFileExists,
  writeRemindersSyncState,
} from "../src/main/reminders-sync-state";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";

beforeEach(async () => {
  context.userData = await mkdtemp(path.join(os.tmpdir(), "obim-reminders-state-"));
  context.workspace = "/notes";
});
afterEach(async () => {
  await rm(context.userData, { recursive: true, force: true });
});

test("sync settings and checkpoints stay local to the active workspace", async () => {
  const state = emptyRemindersSyncState();
  state.enabled = true;
  state.sourceId = "icloud";
  state.mappings = [{ project: "Work", calendarId: "icloud-work" }];
  await writeRemindersSyncState("/notes", state);
  assert.deepEqual(readRemindersSyncState("/notes"), state);
  context.workspace = "/other-notes";
  assert.deepEqual(readRemindersSyncState("/other-notes"), emptyRemindersSyncState());
  assert.throws(() => readRemindersSyncState("/notes"), /workspace changed/);
  await assert.rejects(writeRemindersSyncState("/notes", state), /workspace changed/);
});

test("checkpoints preserve exact note baselines and creation bodies without inventing historical empty notes", async () => {
  const id = "12345678-1234-4123-8123-123456789abc";
  const state = emptyRemindersSyncState();
  state.links[id] = {
    path: "Task.md",
    reminderId: "apple-native-id",
    base: { calendarId: "icloud-work", title: "Task", completed: false },
  };
  await writeRemindersSyncState("/notes", state);
  assert.equal(Object.hasOwn(readRemindersSyncState("/notes").links[id].base, "notes"), false);
  const notes = "# Notes\r\n\r\n- [ ] café 📝  \r\n\tKeep trailing spaces.  \n";
  state.links[id].base.notes = notes;
  state.pendingCreate = {
    direction: "to-apple",
    taskId: id,
    path: "Task.md",
    fields: { ...state.links[id].base, notes: "" },
  };
  await writeRemindersSyncState("/notes", state);
  assert.deepEqual(readRemindersSyncState("/notes"), state);
  assert.equal(readRemindersSyncState("/notes").links[id].base.notes, notes);
  assert.equal(readRemindersSyncState("/notes").pendingCreate?.fields.notes, "");
});

test("version-one links migrate locally before old Apple markers are removed", async () => {
  const oldState = {
    version: 1,
    enabled: true,
    mappings: [{ project: "Work", calendarId: "icloud-work" }],
    links: {
      "12345678-1234-4123-8123-123456789abc": {
        path: "Task.md",
        reminderId: "apple-native-id",
        base: { calendarId: "icloud-work", title: "Task", completed: false },
      },
    },
  };
  await writeRemindersSyncState("/notes", emptyRemindersSyncState());
  const directory = path.join(context.userData, "apple-reminders");
  const filePath = path.join(
    directory,
    (await readdir(directory)).find((name) => name.endsWith(".json"))!,
  );
  await writeFile(filePath, JSON.stringify(oldState));
  const migrated = readRemindersSyncState("/notes");
  assert.equal(migrated.version, 2);
  assert.equal(migrated.legacyCleanup, true);
  assert.deepEqual(migrated.links, oldState.links);
  await writeRemindersSyncState("/notes", migrated);
  assert.equal(JSON.parse(await readFile(filePath, "utf8")).version, 2);
});

test("invalid mappings and unsafe task paths never replace committed checkpoints", async () => {
  const state = emptyRemindersSyncState();
  await writeRemindersSyncState("/notes", state);
  await assert.rejects(
    writeRemindersSyncState("/notes", {
      ...state,
      mappings: [
        { project: "Work", calendarId: "same-list" },
        { project: "Home", calendarId: "same-list" },
      ],
    }),
    /Invalid Reminders/,
  );
  await assert.rejects(
    writeRemindersSyncState("/notes", {
      ...state,
      links: {
        "12345678-1234-4123-8123-123456789abc": {
          path: "../outside.md",
          reminderId: "reminder",
          base: { calendarId: "list", title: "Task", completed: false },
        },
      },
    }),
    /Invalid Reminders/,
  );
  assert.deepEqual(readRemindersSyncState("/notes"), state);
});

test("corrupt checkpoints fail closed and retain the original file", async () => {
  await writeRemindersSyncState("/notes", emptyRemindersSyncState());
  const directory = path.join(context.userData, "apple-reminders");
  const filePath = path.join(
    directory,
    (await readdir(directory)).find((name) => name.endsWith(".json"))!,
  );
  await writeFile(filePath, JSON.stringify({ version: 999, enabled: true }));
  assert.throws(() => readRemindersSyncState("/notes"), /preserved for recovery/);
  await assert.rejects(writeRemindersSyncState("/notes", emptyRemindersSyncState()), /preserved for recovery/);
  assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), { version: 999, enabled: true });
});

test("only missing task files can trigger reminder deletion", async () => {
  context.workspace = context.userData;
  await writeFile(path.join(context.workspace, "Task.md"), "A note");
  assert.equal(await remindersTaskFileExists(context.workspace, "Task.md"), true);
  assert.equal(await remindersTaskFileExists(context.workspace, "Missing.md"), false);
  await assert.rejects(remindersTaskFileExists(context.workspace, "../outside.md"), /Invalid task path/);
  const filesystem = await import("node:fs/promises");
  const spy = vi
    .spyOn(filesystem, "lstat")
    .mockRejectedValueOnce(Object.assign(new Error("Access denied"), { code: "EACCES" }));
  try {
    await assert.rejects(remindersTaskFileExists(context.workspace, "Task.md"), /Access denied/);
  } finally {
    spy.mockRestore();
  }
});
