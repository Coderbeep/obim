import assert from "node:assert/strict";
import { test } from "vitest";
import type { AppleReminder, AppleRemindersSnapshot } from "../src/shared/apple-reminders";
import { remindersContentHash, type RemindersSyncState } from "../src/shared/reminders-sync";
import {
  createTaskMarkdown,
  parseTaskMarkdown,
  setTaskTags,
} from "../src/renderer/src/features/task-board/taskBoardFiles";
import { setRemindersSyncId, taskReminderFields } from "../src/renderer/src/features/reminders/remindersSync";
import { readReminderNotes, setReminderNotes } from "../src/renderer/src/features/reminders/remindersNotes";
import {
  prepareRemindersContainerDeletion,
  finishRemindersContainerDeletion,
  type RemindersDeletionPorts,
} from "../src/renderer/src/features/reminders/remindersDeletion";

const ID = "7d946bcd-a8f3-41d0-933f-af87d5bc9213";
const source = setRemindersSyncId(
  createTaskMarkdown({ taskName: "Task", project: "Research", initialBody: "Private authored Markdown.\n" }),
  ID,
);
const file = {
  id: "task",
  path: "/notes/Task.md",
  relativePath: "Task.md",
  filename: "Task.md",
  isDirectory: false as const,
  mimeType: "text/markdown",
};
const native: AppleReminder = {
  id: "native-task",
  revision: "123",
  calendarId: "list",
  title: "Task",
  completed: false,
};

const setup = async () => {
  const files = new Map([[file.relativePath, source]]);
  const events: string[] = [];
  const saved: RemindersSyncState[] = [];
  let current = true;
  let dirty = false;
  let listExists = true;
  let writeFailure: ((state: RemindersSyncState) => boolean) | undefined;
  const tasks = () => [...files.values()].map((content) => parseTaskMarkdown(content, file)!);
  const state: RemindersSyncState = {
    version: 2,
    enabled: true,
    sourceId: "cloud",
    mappings: [{ project: "Research", calendarId: "list", baseProject: "Research", baseTitle: "Research" }],
    links: {
      [ID]: {
        path: file.relativePath,
        reminderId: native.id,
        revision: native.revision,
        sourceHash: await remindersContentHash(source),
        base: taskReminderFields(tasks()[0], "list"),
      },
    },
  };
  const snapshot: AppleRemindersSnapshot = {
    sources: [{ id: "cloud", title: "iCloud" }],
    lists: [{ id: "list", title: "Research", sourceId: "cloud", sourceTitle: "iCloud", writable: true }],
    reminders: [{ ...native }],
  };
  const ports: RemindersDeletionPorts = {
    current: () => current,
    tasks,
    dirty: () => dirty,
    read: async () => files.get(file.relativePath)!,
    exists: async (path) => files.has(path),
    trash: async (path, contentHash) => {
      assert.equal(await remindersContentHash(files.get(path)!), contentHash, "concurrent content must be preserved");
      files.delete(path);
      events.push("trash");
    },
    removeProject: async () => {
      events.push("remove-project");
    },
    apple: async (request) => {
      assert.equal(request.type, "delete-list");
      events.push("apple-request");
      if (listExists) {
        events.push("delete-list");
        listExists = false;
      }
      return { success: true };
    },
    save: async (next) => {
      if (writeFailure?.(next)) throw new Error("disk failure");
      saved.push(structuredClone(next));
      events.push("checkpoint");
    },
  };
  return {
    state,
    snapshot,
    ports,
    files,
    saved,
    events,
    tasks,
    dirty: () => {
      dirty = true;
    },
    invalidate: () => {
      current = false;
    },
    failSave: (predicate?: (state: RemindersSyncState) => boolean) => {
      writeFailure = predicate;
    },
  };
};

test("explicit project deletion journals intent, removes its Apple list and trashes notes without moving them to Inbox", async () => {
  const h = await setup();
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports);
  assert.equal(h.events[0], "checkpoint");
  assert.equal(h.events.includes("delete-list"), false);
  const result = await finishRemindersContainerDeletion(prepared, h.ports);
  assert.equal(h.files.size, 0);
  assert.ok(h.events.indexOf("delete-list") < h.events.indexOf("trash"));
  assert.ok(h.events.indexOf("trash") < h.events.indexOf("remove-project"));
  assert.equal(result.pendingContainerDeletion, undefined);
  assert.equal(result.mappings[0].deleted, true);
  assert.equal(result.links[ID].detached, true);
});

test("confirmed Apple-list deletion trashes its counterpart notes and removes the project without Apple mutations", async () => {
  const h = await setup();
  h.snapshot.lists = [];
  h.snapshot.reminders = [];
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-obim", h.snapshot, h.ports);
  const result = await finishRemindersContainerDeletion(prepared, h.ports);
  assert.equal(h.files.size, 0);
  assert.equal(h.events.includes("apple-request"), false);
  assert.equal(result.mappings[0].deleted, true);
});

test("a newer phone-only notes or alarm revision blocks list deletion even when shared fields match", async () => {
  const h = await setup();
  h.snapshot.reminders[0].revision = "124";
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports),
    /unsynced Reminders changes/u,
  );
  assert.deepEqual(h.events, []);
  assert.equal(h.files.get(file.relativePath), source);
});

test("shared note changes stop whole-project deletion even when a native revision is unchanged", async () => {
  const h = await setup();
  h.state.links[ID].base.notes = readReminderNotes(source);
  h.snapshot.reminders[0].notes = "New phone notes not yet imported\n";
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports),
    /unsynced Reminders changes/u,
  );
  assert.deepEqual(h.events, []);
  assert.equal(h.files.get(file.relativePath), source);
});

test("whole-project deletion compares the current authored body as well as its file hash", async () => {
  const h = await setup();
  const notes = readReminderNotes(source);
  h.state.links[ID].base.notes = notes;
  h.snapshot.reminders[0].notes = notes;
  const changed = setReminderNotes(source, "New body requiring sync\n");
  h.files.set(file.relativePath, changed);
  h.state.links[ID].sourceHash = await remindersContentHash(changed);
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports),
    /unsynced Obim changes/u,
  );
  assert.deepEqual(h.events, []);
  assert.equal(h.files.get(file.relativePath), changed);
});

test("old deletion baselines without notes keep precise revision protection rather than invent empty notes", async () => {
  const h = await setup();
  h.snapshot.reminders[0].notes = "Existing unshared Apple notes\n";
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports);
  assert.equal(prepared.pendingContainerDeletion?.expectedReminders[0].notes, "Existing unshared Apple notes\n");
  assert.equal(prepared.links[ID].base.notes, undefined);
  assert.equal(h.events.includes("delete-list"), false);
});

test("new reminders, local-only rich edits and dirty notes block cascade deletion", async () => {
  for (const change of ["new-reminder", "body", "dirty"] as const) {
    const h = await setup();
    if (change === "new-reminder") h.snapshot.reminders.push({ ...native, id: "unseen-phone-item" });
    if (change === "body") h.files.set(file.relativePath, source + "New valuable notes\n");
    if (change === "dirty") h.dirty();
    await assert.rejects(
      prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports),
      /unsynced|Save and review/u,
    );
    assert.equal(h.events.includes("delete-list"), false);
    assert.equal(h.files.size, 1);
  }
});

test("read-only lists and an unavailable account cannot be treated as deletion intent", async () => {
  const h = await setup();
  h.snapshot.lists[0].writable = false;
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports),
    /read-only/u,
  );
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-obim", h.snapshot, h.ports),
    /list is present/u,
  );
  h.snapshot.lists = [];
  h.snapshot.sources = [];
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-obim", h.snapshot, h.ports),
    /uncertain/u,
  );
  assert.deepEqual(h.events, []);
});

test("a refreshed or moved Apple identity cannot authorize deletion of the old project's notes", async () => {
  const h = await setup();
  h.snapshot.lists = [{ id: "new-calendar-id", title: "Renamed on phone", sourceId: "cloud", sourceTitle: "iCloud" }];
  h.snapshot.reminders = [{ ...native, calendarId: "new-calendar-id" }];
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-obim", h.snapshot, h.ports),
    /still exist in another list/u,
  );
  assert.deepEqual(h.events, []);
  assert.equal(h.files.get(file.relativePath), source);
});

test("a checkpoint failure after Apple deletion resumes idempotently from the recorded intent", async () => {
  const h = await setup();
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports);
  h.failSave((next) => next.pendingContainerDeletion?.appleDeleted === true);
  await assert.rejects(finishRemindersContainerDeletion(prepared, h.ports), /disk failure/u);
  assert.equal(h.files.size, 1);
  h.failSave();
  const result = await finishRemindersContainerDeletion(h.saved.at(-1)!, h.ports);
  assert.equal(h.events.filter((event) => event === "delete-list").length, 1);
  assert.equal(h.events.filter((event) => event === "trash").length, 1);
  assert.equal(result.pendingContainerDeletion, undefined);
});

test("a checkpoint failure after Trash does not trash a replacement or duplicate the removal", async () => {
  const h = await setup();
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports);
  h.failSave((next) => next.pendingContainerDeletion?.trashedPaths.length === 1);
  await assert.rejects(finishRemindersContainerDeletion(prepared, h.ports), /disk failure/u);
  assert.equal(h.files.size, 0);
  h.failSave();
  const result = await finishRemindersContainerDeletion(h.saved.at(-1)!, h.ports);
  assert.equal(h.events.filter((event) => event === "trash").length, 1);
  assert.equal(result.pendingContainerDeletion, undefined);
});

test("workspace switching after the native request stops local deletion", async () => {
  const h = await setup();
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports);
  const original = h.ports.apple;
  h.ports.apple = async (request) => {
    const result = await original(request);
    h.invalidate();
    return result;
  };
  await assert.rejects(finishRemindersContainerDeletion(prepared, h.ports), /workspace changed/u);
  assert.equal(h.files.get(file.relativePath), source);
  assert.equal(h.events.includes("remove-project"), false);
});

test("a late local edit after remote deletion is retained by the hash-guarded Trash operation", async () => {
  const h = await setup();
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports);
  const original = h.ports.apple;
  h.ports.apple = async (request) => {
    const result = await original(request);
    h.files.set(file.relativePath, source + "Late edit\n");
    return result;
  };
  await assert.rejects(finishRemindersContainerDeletion(prepared, h.ports), /concurrent content/u);
  assert.ok(h.files.get(file.relativePath)?.endsWith("Late edit\n"));
  assert.equal(h.events.includes("remove-project"), false);
  assert.equal(h.saved.at(-1)?.pendingContainerDeletion?.appleDeleted, true);
});

test("synced section-mode tags participate in confirmed project deletion expectations", async () => {
  const h = await setup();
  const tagged = setTaskTags(source, ["work"]);
  h.files.set(file.relativePath, tagged);
  h.state.links[ID].sourceHash = await remindersContentHash(tagged);
  h.state.links[ID].base = taskReminderFields(h.tasks()[0], "list", true);
  h.snapshot.reminders[0].tags = ["work"];
  const prepared = await prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports);
  assert.deepEqual(prepared.pendingContainerDeletion?.expectedReminders[0].tags, ["work"]);
  await finishRemindersContainerDeletion(prepared, h.ports);
  assert.equal(h.files.size, 0);
});

test("phone-only native tag edits block project deletion even if EventKit revision is unchanged", async () => {
  const h = await setup();
  const tagged = setTaskTags(source, ["work"]);
  h.files.set(file.relativePath, tagged);
  h.state.links[ID].sourceHash = await remindersContentHash(tagged);
  h.state.links[ID].base = taskReminderFields(h.tasks()[0], "list", true);
  h.snapshot.reminders[0].tags = ["work", "phone"];
  await assert.rejects(
    prepareRemindersContainerDeletion(h.state, "Research", "to-apple", h.snapshot, h.ports),
    /unsynced Reminders changes/,
  );
  assert.deepEqual(h.events, []);
  assert.equal(h.files.get(file.relativePath), tagged);
});
