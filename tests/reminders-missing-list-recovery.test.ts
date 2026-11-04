import assert from "node:assert/strict";
import { test } from "vitest";
import type { AppleReminder, AppleRemindersRequest, AppleRemindersSnapshot } from "../src/shared/apple-reminders";
import { remindersContentHash, type RemindersSyncState } from "../src/shared/reminders-sync";
import {
  createTaskMarkdown,
  parseTaskMarkdown,
  setTaskBoardProject,
} from "../src/renderer/src/features/task-board/taskBoardFiles";
import {
  setRemindersSyncId,
  syncReminders,
  taskReminderFields,
  type RemindersSyncPorts,
} from "../src/renderer/src/features/reminders/remindersSync";
import { reconcileRemindersProjects } from "../src/renderer/src/features/reminders/remindersProjects";
import {
  prepareRemindersContainerDeletion,
  finishRemindersContainerDeletion,
  type RemindersDeletionPorts,
} from "../src/renderer/src/features/reminders/remindersDeletion";

const MOVED = "7d946bcd-a8f3-41d0-933f-af87d5bc9213";
const DELETED = "7d946bcd-a8f3-41d0-933f-af87d5bc9214";
const file = (relativePath: string) => ({
  id: relativePath,
  path: `/notes/${relativePath}`,
  relativePath,
  filename: relativePath,
  isDirectory: false as const,
  mimeType: "text/markdown",
});

const setup = async () => {
  const files = new Map(
    [MOVED, DELETED].map((id, index) => [
      `${id}.md`,
      setRemindersSyncId(
        createTaskMarkdown({
          taskName: index ? "Deleted task" : "Moved task",
          project: "general",
          tags: ["keep-local"],
          initialBody: `Keep authored body ${index}.\n`,
        }),
        id,
      ),
    ]),
  );
  const tasks = () => [...files].map(([relativePath, source]) => parseTaskMarkdown(source, file(relativePath))!);
  const state: RemindersSyncState = {
    version: 2,
    enabled: true,
    sourceId: "cloud",
    mappings: [
      { project: "general", calendarId: "old", baseProject: "general", baseTitle: "general" },
      { project: "destination", calendarId: "destination", baseProject: "destination", baseTitle: "destination" },
      { project: "third", calendarId: "third", baseProject: "third", baseTitle: "third" },
    ],
    links: {},
  };
  for (const [index, id] of [MOVED, DELETED].entries()) {
    const task = tasks()[index];
    state.links[id] = {
      path: task.relativePath,
      reminderId: `native-${index}`,
      externalId: `server-${index}`,
      revision: "10",
      sourceHash: await remindersContentHash(files.get(task.relativePath)!),
      base: taskReminderFields(task, "old"),
    };
  }
  const survivor: AppleReminder = {
    id: "native-0",
    externalId: "server-0",
    revision: "11",
    calendarId: "destination",
    title: "Moved task",
    completed: false,
  };
  const snapshot: AppleRemindersSnapshot = {
    sources: [{ id: "cloud", title: "iCloud" }],
    lists: ["destination", "third"].map((id) => ({
      id,
      title: id,
      sourceId: "cloud",
      sourceTitle: "iCloud",
      writable: true,
    })),
    reminders: [survivor],
  };
  const projects = [{ name: "general" }, { name: "destination" }, { name: "third" }];
  const saves: RemindersSyncState[] = [];
  const requests: AppleRemindersRequest[] = [];
  const trashed: string[] = [];
  const removed: string[] = [];
  const dirty = new Set<string>();
  let failSave = false;
  const save = async (next: RemindersSyncState) => {
    if (failSave) throw new Error("checkpoint failed");
    saves.push(structuredClone(next));
  };
  const ports: RemindersSyncPorts = {
    current: () => true,
    dirty: (path) => dirty.has(path),
    read: async (task) => files.get(task.relativePath)!,
    mutate: async (task, transform) => {
      files.set(task.relativePath, transform(files.get(task.relativePath)!));
    },
    exists: async (path) => files.has(path),
    planPath: async () => {
      throw new Error("No duplicate import may be planned");
    },
    recover: async () => undefined,
    create: async () => {
      throw new Error("No duplicate note may be created");
    },
    apple: async (request) => {
      requests.push(structuredClone(request));
      assert.equal(request.type, "snapshot", "Surviving reminders must not be moved or deleted in Apple");
      return {
        success: true,
        snapshot: {
          ...snapshot,
          reminders:
            request.type === "snapshot"
              ? snapshot.reminders.filter((reminder) => request.calendarIds.includes(reminder.calendarId))
              : [],
        },
      };
    },
    save,
    uuid: () => {
      throw new Error("Existing pairings must retain their identities");
    },
  };
  const deletionPorts: RemindersDeletionPorts = {
    current: ports.current,
    tasks,
    dirty: ports.dirty,
    read: ports.read,
    exists: ports.exists,
    trash: async (path, contentHash) => {
      assert.equal(await remindersContentHash(files.get(path)!), contentHash);
      trashed.push(path);
      files.delete(path);
    },
    removeProject: async (name) => {
      removed.push(name);
    },
    apple: ports.apple,
    save,
  };
  const reconcile = async () =>
    (
      await reconcileRemindersProjects(state, projects, snapshot, {
        current: ports.current,
        apple: ports.apple,
        save,
        createProject: async (name) => {
          projects.push({ name });
        },
        renameProject: async () => {
          throw new Error("No project rename expected");
        },
      })
    ).state;
  const pending = await reconcile();
  return {
    files,
    tasks,
    state,
    pending,
    survivor,
    snapshot,
    projects,
    ports,
    deletionPorts,
    saves,
    requests,
    trashed,
    removed,
    dirty,
    reconcile,
    failSave: (fail: boolean) => {
      failSave = fail;
    },
  };
};

test("confirmation preserves moved reminders and their notes, then removes only the deleted list's remaining notes", async () => {
  const h = await setup();
  h.survivor.title = "[Review] Updated on phone";
  h.survivor.priority = "high";
  const synced = (await syncReminders(h.pending, h.tasks(), h.ports)).state;
  const moved = h.tasks().find((task) => task.relativePath === `${MOVED}.md`)!;
  assert.equal(moved.project, "destination");
  assert.equal(moved.title, "Updated on phone");
  assert.equal(moved.stage, "review");
  assert.equal(moved.priority, "high");
  assert.deepEqual(moved.tags, ["keep-local"]);
  assert.ok(h.files.get(`${MOVED}.md`)!.endsWith("Keep authored body 0.\n"));
  assert.equal(synced.links[MOVED].base.calendarId, "destination");
  assert.equal(synced.links[MOVED].revision, "11");
  assert.equal(synced.links[MOVED].sourceHash, await remindersContentHash(h.files.get(`${MOVED}.md`)!));
  const gone = h.tasks().find((task) => task.relativePath === `${DELETED}.md`)!;
  assert.equal(gone.project, "general");
  assert.equal(gone.status, "open", "Missing reminders await deliberate list deletion confirmation");
  const prepared = await prepareRemindersContainerDeletion(synced, "general", "to-obim", h.snapshot, h.deletionPorts);
  assert.deepEqual(
    prepared.pendingContainerDeletion!.tasks.map((task) => task.path),
    [`${DELETED}.md`],
  );
  const finished = await finishRemindersContainerDeletion(prepared, h.deletionPorts);
  assert.deepEqual(h.trashed, [`${DELETED}.md`]);
  assert.deepEqual(h.removed, ["general"]);
  assert.equal(h.files.size, 1);
  assert.equal(finished.links[MOVED].detached, undefined);
  assert.equal(finished.links[DELETED].detached, true);
  assert.equal(finished.mappings.find((mapping) => mapping.project === "general")!.deleted, true);
  assert.equal(h.snapshot.reminders.length, 1);
  assert.ok(h.requests.every((request) => request.type === "snapshot"));
});

test("a newly discovered writable destination project receives the moved task before old-project confirmation", async () => {
  const h = await setup();
  h.state.mappings = h.state.mappings.filter((mapping) => mapping.project !== "destination");
  h.projects.splice(
    h.projects.findIndex((project) => project.name === "destination"),
    1,
  );
  const pending = await h.reconcile();
  assert.ok(h.projects.some((project) => project.name === "destination"));
  const result = await syncReminders(pending, h.tasks(), h.ports);
  assert.equal(h.tasks()[0].project, "destination");
  assert.equal(result.state.links[MOVED].base.calendarId, "destination");
});

test("an already-applied local move can checkpoint the survivor and retry after a failed checkpoint", async () => {
  const h = await setup();
  h.failSave(true);
  await assert.rejects(syncReminders(h.pending, h.tasks(), h.ports), /checkpoint failed/u);
  assert.equal(h.tasks()[0].project, "destination");
  assert.equal(h.pending.links[MOVED].base.calendarId, "old");
  h.failSave(false);
  const result = await syncReminders(h.pending, h.tasks(), h.ports);
  assert.equal(h.tasks()[0].project, "destination");
  assert.equal(result.state.links[MOVED].base.calendarId, "destination");
  assert.equal(h.files.size, 2);
  assert.equal(h.snapshot.reminders.length, 1);
  assert.ok(h.requests.every((request) => request.type === "snapshot"));
});

test("conflicting local and Apple destinations leave both copies intact and block confirmation", async () => {
  const h = await setup();
  h.files.set(`${MOVED}.md`, setTaskBoardProject(h.files.get(`${MOVED}.md`)!, "third"));
  const before = h.files.get(`${MOVED}.md`)!;
  await assert.rejects(syncReminders(h.pending, h.tasks(), h.ports), /conflicting calendarId/u);
  assert.equal(h.files.get(`${MOVED}.md`), before);
  assert.equal(h.survivor.calendarId, "destination");
  await assert.rejects(
    prepareRemindersContainerDeletion(h.pending, "general", "to-obim", h.snapshot, h.deletionPorts),
    /still exist in another list/u,
  );
  assert.deepEqual(h.trashed, []);
});

test.each(["dirty", "read-only", "other-account", "unmapped", "local-unmapped"])(
  "an unresolved %s survivor keeps its note and prevents list-deletion confirmation",
  async (reason) => {
    const h = await setup();
    if (reason === "dirty") h.dirty.add(`/notes/${MOVED}.md`);
    if (reason === "read-only") h.snapshot.lists[0].writable = false;
    if (reason === "other-account") h.snapshot.lists[0].sourceId = "other";
    if (reason === "unmapped")
      h.pending.mappings = h.pending.mappings.filter((mapping) => mapping.project !== "destination");
    if (reason === "local-unmapped")
      h.files.set(`${MOVED}.md`, setTaskBoardProject(h.files.get(`${MOVED}.md`)!, "not-linked"));
    const before = h.files.get(`${MOVED}.md`)!;
    const result = await syncReminders(h.pending, h.tasks(), h.ports);
    assert.equal(h.files.get(`${MOVED}.md`), before);
    assert.equal(result.state.links[MOVED].base.calendarId, "old");
    assert.equal(result.state.links[MOVED].detached, undefined);
    await assert.rejects(
      prepareRemindersContainerDeletion(result.state, "general", "to-obim", h.snapshot, h.deletionPorts),
      /still exist in another list/u,
    );
    assert.deepEqual(h.trashed, []);
    assert.ok(h.requests.every((request) => request.type === "snapshot"));
  },
);

test("a changed native ID follows its unique saved server identity without creating another note", async () => {
  const h = await setup();
  h.survivor.id = "refreshed-native";
  const result = await syncReminders(h.pending, h.tasks(), h.ports);
  assert.equal(h.tasks()[0].project, "destination");
  assert.equal(result.state.links[MOVED].reminderId, "refreshed-native");
  assert.equal(h.files.size, 2);
  assert.ok(h.requests.every((request) => request.type === "snapshot"));
});

test.each(["different-server", "ambiguous-server"])(
  "%s identity stops recovery without rewriting notes",
  async (reason) => {
    const h = await setup();
    const before = h.files.get(`${MOVED}.md`)!;
    if (reason === "different-server") h.survivor.externalId = "another-item";
    else {
      h.survivor.id = "refreshed-native";
      h.snapshot.reminders.push({ ...h.survivor, id: "second-native" });
    }
    await assert.rejects(syncReminders(h.pending, h.tasks(), h.ports), /different item|ambiguous server/u);
    assert.equal(h.files.get(`${MOVED}.md`), before);
    assert.deepEqual(h.trashed, []);
  },
);

test.each(["manual-unlink", "different-project", "different-account", "to-apple", "old-list-present"])(
  "%s state cannot widen the missing-list recovery exception",
  async (reason) => {
    const h = await setup();
    const before = h.files.get(`${MOVED}.md`)!;
    if (reason === "manual-unlink") delete h.pending.pendingContainerDeletion;
    if (reason === "different-project") h.pending.pendingContainerDeletion!.project = "another-project";
    if (reason === "different-account") h.pending.pendingContainerDeletion!.sourceId = "another-account";
    if (reason === "to-apple") h.pending.pendingContainerDeletion!.direction = "to-apple";
    if (reason === "old-list-present") h.snapshot.lists.push({ ...h.snapshot.lists[0], id: "old", title: "general" });
    await syncReminders(h.pending, h.tasks(), h.ports);
    assert.equal(h.files.get(`${MOVED}.md`), before);
    assert.equal(h.files.size, 2);
    assert.ok(h.requests.every((request) => request.type === "snapshot"));
  },
);
