import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";

const context = vi.hoisted(() => ({ userData: "", workspace: "/notes-a" }));
vi.mock("electron", () => ({
  app: { getPath: () => context.userData, isPackaged: true },
  shell: { trashItem: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));
vi.mock("../src/main/app-config", () => ({
  default: { getWorkspaceStatusSync: () => ({ status: "ready", path: context.workspace }) },
}));
import { readRawRemindersSyncState } from "../src/main/reminders-state-files";
import { getRemindersAccountOwnership, assertRemindersAccountOwner } from "../src/main/reminders-ownership";
import {
  disconnectRemindersAccount,
  recordRemindersTrashIntent,
  readRemindersSyncState,
  writeRemindersSyncState,
} from "../src/main/reminders-sync-state";
import { assertRemindersRequestScope } from "../src/main/reminders-request-scope";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";

const enabled = () => ({
  ...emptyRemindersSyncState(),
  enabled: true,
  sourceId: "icloud",
  mappings: [{ project: "Work", calendarId: "work-list" }],
});
beforeEach(async () => {
  context.userData = await mkdtemp(path.join(os.tmpdir(), "obim-reminders-owner-"));
  context.workspace = "/notes-a";
});
afterEach(async () => {
  await rm(context.userData, { recursive: true, force: true });
});

test("an account belongs to one workspace and switching does not transfer ownership", async () => {
  await writeRemindersSyncState("/notes-a", enabled());
  assert.equal(getRemindersAccountOwnership("/notes-a", "icloud").ownerWorkspacePath, "/notes-a");
  context.workspace = "/notes-b";
  assert.equal(getRemindersAccountOwnership("/notes-b", "icloud").ownerWorkspacePath, "/notes-a");
  await assert.rejects(writeRemindersSyncState("/notes-b", enabled()), /another Obim workspace/);
  assert.equal(readRemindersSyncState("/notes-b").enabled, false);
  assert.throws(() => assertRemindersAccountOwner("/notes-b", "icloud"), /another Obim workspace/);
  assert.throws(
    () => assertRemindersRequestScope("/notes-a", { type: "create-list", title: "Oops", sourceId: "icloud" }),
    /workspace changed/,
  );
});

test("ownership handoff requires pausing and an explicit disconnect in the original workspace", async () => {
  await writeRemindersSyncState("/notes-a", enabled());
  await assert.rejects(disconnectRemindersAccount("/notes-a", "icloud"), /Pause sync/);
  await writeRemindersSyncState("/notes-a", { ...enabled(), enabled: false });
  assert.equal(getRemindersAccountOwnership("/notes-a", "icloud").ownerWorkspacePath, "/notes-a");
  await disconnectRemindersAccount("/notes-a", "icloud");
  context.workspace = "/notes-b";
  await writeRemindersSyncState("/notes-b", enabled());
  context.workspace = "/notes-a";
  assert.equal(readRemindersSyncState("/notes-a").enabled, false);
  await assert.rejects(writeRemindersSyncState("/notes-a", enabled()), /another Obim workspace/);
});

test("owner corruption cannot fall back to stale data and grant a second workspace control", async () => {
  await writeRemindersSyncState("/notes-a", enabled());
  const registry = path.join(context.userData, "apple-reminders/account-owners.json");
  const original = await readFile(registry, "utf8");
  await writeFile(registry, "broken ownership");
  context.workspace = "/notes-b";
  await assert.rejects(writeRemindersSyncState("/notes-b", enabled()), /ownership cannot be read/);
  assert.equal(await readFile(registry, "utf8"), "broken ownership");
  assert.equal(JSON.parse(original).accounts[0].workspacePath, "/notes-a");
});

test("an empty existing owner file is corruption, not permission to claim the account", async () => {
  await writeRemindersSyncState("/notes-a", enabled());
  const registry = path.join(context.userData, "apple-reminders/account-owners.json");
  const original = await readFile(registry, "utf8");
  await writeFile(`${registry}.bak`, original);
  await writeFile(registry, "{}");
  context.workspace = "/notes-b";
  await assert.rejects(writeRemindersSyncState("/notes-b", enabled()), /ownership cannot be read/);
  assert.equal(await readFile(registry, "utf8"), "{}");
  assert.equal(await readFile(`${registry}.bak`, "utf8"), original);
});

test("native writes are restricted to the owner's connected lists and paired items", async () => {
  const state = enabled();
  state.links["12345678-1234-4123-8123-123456789abc"] = {
    path: "Task.md",
    reminderId: "native-task",
    base: { calendarId: "work-list", title: "Task", completed: false },
  };
  await writeRemindersSyncState("/notes-a", state);
  const reminder = { id: "native-task", calendarId: "work-list", title: "Task", completed: false };
  assertRemindersRequestScope("/notes-a", { type: "upsert", reminder, expected: reminder });
  assert.throws(
    () => assertRemindersRequestScope("/notes-a", { type: "create-list", title: "Other", sourceId: "other-account" }),
    /different account/,
  );
  assert.throws(
    () =>
      assertRemindersRequestScope("/notes-a", {
        type: "upsert",
        reminder: { ...reminder, id: "not-paired" },
        expected: { ...reminder, id: "not-paired" },
      }),
    /not paired/,
  );
  context.workspace = "/notes-b";
  assert.throws(
    () => assertRemindersRequestScope("/notes-a", { type: "upsert", reminder, expected: reminder }),
    /workspace changed/,
  );
});

test("a damaged primary cannot resurrect a canceled deletion from its recovery copy", async () => {
  const state = enabled();
  state.pendingContainerDeletion = {
    project: "Work",
    calendarId: "work-list",
    sourceId: "icloud",
    expectedTitle: "Work",
    direction: "to-apple",
    confirmed: true,
    tasks: [],
    expectedReminders: [],
    trashedPaths: [],
  };
  await writeRemindersSyncState("/notes-a", state);
  delete state.pendingContainerDeletion;
  await writeRemindersSyncState("/notes-a", state);
  const file = path.join(
    context.userData,
    "apple-reminders",
    `${createHash("sha256").update("/notes-a").digest("hex")}.json`,
  );
  const backup = await readFile(`${file}.bak`, "utf8");
  assert.equal(JSON.parse(backup).pendingContainerDeletion.confirmed, true);
  await writeFile(file, "damaged state");
  assert.throws(() => readRawRemindersSyncState("/notes-a"), /preserved for recovery/);
  assert.throws(
    () =>
      assertRemindersRequestScope("/notes-a", {
        type: "delete-list",
        id: "work-list",
        sourceId: "icloud",
        expectedTitle: "Work",
        expectedReminders: [],
      }),
    /preserved for recovery/,
  );
  assert.equal(await readFile(file, "utf8"), "damaged state");
  assert.equal(await readFile(`${file}.bak`, "utf8"), backup);
});

test("list deletion cannot widen or rebase its confirmed reminder revisions", async () => {
  const state = enabled();
  const first = { id: "r1", calendarId: "work-list", title: "Task", completed: false, revision: "123" };
  state.pendingContainerDeletion = {
    project: "Work",
    calendarId: "work-list",
    sourceId: "icloud",
    expectedTitle: "Work",
    direction: "to-apple",
    confirmed: true,
    tasks: [],
    expectedReminders: [first],
    trashedPaths: [],
  };
  await writeRemindersSyncState("/notes-a", state);
  const request = {
    type: "delete-list",
    id: "work-list",
    sourceId: "icloud",
    expectedTitle: "Work",
    expectedReminders: [first],
  };
  assertRemindersRequestScope("/notes-a", request);
  assert.throws(
    () =>
      assertRemindersRequestScope("/notes-a", {
        ...request,
        expectedReminders: [first, { ...first, id: "new-phone-task" }],
      }),
    /changed after confirmation/,
  );
  assert.throws(
    () =>
      assertRemindersRequestScope("/notes-a", {
        ...request,
        expectedReminders: [{ ...first, revision: "456" }],
      }),
    /changed after confirmation/,
  );
  assert.throws(
    () => assertRemindersRequestScope("/notes-a", { ...request, expectedTitle: "Renamed" }),
    /confirmed project deletion/,
  );
});

test("an in-flight stale checkpoint cannot overwrite a newly issued Trash receipt", async () => {
  const workspace = (context.workspace = path.join(context.userData, "notes"));
  const file = path.join(workspace, "Tasks/Task.md");
  const state = enabled();
  const id = "12345678-1234-4123-8123-123456789abc";
  state.links[id] = {
    path: "Tasks/Task.md",
    reminderId: "native-task",
    revision: "123",
    base: { calendarId: "work-list", title: "Task", completed: false },
  };
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `---\nreminders-id: ${id}\n---\nTask`);
  await writeRemindersSyncState(workspace, state);
  const stale = readRawRemindersSyncState(workspace);
  await recordRemindersTrashIntent(workspace, file);
  await rm(file);
  await assert.rejects(writeRemindersSyncState(workspace, stale, []), /receipts changed/);
  assert.deepEqual(readRawRemindersSyncState(workspace).taskDeletionIntents, [id]);
  const observed = readRawRemindersSyncState(workspace);
  delete observed.taskDeletionIntents;
  await assert.rejects(writeRemindersSyncState(workspace, observed, [id]), /receipt is still pending/);
  assert.deepEqual(readRawRemindersSyncState(workspace).taskDeletionIntents, [id]);
  observed.links[id].detached = true;
  await writeRemindersSyncState(workspace, observed, [id]);
  assert.equal(readRawRemindersSyncState(workspace).taskDeletionIntents, undefined);
});

test("renderer checkpoints cannot invent deletion permission", async () => {
  const state = enabled();
  await writeRemindersSyncState("/notes-a", state);
  await assert.rejects(
    writeRemindersSyncState(
      "/notes-a",
      {
        ...state,
        taskDeletionIntents: ["12345678-1234-4123-8123-123456789abc"],
      },
      [],
    ),
    /explicit app Trash/,
  );
  assert.equal(readRawRemindersSyncState("/notes-a").taskDeletionIntents, undefined);
});

test("directory Trash receipts include only known active descendant tasks", async () => {
  const workspace = (context.workspace = path.join(context.userData, "notes"));
  const state = enabled();
  const inside = "12345678-1234-4123-8123-123456789abc";
  const outside = "22345678-1234-4123-8123-123456789abc";
  state.links[inside] = {
    path: "Tasks/Inside.md",
    reminderId: "inside",
    base: { calendarId: "work-list", title: "Inside", completed: false },
  };
  state.links[outside] = {
    path: "TasksExtra/Outside.md",
    reminderId: "outside",
    base: { calendarId: "work-list", title: "Outside", completed: false },
  };
  for (const [id, link] of Object.entries(state.links)) {
    const file = path.join(workspace, link.path);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, `---\nreminders-id: ${id}\n---\n${link.base.title}`);
  }
  await writeRemindersSyncState(workspace, state);
  await recordRemindersTrashIntent(workspace, path.join(workspace, "Tasks"));
  assert.deepEqual(readRawRemindersSyncState(workspace).taskDeletionIntents, [inside]);
});

test.each([
  ["different UUID", "---\nreminders-id: 22345678-1234-4123-8123-123456789abc\n---\nReplacement"],
  ["no UUID", "An unrelated replacement note"],
  ["invalid frontmatter", "---\nreminders-id: [broken\n---\nReplacement"],
])("Trashing a reused path with %s cannot delete the previous task's reminder", async (_label, source) => {
  const workspace = (context.workspace = path.join(context.userData, "notes"));
  const file = path.join(workspace, "Tasks/Task.md");
  const id = "12345678-1234-4123-8123-123456789abc";
  const reminder = { id: "native-task", calendarId: "work-list", title: "Old task", completed: false, revision: "123" };
  const state = enabled();
  state.links[id] = { path: "Tasks/Task.md", reminderId: reminder.id, revision: "123", base: reminder };
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, source);
  await writeRemindersSyncState(workspace, state);
  await recordRemindersTrashIntent(workspace, file);
  await recordRemindersTrashIntent(workspace, path.dirname(file));
  assert.equal(readRawRemindersSyncState(workspace).taskDeletionIntents, undefined);
  await rm(file);
  assert.throws(
    () => assertRemindersRequestScope(workspace, { type: "delete", id: reminder.id, expected: reminder }),
    /missing file is not permission/,
  );
});
