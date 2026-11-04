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
import {
  emptyRemindersSyncState,
  prepareRemindersNotesSyncState,
  validateRemindersSyncState,
} from "../src/shared/reminders-sync";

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

test("notes preference defaults remain compatible and malformed preferences are rejected", () => {
  const state = emptyRemindersSyncState();
  assert(validateRemindersSyncState(state));
  assert(validateRemindersSyncState({ ...state, syncNotes: false, notesSyncRevision: 0 }));
  for (const syncNotes of [null, "false", 0]) assert.equal(validateRemindersSyncState({ ...state, syncNotes }), false);
  for (const notesSyncRevision of [null, -1, 0.5, "1", Number.MAX_SAFE_INTEGER + 1])
    assert.equal(validateRemindersSyncState({ ...state, notesSyncRevision }), false);
  assert.deepEqual(prepareRemindersNotesSyncState({ ...state, syncNotes: false, notesSyncRevision: 0 }, state), {
    ...state,
    syncNotes: false,
    notesSyncRevision: 0,
  });
});

test("notes toggles clear only note baselines and reject stale checkpoints across an off/on round trip", async () => {
  const id = "12345678-1234-4123-8123-123456789abc";
  const state = emptyRemindersSyncState();
  state.links[id] = {
    path: "Task.md",
    reminderId: "native",
    revision: "123",
    sourceHash: "a".repeat(64),
    base: { calendarId: "list", title: "Task", notes: "Old shared body", completed: false, priority: "high" },
  };
  await writeRemindersSyncState("/notes", state);
  await writeRemindersSyncState("/notes", { ...state, syncNotes: false });
  const off = readRemindersSyncState("/notes");
  assert.equal(off.syncNotes, false);
  assert.equal(off.notesSyncRevision, 1);
  assert.deepEqual(off.links[id], {
    ...state.links[id],
    base: { calendarId: "list", title: "Task", completed: false, priority: "high" },
  });
  assert.equal(state.links[id].base.notes, "Old shared body");
  await assert.rejects(writeRemindersSyncState("/notes", state), /Notes synchronization settings changed/);
  await writeRemindersSyncState("/notes", { ...off, syncNotes: true });
  const on = readRemindersSyncState("/notes");
  assert.equal(on.syncNotes, true);
  assert.equal(on.notesSyncRevision, 2);
  assert.equal(on.links[id].base.notes, undefined);
  await assert.rejects(writeRemindersSyncState("/notes", state), /Notes synchronization settings changed/);
  await writeRemindersSyncState("/notes", { ...on, legacyCleanup: true });
  assert.equal(readRemindersSyncState("/notes").notesSyncRevision, 2);
});

test.each(["current", "next"] as const)("notes preference cannot discard %s recovery while changing", async (side) => {
  const id = "12345678-1234-4123-8123-123456789abc";
  const fields = { calendarId: "list", title: "Task", completed: false };
  const journals = [
    { pendingCreate: { direction: "to-apple" as const, taskId: id, path: "Task.md", fields } },
    {
      pendingContainerDeletion: {
        project: "Work",
        calendarId: "list",
        sourceId: "icloud",
        expectedTitle: "Work",
        direction: "to-apple" as const,
        confirmed: false,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      },
    },
    { taskDeletionIntents: [id] },
  ];
  for (const journal of journals) {
    const base = emptyRemindersSyncState();
    if (side === "current") {
      await writeRemindersSyncState("/notes", { ...base, ...journal });
      await assert.rejects(
        writeRemindersSyncState("/notes", { ...base, syncNotes: false }),
        /pending Reminders operation/,
      );
      assert.deepEqual(readRemindersSyncState("/notes"), { ...base, ...journal });
      // Restore a present task before consuming the fixture-only deletion receipt.
      if ("taskDeletionIntents" in journal) continue;
      await writeRemindersSyncState("/notes", base);
    } else {
      await writeRemindersSyncState("/notes", base);
      await assert.rejects(
        writeRemindersSyncState("/notes", { ...base, ...journal, syncNotes: false }),
        /pending Reminders operation/,
      );
      assert.deepEqual(readRemindersSyncState("/notes"), base);
    }
  }
});

test("stale preference writes fail before claiming an account", async () => {
  const original = emptyRemindersSyncState();
  await writeRemindersSyncState("/notes", { ...original, syncNotes: false });
  await assert.rejects(
    writeRemindersSyncState("/notes", { ...original, enabled: true, sourceId: "unclaimed-account" }),
    /Notes synchronization settings changed/,
  );
  assert.equal((await readdir(path.join(context.userData, "apple-reminders"))).includes("account-owners.json"), false);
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
