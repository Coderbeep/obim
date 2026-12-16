import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";

const context = vi.hoisted(() => ({ userData: "", workspace: "/notes-a", packaged: true, trash: vi.fn() }));
vi.mock("electron", () => ({
  app: {
    getPath: () => context.userData,
    get isPackaged() {
      return context.packaged;
    },
  },
  shell: { trashItem: context.trash },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));
vi.mock("../src/main/app-config", () => ({
  default: { getWorkspaceStatusSync: () => ({ status: "ready", path: context.workspace }) },
}));
import {
  emptyRemindersSectionSyncState,
  validateRemindersSectionSyncState,
  type RemindersSectionSyncState,
} from "../src/shared/reminders-section-sync";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";
import { sectionCalendarId } from "../src/shared/reminders-sections";
import { readRawRemindersSectionSyncState, readRawRemindersSyncState } from "../src/main/reminders-state-files";
import { assertRemindersRequestScope } from "../src/main/reminders-request-scope";
import {
  disconnectRemindersList,
  readRemindersSectionSyncState,
  trashRemindersSectionTaskFile,
  writeRemindersSectionSyncState,
} from "../src/main/reminders-section-state";
import {
  readRemindersSyncState,
  recordRemindersTrashIntent,
  trashRemindersTaskFile,
  writeRemindersSyncState,
} from "../src/main/reminders-sync-state";
import {
  claimRemindersList,
  getRemindersAccountOwnership,
  getRemindersListOwnership,
  releaseRemindersList,
} from "../src/main/reminders-ownership";

const taskId = "12345678-1234-4123-8123-123456789abc";
const rootList = "test-list";
const virtual = sectionCalendarId(rootList, "section-work");
const hash = (source: string) => createHash("sha256").update(source).digest("hex");
const sectionState = (list = rootList): RemindersSectionSyncState => ({
  ...emptyRemindersSectionSyncState(),
  connection: { sourceId: "icloud", calendarId: list },
  engine: {
    ...emptyRemindersSyncState(),
    enabled: true,
    sourceId: "icloud",
    mappings: [{ project: "Work", calendarId: sectionCalendarId(list, "section-work") }],
    links: {
      [taskId]: {
        path: "Task.md",
        reminderId: "native-task",
        revision: "123",
        base: { calendarId: sectionCalendarId(list, "section-work"), title: "Task", completed: false, tags: ["work"] },
      },
    },
  },
});
const expected = {
  id: "native-task",
  calendarId: rootList,
  sectionId: "section-work",
  title: "Task",
  completed: false,
  tags: ["work"],
  revision: "123",
};
const scope = {
  sourceId: "icloud",
  calendarId: rootList,
  expectedMetadataRevision: "a".repeat(64),
  expectedSections: [{ id: "section-work", title: "Work" }],
};
const stateFile = () => path.join(context.userData, "apple-reminders", `${hash(context.workspace)}.sections.json`);

beforeEach(async () => {
  context.userData = await mkdtemp(path.join(os.tmpdir(), "obim-reminders-sections-main-"));
  context.workspace = "/notes-a";
  context.packaged = true;
  context.trash.mockReset();
});
afterEach(async () => {
  await rm(context.userData, { recursive: true, force: true });
});

test("sections use a separate checkpoint and ownership namespace without rewriting personal v2", async () => {
  const legacy = { ...emptyRemindersSyncState(), sourceId: "icloud" };
  await writeRemindersSyncState(context.workspace, legacy);
  const legacyPath = path.join(context.userData, "apple-reminders", `${hash(context.workspace)}.json`);
  const bytes = await readFile(legacyPath, "utf8");
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  assert.equal(await readFile(legacyPath, "utf8"), bytes);
  assert.deepEqual(readRawRemindersSyncState(context.workspace), legacy);
  assert.deepEqual(readRemindersSectionSyncState(context.workspace), sectionState());
  assert.equal(getRemindersListOwnership(context.workspace, "icloud", rootList).ownerWorkspacePath, context.workspace);
  assert.deepEqual(getRemindersAccountOwnership(context.workspace, "icloud"), {});
  assert((await readdir(path.dirname(legacyPath))).includes(`${hash(context.workspace)}.sections.json`));
});

test("section notes preferences reset note baselines and reject stale checkpoints after off/on", async () => {
  const original = sectionState();
  original.engine.links[taskId].base.notes = "Previously shared body";
  await writeRemindersSectionSyncState(context.workspace, original);
  await writeRemindersSectionSyncState(context.workspace, {
    ...original,
    engine: { ...original.engine, syncNotes: false },
  });
  const off = readRawRemindersSectionSyncState(context.workspace);
  assert.equal(off.engine.syncNotes, false);
  assert.equal(off.engine.notesSyncRevision, 1);
  assert.equal(off.engine.links[taskId].base.notes, undefined);
  assert.equal(off.engine.links[taskId].revision, "123");
  assert.deepEqual(off.engine.links[taskId].base.tags, ["work"]);
  await assert.rejects(
    writeRemindersSectionSyncState(context.workspace, original),
    /Notes synchronization settings changed/,
  );
  await writeRemindersSectionSyncState(context.workspace, { ...off, engine: { ...off.engine, syncNotes: true } });
  const on = readRawRemindersSectionSyncState(context.workspace);
  assert.equal(on.engine.notesSyncRevision, 2);
  assert.equal(on.engine.syncNotes, true);
  await assert.rejects(
    writeRemindersSectionSyncState(context.workspace, original),
    /Notes synchronization settings changed/,
  );
  assert.deepEqual(readRawRemindersSectionSyncState(context.workspace), on);
});

test("section notes-off allows metadata-only writes but blocks any note replacement", async () => {
  const state = sectionState();
  state.engine.syncNotes = false;
  await writeRemindersSectionSyncState(context.workspace, state);
  const reminder = {
    id: expected.id,
    calendarId: rootList,
    sectionId: expected.sectionId,
    title: "Renamed",
    completed: false,
    tags: ["work"],
  };
  const request = {
    type: "section-upsert",
    ...scope,
    reminder,
    expected: { ...expected, notes: "Keep Apple-only text" },
  };
  assertRemindersRequestScope(context.workspace, request);
  for (const notes of ["", "Obim-only text"])
    assert.throws(
      () => assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, notes } }),
      /Note syncing is off/,
    );
});

test("legacy notes-off blocks cleanup and notes writes while preserving full expected-note guards", async () => {
  const state = emptyRemindersSyncState();
  state.enabled = true;
  state.syncNotes = false;
  state.sourceId = "icloud";
  state.mappings = [{ project: "Work", calendarId: rootList }];
  state.links[taskId] = {
    path: "Task.md",
    reminderId: expected.id,
    revision: "123",
    base: { calendarId: rootList, title: "Task", completed: false },
  };
  await writeRemindersSyncState(context.workspace, state);
  const native = {
    id: expected.id,
    calendarId: rootList,
    title: "Task",
    completed: false,
    revision: "123",
    notes: "Apple notes stay here",
  };
  const reminder = { id: expected.id, calendarId: rootList, title: "Renamed", completed: false };
  assertRemindersRequestScope(context.workspace, { type: "upsert", reminder, expected: native });
  for (const notes of ["", "Obim-only text"])
    assert.throws(
      () =>
        assertRemindersRequestScope(context.workspace, {
          type: "upsert",
          reminder: { ...reminder, notes },
          expected: native,
        }),
      /Note syncing is off/,
    );
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, { type: "remove-legacy-marker", id: native.id, expected: native }),
    /Note syncing is off/,
  );
});

test("disconnecting an empty section connection retains its notes preference and revision", async () => {
  const state = {
    ...emptyRemindersSectionSyncState(),
    connection: { sourceId: "icloud", calendarId: rootList },
    engine: { ...emptyRemindersSyncState(), sourceId: "icloud", syncNotes: false },
  };
  await writeRemindersSectionSyncState(context.workspace, state);
  const saved = readRawRemindersSectionSyncState(context.workspace);
  assert.equal(saved.engine.notesSyncRevision, 1);
  await disconnectRemindersList(context.workspace, "icloud", rootList);
  const disconnected = readRawRemindersSectionSyncState(context.workspace);
  assert.deepEqual(disconnected, {
    ...emptyRemindersSectionSyncState(),
    engine: { ...emptyRemindersSyncState(), syncNotes: false, notesSyncRevision: 1 },
  });
});

test("section note toggles cannot discard either committed or incoming recovery", async () => {
  const original = sectionState();
  original.engine.pendingCreate = {
    direction: "to-apple",
    taskId,
    path: "New.md",
    fields: { calendarId: virtual, title: "New", completed: false, tags: [] },
  };
  await writeRemindersSectionSyncState(context.workspace, original);
  const cleared = structuredClone(original);
  delete cleared.engine.pendingCreate;
  cleared.engine.syncNotes = false;
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, cleared), /pending Reminders operation/);
  assert.deepEqual(readRawRemindersSectionSyncState(context.workspace), original);
  await writeRemindersSectionSyncState(context.workspace, {
    ...original,
    engine: { ...cleared.engine, syncNotes: undefined },
  });
  const incoming = { ...original, engine: { ...original.engine, syncNotes: false } };
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, incoming), /pending Reminders operation/);
});

test("development loads legacy sync as paused without changing personal checkpoints and permits a separate section list", async () => {
  const legacy = {
    ...emptyRemindersSyncState(),
    enabled: true,
    sourceId: "icloud",
    mappings: [{ project: "Personal", calendarId: "personal-list" }],
  };
  await writeRemindersSyncState(context.workspace, legacy);
  const legacyPath = path.join(context.userData, "apple-reminders", `${hash(context.workspace)}.json`);
  const ownerPath = path.join(context.userData, "apple-reminders", "account-owners.json");
  const bytes = await readFile(legacyPath, "utf8");
  const ownerBytes = await readFile(ownerPath, "utf8");
  context.packaged = false;
  assert.deepEqual(readRemindersSyncState(context.workspace), { ...legacy, enabled: false });
  assert.deepEqual(readRawRemindersSyncState(context.workspace), legacy);
  await assert.rejects(writeRemindersSyncState(context.workspace, legacy), /cannot be enabled here/);
  assertRemindersRequestScope(context.workspace, {
    type: "create-section-list",
    sourceId: "icloud",
    title: "Development test list",
  });
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  assertRemindersRequestScope(context.workspace, { type: "create-section", ...scope, title: "Development project" });
  assert.equal(await readFile(legacyPath, "utf8"), bytes);
  assert.equal(await readFile(ownerPath, "utf8"), ownerBytes);
});

test("development can explicitly pause an enabled legacy checkpoint while preserving its recovery journal", async () => {
  const legacy = {
    ...emptyRemindersSyncState(),
    enabled: true,
    sourceId: "icloud",
    pendingCreate: {
      direction: "to-apple" as const,
      taskId,
      path: "Task.md",
      fields: { calendarId: "personal-list", title: "Task", completed: false },
    },
  };
  await writeRemindersSyncState(context.workspace, legacy);
  context.packaged = false;
  await writeRemindersSyncState(context.workspace, { ...legacy, enabled: false });
  assert.deepEqual(readRawRemindersSyncState(context.workspace), { ...legacy, enabled: false });
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, sectionState()), /project-list recovery/);
});

test("development cannot add legacy deletion receipts or replay legacy project-note Trash", async () => {
  context.workspace = path.join(context.userData, "notes");
  await mkdir(context.workspace);
  const source = `---\nreminders-id: ${taskId}\n---\nPersonal note\n`;
  const taskPath = path.join(context.workspace, "Task.md");
  await writeFile(taskPath, source);
  const legacy = {
    ...sectionState().engine,
    mappings: [{ project: "Work", calendarId: "legacy-list" }],
  };
  legacy.links[taskId].base.calendarId = "legacy-list";
  delete legacy.links[taskId].base.tags;
  legacy.pendingContainerDeletion = {
    project: "Work",
    calendarId: "legacy-list",
    sourceId: "icloud",
    expectedTitle: "Work",
    direction: "to-obim",
    confirmed: true,
    appleDeleted: true,
    tasks: [{ path: "Task.md", contentHash: hash(source), taskId }],
    expectedReminders: [],
    trashedPaths: [],
  };
  await writeRemindersSyncState(context.workspace, legacy);
  const legacyPath = path.join(context.userData, "apple-reminders", `${hash(context.workspace)}.json`);
  const bytes = await readFile(legacyPath, "utf8");
  context.packaged = false;
  await recordRemindersTrashIntent(context.workspace, taskPath);
  assert.deepEqual(readRawRemindersSyncState(context.workspace), legacy);
  assert.equal((await trashRemindersTaskFile(context.workspace, "Task.md", hash(source))).success, false);
  assert.equal(context.trash.mock.calls.length, 0);
  assert.equal(await readFile(taskPath, "utf8"), source);
  assert.equal(await readFile(legacyPath, "utf8"), bytes);
});

test("different lists in one account belong to distinct workspaces and switching never transfers ownership", async () => {
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  context.workspace = "/notes-b";
  await writeRemindersSectionSyncState(context.workspace, sectionState("development-list"));
  assert.equal(getRemindersListOwnership(context.workspace, "icloud", rootList).ownerWorkspacePath, "/notes-a");
  await assert.rejects(claimRemindersList(context.workspace, "icloud", rootList), /another Obim workspace/);
  assert.throws(() => readRemindersSectionSyncState("/notes-a"), /workspace changed/);
  context.workspace = "/notes-a";
  assert.deepEqual(readRemindersSectionSyncState(context.workspace), sectionState());
});

test("wrapper validation rejects real/foreign calendar IDs and unbound or mismatched source engines", () => {
  assert(validateRemindersSectionSyncState(sectionState()));
  const invalid = sectionState();
  invalid.engine.links[taskId].base.calendarId = "personal-real-list";
  assert.equal(validateRemindersSectionSyncState(invalid), false);
  assert.equal(validateRemindersSectionSyncState({ ...sectionState(), connection: undefined }), false);
  assert.equal(
    validateRemindersSectionSyncState({ ...sectionState(), connection: { sourceId: "other", calendarId: rootList } }),
    false,
  );
  const foreign = sectionState();
  foreign.engine.mappings[0].calendarId = sectionCalendarId("personal-list", "section-work");
  assert.equal(validateRemindersSectionSyncState(foreign), false);
});

test("corrupt or missing primary section checkpoints never replay a recovery copy", async () => {
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  const paused = sectionState();
  paused.engine.enabled = false;
  await writeRemindersSectionSyncState(context.workspace, paused);
  const backup = await readFile(`${stateFile()}.bak`, "utf8");
  await writeFile(stateFile(), "damaged");
  assert.throws(() => readRawRemindersSectionSyncState(context.workspace), /preserved for recovery/);
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, paused), /preserved for recovery/);
  assert.equal(await readFile(`${stateFile()}.bak`, "utf8"), backup);
  assert.equal(await readFile(stateFile(), "utf8"), "damaged");
  await rm(stateFile());
  assert.throws(() => readRawRemindersSectionSyncState(context.workspace), /preserved for recovery/);
});

test("a damaged primary list owner does not grant ownership from backup", async () => {
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  const file = path.join(context.userData, "apple-reminders", "list-owners.json");
  await writeFile(`${file}.bak`, await readFile(file));
  await writeFile(file, "damaged");
  assert.throws(() => readRemindersSectionSyncState(context.workspace), /ownership cannot be read/);
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, sectionState()), /ownership cannot be read/);
});

test("setup is fresh-only and refuses creating a section list while legacy sync runs", async () => {
  assertRemindersRequestScope(context.workspace, {
    type: "create-section-list",
    sourceId: "icloud",
    title: "Obim Test",
  });
  await writeRemindersSyncState(context.workspace, { ...emptyRemindersSyncState(), sourceId: "icloud", enabled: true });
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        type: "create-section-list",
        sourceId: "icloud",
        title: "Obim Test",
      }),
    /Pause the existing/,
  );
  await writeRemindersSyncState(context.workspace, {
    ...emptyRemindersSyncState(),
    sourceId: "icloud",
    enabled: false,
  });
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        type: "create-section-list",
        sourceId: "icloud",
        title: "Another",
      }),
    /Disconnect/,
  );
});

test.each(["enabled", "pendingCreate", "pendingContainerDeletion", "taskDeletionIntents"] as const)(
  "persisted %s legacy state prevents binding a list even while section sync is paused",
  async (blocker) => {
    const legacy = { ...emptyRemindersSyncState(), sourceId: "icloud" };
    if (blocker === "enabled") legacy.enabled = true;
    else if (blocker === "pendingCreate")
      legacy.pendingCreate = {
        direction: "to-apple",
        taskId,
        path: "Task.md",
        fields: { calendarId: "legacy-list", title: "Task", completed: false },
      };
    else if (blocker === "pendingContainerDeletion")
      legacy.pendingContainerDeletion = {
        direction: "to-obim",
        sourceId: "icloud",
        project: "Work",
        calendarId: "legacy-list",
        expectedTitle: "Work",
        confirmed: false,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      };
    else {
      legacy.taskDeletionIntents = [taskId];
      legacy.links[taskId] = {
        path: "Task.md",
        reminderId: "legacy-reminder",
        base: { calendarId: "legacy-list", title: "Task", completed: false },
      };
    }
    await writeRemindersSyncState(context.workspace, legacy);
    const legacyPath = path.join(context.userData, "apple-reminders", `${hash(context.workspace)}.json`);
    const legacyBytes = await readFile(legacyPath, "utf8");
    const next = sectionState();
    next.engine.enabled = false;
    await assert.rejects(writeRemindersSectionSyncState(context.workspace, next), /existing project-list/);
    next.engine.enabled = true;
    await assert.rejects(writeRemindersSectionSyncState(context.workspace, next), /existing project-list/);
    assert.deepEqual(readRawRemindersSectionSyncState(context.workspace), emptyRemindersSectionSyncState());
    assert.deepEqual(getRemindersListOwnership(context.workspace, "icloud", rootList), {});
    assert.equal(await readFile(legacyPath, "utf8"), legacyBytes);
    if (blocker !== "enabled") {
      context.packaged = false;
      assert.throws(
        () =>
          assertRemindersRequestScope(context.workspace, {
            type: "create-section-list",
            sourceId: "icloud",
            title: "Development test list",
          }),
        /project-list recovery/,
      );
      await assert.rejects(writeRemindersSectionSyncState(context.workspace, next), /project-list recovery/);
      assert.equal(await readFile(legacyPath, "utf8"), legacyBytes);
      context.packaged = true;
    }
    const recovered = { ...emptyRemindersSyncState(), sourceId: "icloud" };
    if (blocker === "taskDeletionIntents") recovered.links[taskId] = { ...legacy.links[taskId], detached: true };
    await writeRemindersSyncState(context.workspace, recovered);
    await writeRemindersSectionSyncState(context.workspace, next);
    assert.deepEqual(readRawRemindersSectionSyncState(context.workspace), next);
  },
);

test("all section operations stay inside the bound root and stale workspace operations stop", async () => {
  assertRemindersRequestScope(context.workspace, {
    type: "section-snapshot",
    sourceId: "icloud",
    calendarId: rootList,
  });
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  assertRemindersRequestScope(context.workspace, { type: "create-section", ...scope, title: "New" });
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        type: "create-section",
        ...scope,
        calendarId: "personal-list",
        title: "New",
      }),
    /outside/,
  );
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        type: "section-snapshot",
        sourceId: "icloud",
        calendarId: "personal-list",
      }),
    /outside/,
  );
  assert.throws(
    () => assertRemindersRequestScope(context.workspace, { type: "snapshot", calendarIds: ["personal-list"] }),
    /outside/,
  );
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        type: "upsert",
        reminder: { calendarId: rootList, title: "Wrong path", completed: false },
      }),
    /legacy list writes/,
  );
  context.workspace = "/notes-b";
  assert.throws(
    () => assertRemindersRequestScope("/notes-a", { type: "create-section", ...scope, title: "New" }),
    /workspace changed/,
  );
});

test("the permanent Inbox cannot be deleted or used as a named section through native requests", async () => {
  const state = sectionState();
  state.engine.mappings.push({ project: "Inbox", calendarId: sectionCalendarId(rootList, null), detached: true });
  state.engine.pendingContainerDeletion = {
    project: "Inbox",
    calendarId: sectionCalendarId(rootList, null),
    sourceId: "icloud",
    expectedTitle: "Inbox",
    direction: "to-apple",
    confirmed: true,
    tasks: [],
    expectedReminders: [],
    trashedPaths: [],
  };
  await writeRemindersSectionSyncState(context.workspace, state);
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        type: "delete-section",
        ...scope,
        id: null,
        expectedTitle: "Inbox",
        expectedReminders: [],
      }),
    /Inbox is permanent/,
  );
  for (const title of ["Inbox", " inbox ", "INBOX"])
    for (const request of [
      { type: "create-section", ...scope, title },
      { type: "rename-section", ...scope, id: "section-work", expectedTitle: "Work", title },
    ])
      assert.throws(() => assertRemindersRequestScope(context.workspace, request), /Inbox is reserved/);
});

test("new section reminders require their exact durable creation checkpoint", async () => {
  const state = sectionState();
  await writeRemindersSectionSyncState(context.workspace, state);
  const reminder = {
    calendarId: rootList,
    sectionId: "section-work",
    title: "New task",
    completed: false,
    tags: ["work"],
  };
  const request = { type: "section-upsert", ...scope, reminder };
  assert.throws(() => assertRemindersRequestScope(context.workspace, request), /creation journal/);
  state.engine.pendingCreate = {
    direction: "to-apple",
    taskId: "22345678-1234-4123-8123-123456789abc",
    path: "New task.md",
    fields: { calendarId: virtual, title: reminder.title, completed: false, tags: reminder.tags },
  };
  await writeRemindersSectionSyncState(context.workspace, state);
  assertRemindersRequestScope(context.workspace, request);
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, tags: ["different"] } }),
    /creation journal/,
  );
  state.engine.pendingCreate.reminderId = "already-created";
  await writeRemindersSectionSyncState(context.workspace, state);
  assert.throws(() => assertRemindersRequestScope(context.workspace, request), /creation journal/);
});

test("section creation notes must match the saved journal, including omitted versus empty", async () => {
  const state = sectionState();
  const reminder = {
    calendarId: rootList,
    sectionId: "section-work",
    title: "New task",
    completed: false,
    tags: ["work"],
    notes: "First line\r\n\n- [ ] Keep café 📝\n",
  };
  state.engine.pendingCreate = {
    direction: "to-apple",
    taskId,
    path: "New task.md",
    fields: { ...reminder, calendarId: virtual },
  };
  await writeRemindersSectionSyncState(context.workspace, state);
  const request = { type: "section-upsert", ...scope, reminder };
  assertRemindersRequestScope(context.workspace, request);
  for (const notes of [undefined, "", "Different content"])
    assert.throws(
      () => assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, notes } }),
      /creation journal/,
    );
  state.engine.pendingCreate.fields.notes = "";
  await writeRemindersSectionSyncState(context.workspace, state);
  assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, notes: "" } });
  assert.throws(
    () => assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, notes: undefined } }),
    /creation journal/,
  );
  delete state.engine.pendingCreate.fields.notes;
  await writeRemindersSectionSyncState(context.workspace, state);
  assert.throws(
    () => assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, notes: "" } }),
    /creation journal/,
  );
});

test("legacy notes creation also requires the exact journal without changing historical no-notes callers", async () => {
  const state = {
    ...emptyRemindersSyncState(),
    enabled: true,
    sourceId: "icloud",
    mappings: [{ project: "Work", calendarId: rootList }],
  };
  await writeRemindersSyncState(context.workspace, state);
  const reminder = { calendarId: rootList, title: "Task", completed: false };
  const request = { type: "upsert", reminder };
  assertRemindersRequestScope(context.workspace, request);
  assert.throws(
    () => assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, notes: "" } }),
    /creation journal/,
  );
  const journaled = {
    ...state,
    pendingCreate: {
      direction: "to-apple" as const,
      taskId,
      path: "Task.md",
      fields: { ...reminder, notes: "Preserve\nthis body." },
    },
  };
  await writeRemindersSyncState(context.workspace, journaled);
  assertRemindersRequestScope(context.workspace, {
    ...request,
    reminder: { ...reminder, notes: journaled.pendingCreate.fields.notes },
  });
  for (const notes of [undefined, "", "Other"])
    assert.throws(
      () => assertRemindersRequestScope(context.workspace, { ...request, reminder: { ...reminder, notes } }),
      /creation journal/,
    );
});

test("legacy recovery must finish before section setup and legacy mode cannot resume over a section binding", async () => {
  const legacy = {
    ...emptyRemindersSyncState(),
    sourceId: "icloud",
    pendingCreate: {
      direction: "to-apple" as const,
      taskId,
      path: "Task.md",
      fields: { calendarId: "old-list", title: "Task", completed: false },
    },
  };
  await writeRemindersSyncState(context.workspace, legacy);
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, { type: "create-section-list", sourceId: "icloud", title: "New" }),
    /Finish the existing/,
  );
  await writeRemindersSyncState(context.workspace, { ...emptyRemindersSyncState(), sourceId: "icloud" });
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  await assert.rejects(
    writeRemindersSyncState(context.workspace, { ...emptyRemindersSyncState(), sourceId: "icloud", enabled: true }),
    /Disconnect that connection/,
  );
});

test("section removal stays bound to the confirmed exact task and native metadata snapshot", async () => {
  const state = sectionState();
  state.engine.pendingContainerDeletion = {
    project: "Work",
    calendarId: virtual,
    sourceId: "icloud",
    expectedTitle: "Work",
    direction: "to-apple",
    confirmed: true,
    tasks: [],
    expectedReminders: [{ ...expected, calendarId: virtual }],
    trashedPaths: [],
  };
  await writeRemindersSectionSyncState(context.workspace, state);
  const request = {
    type: "delete-section",
    ...scope,
    id: "section-work",
    expectedTitle: "Work",
    expectedReminders: [expected],
  };
  assertRemindersRequestScope(context.workspace, request);
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        ...request,
        expectedReminders: [{ ...expected, tags: ["phone-added"] }],
      }),
    /changed after confirmation/,
  );
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, {
        ...request,
        expectedReminders: [expected, { ...expected, id: "new-task" }],
      }),
    /changed after confirmation/,
  );
  assert.throws(
    () => assertRemindersRequestScope(context.workspace, { ...request, id: "sibling-section" }),
    /Invalid Reminders request|not connected/,
  );
});

test.each(["Important\r\nnotes 📝\n", ""])(
  "confirmed section deletion cannot drop or replace recorded notes %j",
  async (notes) => {
    const state = sectionState();
    state.engine.pendingContainerDeletion = {
      project: "Work",
      calendarId: virtual,
      sourceId: "icloud",
      expectedTitle: "Work",
      direction: "to-apple",
      confirmed: true,
      tasks: [],
      expectedReminders: [{ ...expected, calendarId: virtual, notes }],
      trashedPaths: [],
    };
    await writeRemindersSectionSyncState(context.workspace, state);
    const request = {
      type: "delete-section",
      ...scope,
      id: "section-work",
      expectedTitle: "Work",
      expectedReminders: [{ ...expected, notes }],
    };
    assertRemindersRequestScope(context.workspace, request);
    for (const changed of [undefined, `${notes}Changed`])
      assert.throws(
        () =>
          assertRemindersRequestScope(context.workspace, {
            ...request,
            expectedReminders: [{ ...expected, notes: changed }],
          }),
        /changed after confirmation/,
      );
    delete state.engine.pendingContainerDeletion.expectedReminders[0].notes;
    await writeRemindersSectionSyncState(context.workspace, state);
    assertRemindersRequestScope(context.workspace, request);
  },
);

test.each(["Preserve\nApple notes", ""])(
  "individual section deletion protects known notes %j while older baselines remain unknown",
  async (notes) => {
    const state = sectionState();
    state.engine.links[taskId].base.notes = notes;
    state.engine.taskDeletionIntents = [taskId];
    await writeRemindersSectionSyncState(context.workspace, state);
    const request = { type: "section-delete", ...scope, id: expected.id, expected: { ...expected, notes } };
    assertRemindersRequestScope(context.workspace, request);
    for (const changed of [undefined, `${notes}Changed`])
      assert.throws(
        () => assertRemindersRequestScope(context.workspace, { ...request, expected: { ...expected, notes: changed } }),
        /changed after the last safe sync/,
      );
    delete state.engine.links[taskId].base.notes;
    await writeRemindersSectionSyncState(context.workspace, state);
    assertRemindersRequestScope(context.workspace, request);
  },
);

test("legacy deletion cannot replace notes known to its individual baseline or whole-list plan", async () => {
  const notes = "Keep Apple-only notes\n📝";
  const { engine } = sectionState();
  engine.links[taskId].base.calendarId = rootList;
  engine.links[taskId].base.notes = notes;
  delete engine.links[taskId].base.tags;
  engine.mappings = [{ project: "Work", calendarId: rootList }];
  engine.taskDeletionIntents = [taskId];
  await writeRemindersSyncState(context.workspace, engine);
  const native = { ...expected, notes };
  const single = { type: "delete", id: native.id, expected: native };
  assertRemindersRequestScope(context.workspace, single);
  assert.throws(
    () => assertRemindersRequestScope(context.workspace, { ...single, expected: { ...native, notes: "" } }),
    /changed after the last safe sync/,
  );
  engine.pendingContainerDeletion = {
    project: "Work",
    calendarId: rootList,
    sourceId: "icloud",
    expectedTitle: "Work",
    direction: "to-apple",
    confirmed: true,
    tasks: [],
    expectedReminders: [native],
    trashedPaths: [],
  };
  await writeRemindersSyncState(context.workspace, engine);
  const whole = {
    type: "delete-list",
    id: rootList,
    sourceId: "icloud",
    expectedTitle: "Work",
    expectedReminders: [native],
  };
  assertRemindersRequestScope(context.workspace, whole);
  for (const changed of [undefined, "", "Other content"])
    assert.throws(
      () =>
        assertRemindersRequestScope(context.workspace, {
          ...whole,
          expectedReminders: [{ ...native, notes: changed }],
        }),
      /changed after confirmation/,
    );
  delete engine.links[taskId].base.notes;
  delete engine.pendingContainerDeletion.expectedReminders[0].notes;
  await writeRemindersSyncState(context.workspace, engine);
  assertRemindersRequestScope(context.workspace, single);
  assertRemindersRequestScope(context.workspace, whole);
});

test("app Trash receipts bind section deletion to actual note UUID and reject rebased tags", async () => {
  context.workspace = path.join(context.userData, "notes");
  await mkdir(context.workspace);
  const source = `---\nreminders-id: ${taskId}\n---\nvaluable body`;
  const file = path.join(context.workspace, "Task.md");
  await writeFile(file, source);
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  const stale = sectionState();
  await recordRemindersTrashIntent(context.workspace, file);
  assert.deepEqual(readRawRemindersSectionSyncState(context.workspace).engine.taskDeletionIntents, [taskId]);
  assert.deepEqual(readRawRemindersSyncState(context.workspace), emptyRemindersSyncState());
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, stale, []), /receipts changed/);
  const request = { type: "section-delete", ...scope, id: expected.id, expected };
  assert.throws(() => assertRemindersRequestScope(context.workspace, request), /still present/);
  await rm(file);
  assertRemindersRequestScope(context.workspace, request);
  assert.throws(
    () =>
      assertRemindersRequestScope(context.workspace, { ...request, expected: { ...expected, tags: ["phone-added"] } }),
    /changed after the last safe sync/,
  );
});

test("section checkpoints cannot manufacture receipts or discard unresolved receipt files", async () => {
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  const invented = sectionState();
  invented.engine.taskDeletionIntents = [taskId];
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, invented, []), /Only an explicit app Trash/);
  await writeRemindersSectionSyncState(context.workspace, invented);
  await assert.rejects(
    writeRemindersSectionSyncState(context.workspace, sectionState(), [taskId]),
    /receipt is still pending/,
  );
});

test("a bound section checkpoint cannot be rebound or emptied while it contains paired data", async () => {
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  await assert.rejects(writeRemindersSectionSyncState(context.workspace, sectionState("other-list")), /Disconnect/);
  await assert.rejects(
    writeRemindersSectionSyncState(context.workspace, emptyRemindersSectionSyncState()),
    /Disconnect/,
  );
  assert.deepEqual(readRawRemindersSectionSyncState(context.workspace), sectionState());
});

test("an empty paused unclaimed binding can be disconnected before choosing a different list", async () => {
  const state = emptyRemindersSectionSyncState();
  state.connection = { sourceId: "icloud", calendarId: rootList };
  state.engine.sourceId = "icloud";
  await writeRemindersSectionSyncState(context.workspace, state);
  await disconnectRemindersList(context.workspace, "icloud", rootList);
  assert.deepEqual(readRawRemindersSectionSyncState(context.workspace), emptyRemindersSectionSyncState());
  state.connection.calendarId = "other-list";
  await writeRemindersSectionSyncState(context.workspace, state);
});

test("confirmed section note Trash retains byte checks and never deletes an unconfirmed note", async () => {
  context.workspace = path.join(context.userData, "notes");
  await mkdir(context.workspace);
  const file = path.join(context.workspace, "Task.md");
  await writeFile(file, "valuable");
  const state = sectionState();
  state.engine.pendingContainerDeletion = {
    project: "Work",
    calendarId: virtual,
    sourceId: "icloud",
    expectedTitle: "Work",
    direction: "to-obim",
    confirmed: true,
    tasks: [{ path: "Task.md", contentHash: hash("valuable") }],
    expectedReminders: [],
    trashedPaths: [],
    appleDeleted: true,
  };
  await writeRemindersSectionSyncState(context.workspace, state);
  context.trash.mockImplementation(async (source: string) =>
    rename(source, path.join(context.userData, "recovered.md")),
  );
  assert.equal((await trashRemindersSectionTaskFile(context.workspace, "Task.md", hash("different"))).success, false);
  assert.equal(context.trash.mock.calls.length, 0);
  assert.deepEqual(await trashRemindersSectionTaskFile(context.workspace, "Task.md", hash("valuable")), {
    success: true,
  });
  assert.equal(await readFile(path.join(context.userData, "recovered.md"), "utf8"), "valuable");
  state.engine.pendingContainerDeletion.confirmed = false;
  await writeRemindersSectionSyncState(context.workspace, state);
  assert.equal((await trashRemindersSectionTaskFile(context.workspace, "Task.md", hash("valuable"))).success, false);
});

test("released list ownership pauses the old workspace rather than transferring on a switch", async () => {
  await writeRemindersSectionSyncState(context.workspace, sectionState());
  await releaseRemindersList(context.workspace, "icloud", rootList);
  context.workspace = "/notes-b";
  await claimRemindersList(context.workspace, "icloud", rootList);
  context.workspace = "/notes-a";
  assert.equal(readRemindersSectionSyncState(context.workspace).engine.enabled, false);
  assert.throws(
    () => assertRemindersRequestScope(context.workspace, { type: "create-section", ...scope, title: "New" }),
    /another Obim workspace/,
  );
});
