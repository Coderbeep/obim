import assert from "node:assert/strict";
import { test } from "vitest";
import type { AppleReminder, AppleReminderList, AppleRemindersRequest } from "../src/shared/apple-reminders";
import {
  emptyRemindersSyncState,
  migrateRemindersSyncState,
  validateRemindersSyncState,
  remindersContentHash,
  type RemindersSyncFields,
  type RemindersSyncState,
} from "../src/shared/reminders-sync";
import {
  applyReminderFields,
  mergeReminderFields,
  parseReminderTitle,
  readRemindersSyncId,
  setRemindersSyncId,
  syncReminders,
  taskReminderFields,
  type RemindersSyncPorts,
} from "../src/renderer/src/features/reminders/remindersSync";
import {
  createTaskMarkdown,
  parseTaskMarkdown,
  setTaskBoardProject,
  setTaskBoardStage,
  setTaskLifecycle,
  setTaskPriority,
  setTaskTitle,
  setTaskTags,
} from "../src/renderer/src/features/task-board/taskBoardFiles";
import { readReminderNotes, setReminderNotes } from "../src/renderer/src/features/reminders/remindersNotes";

const ID = "7d946bcd-a8f3-41d0-933f-af87d5bc9213";
const SECOND_ID = "7d946bcd-a8f3-41d0-933f-af87d5bc9214";
const list = (id: string): AppleReminderList => ({ id, title: id, sourceId: "icloud", sourceTitle: "iCloud" });
const base: RemindersSyncFields = { calendarId: "a", title: "Read paper", dueDate: "2026-11-03", completed: false };
const reminder = (fields: Partial<AppleReminder> = {}): AppleReminder => ({
  ...base,
  id: "r1",
  externalId: "server-r1",
  revision: "1",
  ...fields,
});
const taskFile = (path: string) => ({
  id: path,
  path: `/notes/${path}`,
  relativePath: path,
  filename: path.slice(0, -3),
  isDirectory: false as const,
  mimeType: "text/markdown",
});
const taskSource = (id: string | undefined = ID) => {
  const source = createTaskMarkdown({
    taskName: base.title,
    dueDate: base.dueDate,
    project: "Research",
    initialBody: "# My notes\n\nKeep this body.\n",
  });
  return id ? setRemindersSyncId(source, id) : source;
};
const sourceHash = await remindersContentHash(taskSource());
const linkedState = (): RemindersSyncState => ({
  version: 2,
  enabled: true,
  sourceId: "icloud",
  mappings: [
    { project: "Research", calendarId: "a" },
    { project: "Home", calendarId: "b" },
  ],
  links: {
    [ID]: { path: "paper.md", reminderId: "r1", externalId: "server-r1", revision: "1", sourceHash, base: { ...base } },
  },
});
const confirmedDeletionState = (): RemindersSyncState => ({ ...linkedState(), taskDeletionIntents: [ID] });
const setup = (sources: Record<string, string> = { "paper.md": taskSource() }, reminders = [reminder()]) => {
  const files = new Map(Object.entries(sources));
  const remote = new Map(reminders.map((item) => [item.id, { ...item }]));
  const writes: string[] = [];
  const saves: RemindersSyncState[] = [];
  const requests: AppleRemindersRequest[] = [];
  let availableLists = [list("a"), list("b"), list("outside")];
  let valid = true;
  const dirty = new Set<string>();
  let sequence = 0;
  const tasks = () => [...files].map(([path, source]) => parseTaskMarkdown(source, taskFile(path))!).filter(Boolean);
  const ports: RemindersSyncPorts = {
    current: () => valid,
    dirty: (path) => dirty.has(path),
    read: async (task) => files.get(task.relativePath)!,
    mutate: async (task, transform) => {
      if (dirty.has(task.path)) throw new Error("dirty");
      files.set(task.relativePath, transform(files.get(task.relativePath)!));
      writes.push("note");
    },
    planPath: async () => `import-${++sequence}.md`,
    recover: async (path, id) => {
      const source = files.get(path);
      if (!source) return undefined;
      if (readRemindersSyncId(source) !== id) throw new Error("Wrong note at import path");
      return parseTaskMarkdown(source, taskFile(path))!;
    },
    create: async (fields, project, id, path) => {
      writes.push("create-note");
      const title = parseReminderTitle(fields.title);
      let source = createTaskMarkdown({
        taskName: title.title,
        stage: title.stage,
        project,
        dueDate: fields.dueDate,
        priority: fields.priority,
        tags: fields.tags,
      });
      if (fields.notes !== undefined) source = setReminderNotes(source, fields.notes);
      if (fields.completed) source = setTaskLifecycle(source, "done");
      files.set(path, setRemindersSyncId(source, id));
      return parseTaskMarkdown(files.get(path)!, taskFile(path))!;
    },
    exists: async (path) => files.has(path),
    apple: async (request) => {
      requests.push(structuredClone(request));
      if (request.type === "snapshot")
        return {
          success: true,
          snapshot: {
            lists: availableLists,
            defaultSourceId: "icloud",
            reminders: [...remote.values()]
              .filter((item) => request.calendarIds.includes(item.calendarId))
              .map((item) => ({ ...item })),
          },
        };
      if (request.type === "delete") {
        writes.push("delete-reminder");
        remote.delete(request.id);
        return { success: true };
      }
      if (request.type === "upsert") {
        writes.push("reminder");
        const existing = [...remote.values()].find(
          (item) =>
            item.id === request.reminder.id ||
            (request.reminder.externalId && item.externalId === request.reminder.externalId),
        );
        const result = {
          ...request.reminder,
          ...(request.reminder.notes === undefined && existing?.notes !== undefined ? { notes: existing.notes } : {}),
          id: existing?.id ?? `r${remote.size + 1}`,
          externalId: existing?.externalId ?? `server-r${remote.size + 1}`,
        };
        remote.set(result.id, result);
        return { success: true, reminder: result };
      }
      if (request.type === "remove-legacy-marker") {
        writes.push("clean-marker");
        const result = { ...remote.get(request.id)! };
        if (result.notes !== undefined) result.notes = result.notes.replace(/\[obim-task:[0-9a-f-]{36}\]/giu, "");
        delete result.legacySyncId;
        remote.set(result.id, result);
        return { success: true, reminder: result };
      }
      throw new Error("unexpected create list");
    },
    save: async (state) => {
      saves.push(structuredClone(state));
    },
    uuid: () => SECOND_ID,
  };
  return {
    files,
    remote,
    writes,
    saves,
    requests,
    dirty,
    tasks,
    ports,
    lists: (lists: AppleReminderList[]) => {
      availableLists = lists;
    },
    invalidate: () => {
      valid = false;
    },
  };
};

test("sync state validates dates, safe paths, UUIDs and one list per project", () => {
  assert.equal(validateRemindersSyncState(emptyRemindersSyncState()), true);
  assert.equal(validateRemindersSyncState(linkedState()), true);
  const invalid = linkedState();
  invalid.links[ID].path = "../private.md";
  assert.equal(validateRemindersSyncState(invalid), false);
  invalid.links[ID].path = "paper.md";
  invalid.links[ID].base = { ...base, dueDate: "2026-02-30" };
  assert.equal(validateRemindersSyncState(invalid), false);
  assert.equal(
    validateRemindersSyncState({
      ...linkedState(),
      mappings: [
        { project: " Research ", calendarId: "a" },
        { project: "research", calendarId: "b" },
      ],
    }),
    false,
  );
  assert.equal(
    validateRemindersSyncState({
      ...linkedState(),
      mappings: [
        { project: "Research", calendarId: "a" },
        { project: "Home", calendarId: "a" },
      ],
    }),
    false,
  );
});

test("three way merge combines independent edits and identifies shared-field conflicts", () => {
  const merged = mergeReminderFields(base, { ...base, title: "Local title" }, { ...base, dueDate: "2026-11-04" });
  assert.deepEqual(merged, { value: { ...base, title: "Local title", dueDate: "2026-11-04" }, conflicts: [] });
  assert.deepEqual(mergeReminderFields(base, { ...base, title: "Local" }, { ...base, title: "Phone" }).conflicts, [
    "title",
  ]);
});

test("title and stage edits merge independently while divergent stages remain conflicts", () => {
  assert.deepEqual(
    mergeReminderFields(base, { ...base, title: "Local title" }, { ...base, title: "[Review] Read paper" }),
    { value: { ...base, title: "[Review] Local title" }, conflicts: [] },
  );
  assert.deepEqual(
    mergeReminderFields(
      { ...base, title: "[Doing] Read paper" },
      { ...base, title: "[Review] Read paper" },
      { ...base, title: "[Doing] Phone title" },
    ),
    { value: { ...base, title: "[Review] Phone title" }, conflicts: [] },
  );
  assert.deepEqual(
    mergeReminderFields(base, { ...base, title: "[Doing] Read paper" }, { ...base, title: "[Review] Read paper" })
      .conflicts,
    ["stage"],
  );
});

test.each([
  ["backlog", "Read paper"],
  ["doing", "[Doing] Read paper"],
  ["review", "[Review] Read paper"],
] as const)("new %s tasks export stage only in the Apple title", async (stage, title) => {
  const source = setTaskBoardStage(taskSource(), stage);
  const h = setup({ "paper.md": source }, []);
  const result = await syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports);
  assert.equal(h.remote.get("r1")!.title, title);
  assert.equal(h.tasks()[0].title, "Read paper");
  assert.equal(h.tasks()[0].stage ?? "backlog", stage);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(result.state.links[ID].base.title, title);
  assert.equal(h.saves[0].pendingCreate?.fields.title, title);
  assert.ok(!JSON.stringify(h.requests).includes(ID));
});

test.each(["doing", "review"] as const)(
  "legacy unprefixed %s pairings retain their local stage and merge phone title edits",
  async (stage) => {
    const h = setup({ "paper.md": setTaskBoardStage(taskSource(), stage) }, [reminder({ title: "Phone title" })]);
    const result = await syncReminders(linkedState(), h.tasks(), h.ports);
    assert.equal(h.tasks()[0].title, "Phone title");
    assert.equal(h.tasks()[0].stage ?? "backlog", stage);
    assert.equal(h.remote.get("r1")!.title, `[${stage === "doing" ? "Doing" : "Review"}] Phone title`);
    const request = h.requests.find((item) => item.type === "upsert");
    assert.ok(request?.type === "upsert");
    assert.deepEqual(request.expected, reminder({ title: "Phone title" }));
    assert.equal(result.state.links[ID].base.title, h.remote.get("r1")!.title);
    assert.ok(h.files.get("paper.md")!.endsWith("Keep this body.\n"));
  },
);

test("adding, changing and removing Apple prefixes changes only the Obim stage", async () => {
  const h = setup();
  let state = linkedState();
  for (const [title, stage] of [
    ["[Doing] Read paper", "doing"],
    ["[Review] Read paper", "review"],
    ["Read paper", "backlog"],
  ] as const) {
    h.remote.set("r1", { ...h.remote.get("r1")!, title });
    state = (await syncReminders(state, h.tasks(), h.ports)).state;
    assert.equal(h.tasks()[0].stage ?? "backlog", stage);
    assert.equal(h.tasks()[0].title, "Read paper");
    assert.equal(h.remote.get("r1")!.title, title);
  }
  assert.ok(h.requests.every((request) => request.type === "snapshot"));
});

test("moving Obim tasks between active stages updates only Apple prefixes", async () => {
  const h = setup();
  let state = linkedState();
  for (const [stage, title] of [
    ["doing", "[Doing] Read paper"],
    ["review", "[Review] Read paper"],
    ["backlog", "Read paper"],
  ] as const) {
    h.files.set("paper.md", setTaskBoardStage(h.files.get("paper.md")!, stage));
    state = (await syncReminders(state, h.tasks(), h.ports)).state;
    assert.equal(h.remote.get("r1")!.title, title);
    assert.equal(h.tasks()[0].title, "Read paper");
  }
});

test.each([
  ["doing", false],
  ["doing", true],
  ["review", false],
  ["review", true],
] as const)(
  "new Apple %s reminders import clean titles and preserve stage (completed: %s)",
  async (stage, completed) => {
    const title = `[${stage === "doing" ? "Doing" : "Review"}] Read paper`;
    const h = setup({}, [reminder({ title, completed })]);
    let state = (await syncReminders({ ...linkedState(), links: {} }, [], h.ports)).state;
    assert.equal(h.tasks()[0].title, "Read paper");
    assert.equal(h.tasks()[0].stage, stage);
    assert.equal(h.tasks()[0].status, completed ? "done" : "open");
    assert.equal(h.remote.get("r1")!.title, title);
    if (completed) {
      h.remote.set("r1", { ...h.remote.get("r1")!, completed: false });
      state = (await syncReminders(state, h.tasks(), h.ports)).state;
      assert.equal(h.tasks()[0].status, "open");
      assert.equal(h.tasks()[0].stage, stage);
    }
    assert.equal(state.links[SECOND_ID].base.title, title);
    assert.ok(h.requests.every((request) => request.type === "snapshot"));
  },
);

test.each([
  ["doing", "Obim"],
  ["doing", "Apple"],
  ["review", "Obim"],
  ["review", "Apple"],
] as const)("completing and reopening %s tasks from %s retains their stage", async (stage, direction) => {
  const title = `[${stage === "doing" ? "Doing" : "Review"}] Read paper`;
  const h = setup({ "paper.md": setTaskBoardStage(taskSource(), stage) }, [reminder({ title })]);
  let state = linkedState();
  state.links[ID].base = { ...base, title };
  for (const completed of [true, false]) {
    if (direction === "Obim")
      h.files.set("paper.md", setTaskLifecycle(h.files.get("paper.md")!, completed ? "done" : "open"));
    else h.remote.set("r1", { ...h.remote.get("r1")!, completed });
    state = (await syncReminders(state, h.tasks(), h.ports)).state;
    assert.equal(h.tasks()[0].status, completed ? "done" : "open");
    assert.equal(h.tasks()[0].stage, stage);
    assert.equal(h.tasks()[0].title, "Read paper");
    assert.equal(h.remote.get("r1")!.completed, completed);
    assert.equal(h.remote.get("r1")!.title, title);
  }
});

test("independent Obim title and Apple stage changes merge, while conflicting stage changes preserve both copies", async () => {
  const merged = setup({ "paper.md": setTaskTitle(taskSource(), "Local title") }, [
    reminder({ title: "[Review] Read paper" }),
  ]);
  await syncReminders(linkedState(), merged.tasks(), merged.ports);
  assert.equal(merged.tasks()[0].title, "Local title");
  assert.equal(merged.tasks()[0].stage, "review");
  assert.equal(merged.remote.get("r1")!.title, "[Review] Local title");
  const conflictSource = setTaskBoardStage(taskSource(), "doing");
  const conflicting = setup({ "paper.md": conflictSource }, [reminder({ title: "[Review] Read paper" })]);
  await assert.rejects(syncReminders(linkedState(), conflicting.tasks(), conflicting.ports), /conflicting stage/u);
  assert.equal(conflicting.files.get("paper.md"), conflictSource);
  assert.equal(conflicting.remote.get("r1")!.title, "[Review] Read paper");
  assert.deepEqual(conflicting.writes, []);
  assert.deepEqual(conflicting.saves, []);
});

test.each(["[Blocked] Read paper", "Read [Doing] paper", "[doing] Read paper"])(
  "unknown or non-leading stage text stays in imported titles: %s",
  async (title) => {
    const h = setup({}, [reminder({ title })]);
    await syncReminders({ ...linkedState(), links: {} }, [], h.ports);
    assert.equal(h.tasks()[0].title, title);
    assert.equal(h.tasks()[0].stage ?? "backlog", "backlog");
    assert.equal(h.remote.get("r1")!.title, title);
  },
);

test.each([
  "[Doing]",
  "[Review] ",
  "[Doing]   ",
  "[Review] [Doing] Read paper",
  "[Doing]  [Review] Report",
  " [Doing] Report",
])("invalid stage prefixes stop before planning or creating notes: %j", async (title) => {
  const h = setup({}, [reminder({ title })]);
  let planned = false;
  h.ports.planPath = async () => {
    planned = true;
    return "planned.md";
  };
  await assert.rejects(syncReminders({ ...linkedState(), links: {} }, [], h.ports), /stage prefix/u);
  assert.equal(planned, false);
  assert.equal(h.files.size, 0);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.saves, []);
  assert.equal(h.remote.get("r1")!.title, title);
});

test("literal reserved prefixes in Obim titles stop sync without rewriting authored text", async () => {
  const source = createTaskMarkdown({ taskName: "[Doing] Literal title", project: "Research" });
  const h = setup({ "paper.md": source }, []);
  await assert.rejects(
    syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports),
    /reserved Reminders stage prefix/u,
  );
  assert.equal(h.files.get("paper.md"), source);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.saves, []);
  assert.equal(h.remote.size, 0);
});

test.each(["[Doing]", "[Review] ", "[Doing] [Review] Literal", " [Doing] Literal"])(
  "a deliberate clean rename recovers a legacy malformed-prefix baseline: %j",
  async (title) => {
    const source = setTaskTitle(taskSource(), "Renamed clean title");
    const rawReminder = reminder({ title });
    const h = setup({ "paper.md": source }, [rawReminder]);
    const state = linkedState();
    state.links[ID].base = { ...base, title };
    const result = await syncReminders(state, h.tasks(), h.ports);
    assert.equal(h.files.get("paper.md"), source);
    assert.equal(h.tasks()[0].title, "Renamed clean title");
    assert.equal(h.remote.get("r1")!.title, "Renamed clean title");
    assert.equal(result.state.version, state.version);
    assert.equal(result.state.links[ID].reminderId, state.links[ID].reminderId);
    assert.equal(result.state.links[ID].base.title, "Renamed clean title");
    const request = h.requests.find((item) => item.type === "upsert");
    assert.ok(request?.type === "upsert");
    assert.deepEqual(request.expected, rawReminder);
    assert.deepEqual(h.writes, ["reminder"]);

    const changed = setup({ "paper.md": source }, [reminder({ title: "[Review] [Doing] Changed" })]);
    await assert.rejects(syncReminders(state, changed.tasks(), changed.ports), /stage prefix/u);
    assert.equal(changed.files.get("paper.md"), source);
    assert.equal(changed.remote.get("r1")!.title, "[Review] [Doing] Changed");
    assert.deepEqual(changed.writes, []);
    assert.deepEqual(changed.saves, []);
  },
);

test("prefixed deletion baselines use the unchanged raw Apple title and revision guard", async () => {
  const title = "[Review] Read paper";
  const state = confirmedDeletionState();
  state.links[ID].base = { ...base, title };
  const h = setup({}, [reminder({ title })]);
  await syncReminders(state, [], h.ports);
  const request = h.requests.find((item) => item.type === "delete");
  assert.ok(request?.type === "delete");
  assert.deepEqual(request.expected, reminder({ title }));
  const changed = setup({}, [reminder({ title: "[Doing] Read paper" })]);
  await assert.rejects(syncReminders(state, [], changed.ports), /changed in Reminders/u);
  assert.equal(changed.remote.size, 1);
  assert.deepEqual(changed.writes, []);
});

test("interrupted incoming prefixed creation restores a clean completed note with its active stage", async () => {
  const fields = { ...base, title: "[Review] Read paper", completed: true };
  const h = setup({}, [reminder(fields)]);
  const state: RemindersSyncState = {
    ...linkedState(),
    links: {},
    pendingCreate: {
      direction: "to-obim",
      taskId: SECOND_ID,
      path: "planned.md",
      fields,
      reminderId: "r1",
      externalId: "server-r1",
    },
  };
  const result = await syncReminders(state, [], h.ports);
  assert.equal(h.files.size, 1);
  assert.equal(h.tasks()[0].title, "Read paper");
  assert.equal(h.tasks()[0].stage, "review");
  assert.equal(h.tasks()[0].status, "done");
  assert.equal(result.state.links[SECOND_ID].base.title, fields.title);
  assert.equal(result.state.pendingCreate, undefined);
  assert.deepEqual(h.writes, ["create-note"]);
});

test("interrupted outbound prefixed creation keeps its raw recovery journal and never retries automatically", async () => {
  const source = setTaskBoardStage(taskSource(), "doing");
  const h = setup({ "paper.md": source }, []);
  const original = h.ports.apple;
  h.ports.apple = async (request) => {
    const response = await original(request);
    if (request.type === "upsert") throw new Error("Lost response after Apple saved");
    return response;
  };
  await assert.rejects(syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports), /Lost response/u);
  const journal = h.saves.at(-1)!;
  assert.equal(journal.pendingCreate?.fields.title, "[Doing] Read paper");
  assert.equal(h.remote.get("r1")!.title, "[Doing] Read paper");
  assert.equal(h.files.get("paper.md"), source);
  await assert.rejects(syncReminders(journal, h.tasks(), h.ports), /Select its existing reminder/u);
  assert.equal(h.requests.filter((request) => request.type === "upsert").length, 1);
});

test("applying reminder changes preserves Markdown and cancelled status, and rejects concurrent project edits", () => {
  const source = setTaskLifecycle(taskSource(), "cancelled");
  const task = parseTaskMarkdown(source, taskFile("paper.md"))!;
  const changed = applyReminderFields(
    source,
    task,
    { ...base, completed: true, title: "New title" },
    "Research",
    ID,
    taskReminderFields(task, "a"),
  );
  assert.equal(parseTaskMarkdown(changed, task)!.status, "cancelled");
  assert.ok(changed.endsWith("# My notes\n\nKeep this body.\n"));
  assert.throws(
    () =>
      applyReminderFields(
        setTaskBoardProject(source, "Home"),
        task,
        base,
        "Research",
        ID,
        taskReminderFields(task, "a"),
      ),
    /changed while syncing/u,
  );
  assert.throws(() => readRemindersSyncId("---\ntype: task\nreminders-id: broken\n---\n"), /invalid/u);
});

test("an unchanged established pairing performs no native mutations or persistence writes", async () => {
  const h = setup();
  await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.deepEqual(h.writes, []);
  assert.equal(h.saves.length, 0);
});

test("deleting a note cannot erase a phone-only notes or alarm revision", async () => {
  const h = setup({}, [reminder({ revision: "2" })]);
  await assert.rejects(syncReminders(confirmedDeletionState(), [], h.ports), /newer or unverified Reminders content/u);
  assert.equal(
    h.requests.some((request) => request.type === "delete"),
    false,
  );
  assert.equal(h.remote.has("r1"), true);
});

test("local-only Markdown and native opaque revisions enroll without rewriting either side", async () => {
  const h = setup({ "paper.md": taskSource() + "Additional authored body\n" }, [reminder({ revision: "2" })]);
  const result = await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.equal(result.state.links[ID].revision, "2");
  assert.equal(result.state.links[ID].sourceHash, await remindersContentHash(h.files.get("paper.md")!));
  assert.deepEqual(h.writes, []);
  assert.equal(
    h.requests.some((request) => request.type !== "snapshot"),
    false,
  );
});

test("new task identities remain local and outgoing creation is journaled before Apple is called", async () => {
  const h = setup(
    { "paper.md": createTaskMarkdown({ taskName: base.title, project: "Research", dueDate: base.dueDate }) },
    [],
  );
  const result = await syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports);
  assert.deepEqual(h.writes.slice(0, 2), ["note", "reminder"]);
  assert.equal(readRemindersSyncId(h.files.get("paper.md")!), SECOND_ID);
  assert.equal(h.saves[0].pendingCreate?.direction, "to-apple");
  assert.equal(h.saves.at(-1)!.pendingCreate, undefined);
  assert.equal(result.state.links[SECOND_ID].reminderId, "r1");
  assert.ok(!JSON.stringify(h.requests).includes(SECOND_ID));
  assert.ok(!JSON.stringify(h.requests).includes("obim-task"));
});

test("interrupted outgoing creation stops instead of matching by title or creating again", async () => {
  const h = setup({ "paper.md": taskSource() }, []);
  const state = { ...linkedState(), links: {} };
  const original = h.ports.apple;
  h.ports.apple = async (request) => {
    const response = await original(request);
    if (request.type === "upsert") throw new Error("Lost response after Apple saved");
    return response;
  };
  await assert.rejects(syncReminders(state, h.tasks(), h.ports), /Lost response/u);
  const journal = h.saves.at(-1)!;
  assert.equal(journal.pendingCreate?.direction, "to-apple");
  const count = h.remote.size;
  await assert.rejects(syncReminders(journal, h.tasks(), h.ports), /Select its existing reminder or confirm a retry/u);
  assert.equal(h.remote.size, count);
  assert.equal(h.requests.filter((request) => request.type === "upsert").length, 1);
});

test("a failed outgoing journal checkpoint prevents Apple creation", async () => {
  const h = setup({ "paper.md": taskSource() }, []);
  h.ports.save = async () => {
    throw new Error("disk full");
  };
  await assert.rejects(syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports), /disk full/u);
  assert.equal(h.remote.size, 0);
  assert.deepEqual(h.writes, []);
});

test("new phone reminders are imported without modifying Apple fields", async () => {
  const h = setup({}, [reminder({ calendarId: "b", completed: true, priority: "high" })]);
  await syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports);
  assert.deepEqual(h.writes, ["create-note"]);
  assert.equal(h.tasks()[0].project, "Home");
  assert.equal(h.tasks()[0].status, "done");
  assert.equal(h.tasks()[0].priority, "high");
  assert.equal(h.saves[0].pendingCreate?.direction, "to-obim");
  assert.ok(!JSON.stringify(h.requests).includes(SECOND_ID));
});

test("an interrupted incoming note creation recovers its exact path and local identity", async () => {
  const h = setup({});
  const source = taskSource(SECOND_ID);
  h.files.set("planned.md", source);
  const state: RemindersSyncState = {
    ...linkedState(),
    links: {},
    pendingCreate: {
      direction: "to-obim",
      taskId: SECOND_ID,
      path: "planned.md",
      fields: base,
      reminderId: "r1",
      externalId: "server-r1",
    },
  };
  const result = await syncReminders(state, [], h.ports);
  assert.equal(h.files.size, 1);
  assert.equal(result.state.links[SECOND_ID].path, "planned.md");
  assert.equal(result.state.pendingCreate, undefined);
  assert.deepEqual(h.writes, []);
});

test("phone deletion cancels the note and does not recreate the reminder", async () => {
  const h = setup({ "paper.md": taskSource() }, []);
  const result = await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.equal(h.tasks()[0].status, "cancelled");
  assert.equal(result.state.links[ID].detached, true);
  await syncReminders(result.state, h.tasks(), h.ports);
  assert.equal(h.remote.size, 0);
  assert.ok(h.files.get("paper.md")!.includes("Keep this body."));
});

test("deleting a task removes its reminder but a surviving non-task note is preserved", async () => {
  const h = setup({});
  const result = await syncReminders(confirmedDeletionState(), [], h.ports);
  assert.equal(h.remote.size, 0);
  assert.equal(result.state.links[ID].detached, true);
  const surviving = setup({ "paper.md": "# A regular note" });
  await syncReminders(linkedState(), [], surviving.ports);
  assert.equal(surviving.remote.size, 1);
  assert.deepEqual(surviving.writes, []);
});

test("edits to different fields sync in both directions without changing the note body", async () => {
  const h = setup({ "paper.md": setTaskTitle(taskSource(), "Local title") }, [reminder({ dueDate: "2026-11-04" })]);
  await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.equal(h.tasks()[0].dueDate, "2026-11-04");
  assert.equal(h.remote.get("r1")!.title, "Local title");
  assert.ok(h.files.get("paper.md")!.includes("Keep this body."));
});

test("conflicting edits leave both copies untouched and do not advance the baseline", async () => {
  const h = setup({ "paper.md": setTaskTitle(taskSource(), "Local") }, [reminder({ title: "Phone" })]);
  await assert.rejects(syncReminders(linkedState(), h.tasks(), h.ports), /conflicting title/u);
  assert.deepEqual(h.writes, []);
  assert.equal(h.saves.length, 0);
  assert.equal(h.tasks()[0].title, "Local");
  assert.equal(h.remote.get("r1")!.title, "Phone");
});

test("project/list moves update membership in either direction", async () => {
  const local = setup({ "paper.md": setTaskBoardProject(taskSource(), "Home") });
  await syncReminders(linkedState(), local.tasks(), local.ports);
  assert.equal(local.remote.get("r1")!.calendarId, "b");
  const phone = setup(undefined, [reminder({ calendarId: "b" })]);
  await syncReminders(linkedState(), phone.tasks(), phone.ports);
  assert.equal(phone.tasks()[0].project, "Home");
});

test("reassigning or unlinking/relinking a project's list moves the existing reminder", async () => {
  const h = setup();
  const state = linkedState();
  state.mappings = [{ project: "Research", calendarId: "b" }];
  const result = await syncReminders(state, h.tasks(), h.ports);
  assert.equal(h.remote.get("r1")!.calendarId, "b");
  assert.equal(result.state.links[ID].detached, undefined);
  const unlinked = setup();
  const disabledMapping = { ...linkedState(), mappings: [] };
  await syncReminders(disabledMapping, unlinked.tasks(), unlinked.ports);
  assert.deepEqual(unlinked.writes, []);
  await syncReminders(state, unlinked.tasks(), unlinked.ports);
  assert.equal(unlinked.remote.get("r1")!.calendarId, "b");
});

test("moving a reminder outside linked lists detaches it without creating another copy", async () => {
  const h = setup(undefined, [reminder({ calendarId: "outside" })]);
  const result = await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.equal(result.state.links[ID].detached, true);
  assert.deepEqual(h.writes, []);
  await syncReminders(result.state, h.tasks(), h.ports);
  assert.equal(h.remote.size, 1);
});

test("dirty tasks are left alone, and duplicate task identities stop all writes", async () => {
  const h = setup();
  h.dirty.add("/notes/paper.md");
  await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.deepEqual(h.writes, []);
  const duplicate = setup({ "paper.md": taskSource(), "copy.md": taskSource() });
  await assert.rejects(syncReminders(linkedState(), duplicate.tasks(), duplicate.ports), /Two task notes/u);
  assert.deepEqual(duplicate.writes, []);
});

test("list disappearance during the full snapshot never infers reminder deletions", async () => {
  const h = setup();
  const original = h.ports.apple;
  let reads = 0;
  h.ports.apple = async (request) => {
    if (request.type === "snapshot" && ++reads === 2) h.lists([]);
    return original(request);
  };
  await assert.rejects(syncReminders(linkedState(), h.tasks(), h.ports), /became unavailable/u);
  assert.deepEqual(h.writes, []);
});

test("workspace changes during native reads stop before any mutation", async () => {
  const h = setup();
  const original = h.ports.apple;
  h.ports.apple = async (request) => {
    const result = await original(request);
    h.invalidate();
    return result;
  };
  await assert.rejects(syncReminders(linkedState(), h.tasks(), h.ports), /workspace changed/u);
  assert.deepEqual(h.writes, []);
});

test("an unreadable task path cannot be mistaken for a task deletion", async () => {
  const h = setup({});
  h.ports.exists = async () => {
    throw new Error("Permission denied");
  };
  await assert.rejects(syncReminders(linkedState(), [], h.ports), /Permission denied/u);
  assert.deepEqual(h.writes, []);
  assert.equal(h.remote.size, 1);
});

test("a provider temporarily hiding a note cannot erase its Apple reminder without an app deletion intent", async () => {
  const h = setup({});
  await assert.rejects(syncReminders(linkedState(), [], h.ports), /without a confirmed Obim deletion/u);
  assert.equal(h.remote.has("r1"), true);
  assert.equal(
    h.requests.some((request) => request.type === "delete"),
    false,
  );
});

test("restoring a note cancels its old deletion intent before a later missing-file incident", async () => {
  const h = setup();
  const restored = await syncReminders(confirmedDeletionState(), h.tasks(), h.ports);
  assert.deepEqual(restored.state.taskDeletionIntents, []);
  h.files.delete("paper.md");
  await assert.rejects(syncReminders(restored.state, [], h.ports), /without a confirmed Obim deletion/u);
  assert.equal(h.remote.has("r1"), true);
});

test("restoring a task under a new filename cancels deletion using its existing path", async () => {
  const restoredPath = "Restored/paper.md";
  const h = setup({ [restoredPath]: taskSource() });
  const save = h.ports.save;
  h.ports.save = async (state) => {
    if (!state.taskDeletionIntents?.includes(ID)) {
      assert.ok(h.files.has(state.links[ID].path), "cancellation must point to the restored file");
    }
    await save(state);
  };
  const restored = await syncReminders(confirmedDeletionState(), h.tasks(), h.ports);
  assert.equal(restored.state.links[ID].path, restoredPath);
  assert.deepEqual(restored.state.taskDeletionIntents, []);
  assert.ok(h.remote.has("r1"));
  assert.ok(!h.requests.some((request) => request.type === "delete"));
});

test.each([{ title: "Edited on iPhone" }, { calendarId: "b" }])(
  "deleting a local note cannot erase unsynced reminder edits or moves (%j)",
  async (changes) => {
    const h = setup({}, [reminder(changes)]);
    await assert.rejects(
      syncReminders(confirmedDeletionState(), [], h.ports),
      /Restore the Obim note or delete the reminder/u,
    );
    assert.deepEqual(h.writes, []);
    assert.equal(h.saves.length, 0);
    assert.equal(h.remote.size, 1);
    assert.equal(h.files.size, 0);
  },
);

test("a changed Apple server identity reports conflict without importing a duplicate task", async () => {
  const h = setup(undefined, [reminder({ externalId: "other-item" })]);
  await assert.rejects(syncReminders(linkedState(), h.tasks(), h.ports), /different item/u);
  assert.equal(h.files.size, 1);
  assert.deepEqual(h.writes, []);
});

test("v1 checkpoints migrate locally and legacy marker cleanup preserves the native pairing", async () => {
  const migrated = migrateRemindersSyncState({ ...linkedState(), version: 1 });
  assert.equal(migrated.version, 2);
  assert.equal(migrated.legacyCleanup, true);
  const h = setup(undefined, [reminder({ legacySyncId: ID })]);
  const result = await syncReminders(migrated, h.tasks(), h.ports);
  assert.deepEqual(h.writes, ["clean-marker"]);
  assert.equal(h.remote.get("r1")!.legacySyncId, undefined);
  assert.equal(result.state.links[ID].reminderId, "r1");
  assert.equal(result.state.legacyCleanup, undefined);
  assert.equal(h.files.get("paper.md"), taskSource());
  assert.equal(h.requests.filter((request) => request.type === "upsert").length, 0);
});

test("Apple native identifiers can recover through a unique server identifier", async () => {
  const h = setup(undefined, [reminder({ id: "new-native-id" })]);
  const result = await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.equal(result.state.links[ID].reminderId, "new-native-id");
  assert.deepEqual(h.writes, []);
});

test("retired tag checkpoints migrate without changing other sync state or accepting invalid dates", () => {
  const previous = {
    ...linkedState(),
    pendingCreate: {
      direction: "to-apple",
      taskId: SECOND_ID,
      path: "new.md",
      fields: { ...base, tags: ["old-pending"] },
    },
  };
  previous.links[ID].base = Object.assign({}, previous.links[ID].base, { tags: ["old-baseline"] });
  const migrated = migrateRemindersSyncState(previous);
  assert.equal(Object.hasOwn(migrated.links[ID].base, "tags"), false);
  assert.equal(Object.hasOwn(migrated.pendingCreate!.fields, "tags"), false);
  assert.equal(migrated.links[ID].revision, previous.links[ID].revision);
  assert.equal(migrated.links[ID].sourceHash, previous.links[ID].sourceHash);
  assert.deepEqual(migrated.links[ID].base, base);
  assert.equal(Object.hasOwn(previous.links[ID].base, "tags"), true);
  assert.throws(
    () =>
      migrateRemindersSyncState({
        ...previous,
        links: { [ID]: { ...previous.links[ID], base: { ...base, dueDate: "2026-02-30" } } },
      }),
    /invalid/u,
  );
});

test.each([false, true])(
  "remote field edits and project moves preserve local tags (old checkpoint: %s)",
  async (oldCheckpoint) => {
    const source = setTaskTags(taskSource(), ["Work", "personal"]);
    const h = setup({ "paper.md": source }, [
      reminder({ title: "Phone title", dueDate: "2026-11-12", priority: "high", completed: true, calendarId: "b" }),
    ]);
    const state = linkedState();
    if (oldCheckpoint) state.links[ID].base = Object.assign({}, state.links[ID].base, { tags: ["retired-remote-tag"] });
    const result = await syncReminders(state, h.tasks(), h.ports);
    assert.deepEqual(h.tasks()[0].tags, ["Work", "personal"]);
    assert.equal(h.tasks()[0].title, "Phone title");
    assert.equal(h.tasks()[0].project, "Home");
    assert.equal(h.tasks()[0].status, "done");
    assert.ok(h.files.get("paper.md")!.includes("Keep this body."));
    assert.equal(Object.hasOwn(result.state.links[ID].base, "tags"), false);
    assert.equal(
      h.requests.some((request) => request.type === "upsert"),
      false,
    );
  },
);

test("initial enrollment preserves local tags and never sends them to Apple", async () => {
  const source = setTaskTags(taskSource(), ["keep-local"]);
  const h = setup({ "paper.md": source }, []);
  const result = await syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports);
  assert.deepEqual(h.tasks()[0].tags, ["keep-local"]);
  const request = h.requests.find((request) => request.type === "upsert");
  assert.ok(request?.type === "upsert");
  assert.equal(Object.hasOwn(request.reminder, "tags"), false);
  assert.equal(Object.hasOwn(result.state.links[ID].base, "tags"), false);
});

test("local tag edits stay local when a task moves to another linked project", async () => {
  const source = setTaskBoardProject(setTaskTags(taskSource(), ["local-edit"]), "Home");
  const h = setup({ "paper.md": source });
  const result = await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.equal(h.remote.get("r1")!.calendarId, "b");
  assert.deepEqual(h.tasks()[0].tags, ["local-edit"]);
  assert.equal(Object.hasOwn(result.state.links[ID].base, "tags"), false);
  assert.ok(
    h.requests
      .filter((request) => request.type === "upsert")
      .every((request) => !Object.hasOwn(request.reminder, "tags")),
  );
});

test("deleting a project preserves its Apple list while unrelated project tasks continue syncing", async () => {
  const h = setup({
    "paper.md": setTaskBoardProject(taskSource(), "Inbox"),
    "active.md": createTaskMarkdown({ taskName: "Active task", project: "Inbox" }),
  });
  const state = linkedState();
  state.mappings = [
    { project: "Research", calendarId: "a", detached: true },
    { project: "Inbox", calendarId: "b" },
  ];
  await syncReminders(state, h.tasks(), h.ports);
  assert.equal(h.remote.get("r1")!.calendarId, "a");
  assert.equal(h.tasks().find((task) => task.relativePath === "paper.md")!.project, "Inbox");
  assert.ok([...h.remote.values()].some((item) => item.title === "Active task" && item.calendarId === "b"));
  assert.equal(h.requests.filter((request) => request.type === "upsert" && request.reminder.id === "r1").length, 0);
});

test.each([false, true])(
  "two active local tasks cannot own the same native or server reminder identity (%s)",
  async (serverOnly) => {
    const h = setup();
    const state = linkedState();
    state.links[SECOND_ID] = {
      ...state.links[ID],
      path: "other.md",
      reminderId: serverOnly ? "other-native-id" : "r1",
    };
    assert.equal(validateRemindersSyncState(state), false);
    await assert.rejects(syncReminders(state, h.tasks(), h.ports), /duplicate native reminder pairings/u);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.writes, []);
  },
);

test("section-mode tags merge independent additions and removals on both sides", async () => {
  const source = setTaskTags(taskSource(), ["keep", "local"]);
  const state = linkedState();
  state.links[ID].base = { ...state.links[ID].base, tags: ["keep", "remove"] };
  const h = setup({ "paper.md": source }, [reminder({ tags: ["keep", "remove", "remote"] })]);
  h.ports.syncTags = true;
  const result = await syncReminders(state, h.tasks(), h.ports);
  assert.deepEqual(h.tasks()[0].tags, ["keep", "local", "remote"]);
  assert.deepEqual(h.remote.get("r1")!.tags, ["keep", "local", "remote"]);
  assert.deepEqual(result.state.links[ID].base.tags, ["keep", "local", "remote"]);
  assert.match(h.files.get("paper.md")!, /Keep this body/);
});

test("section-mode removing native tags updates Obim without replacing its note body", async () => {
  const source = setTaskTags(taskSource(), ["remove", "keep"]);
  const state = linkedState();
  state.links[ID].base = { ...state.links[ID].base, tags: ["keep", "remove"] };
  const h = setup({ "paper.md": source }, [reminder({ tags: ["keep"] })]);
  h.ports.syncTags = true;
  await syncReminders(state, h.tasks(), h.ports);
  assert.deepEqual(h.tasks()[0].tags, ["keep"]);
  assert.equal(h.writes.includes("reminder"), false);
  assert.match(h.files.get("paper.md")!, /Keep this body/);
});

test("section-mode outgoing creation includes native tags and stores them in its durable journal", async () => {
  const h = setup({ "paper.md": setTaskTags(taskSource(undefined), ["Work", "local"]) }, []);
  h.ports.syncTags = true;
  const result = await syncReminders(
    {
      ...emptyRemindersSyncState(),
      enabled: true,
      sourceId: "icloud",
      mappings: [{ project: "Research", calendarId: "a" }],
    },
    h.tasks(),
    h.ports,
  );
  assert.deepEqual(h.saves.find((item) => item.pendingCreate)?.pendingCreate?.fields.tags, ["local", "Work"]);
  assert.deepEqual(Object.values(result.state.links)[0].base.tags, ["local", "Work"]);
});

test("section-mode imports incoming native tags and preserves them across completion and reopening", async () => {
  const h = setup({}, [reminder({ title: "[Doing] Native task", tags: ["native"], completed: true })]);
  h.ports.syncTags = true;
  const first = await syncReminders(
    {
      ...emptyRemindersSyncState(),
      enabled: true,
      sourceId: "icloud",
      mappings: [{ project: "Research", calendarId: "a" }],
    },
    h.tasks(),
    h.ports,
  );
  assert.deepEqual(h.tasks()[0].tags, ["native"]);
  assert.equal(h.tasks()[0].status, "done");
  h.remote.set("r1", { ...h.remote.get("r1")!, completed: false });
  const second = await syncReminders(first.state, h.tasks(), h.ports);
  assert.equal(h.tasks()[0].stage, "doing");
  assert.equal(h.tasks()[0].status, "open");
  assert.deepEqual(second.state.links[SECOND_ID].base.tags, ["native"]);
});

test("section-mode unknown tags are never treated as an empty remote tag set", async () => {
  const h = setup({ "paper.md": setTaskTags(taskSource(), ["keep"]) }, [reminder()]);
  h.ports.syncTags = true;
  await assert.rejects(() => syncReminders(linkedState(), h.tasks(), h.ports), /metadata is unavailable/);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.tasks()[0].tags, ["keep"]);
});

test("section-mode rejects unsupported local tag names before native writes", async () => {
  const h = setup({ "paper.md": setTaskTags(taskSource(), ["two words"]) }, [reminder({ tags: [] })]);
  h.ports.syncTags = true;
  await assert.rejects(() => syncReminders(linkedState(), h.tasks(), h.ports), /single words/);
  assert.equal(h.writes.includes("reminder"), false);
  assert.deepEqual(h.tasks()[0].tags, ["two words"]);
});

test("section-mode malformed authored tags cannot clear native tags or lose the authored value", async () => {
  for (const raw of ["[work, 42]", "42", "null", "{ name: work }", "[work, null]"]) {
    const source = taskSource().replace("---\n", `---\ntags: ${raw}\n`);
    const state = linkedState();
    state.links[ID].base.tags = ["work"];
    const h = setup({ "paper.md": source }, [reminder({ tags: ["work"] })]);
    h.ports.syncTags = true;
    await assert.rejects(() => syncReminders(state, h.tasks(), h.ports), /tags before syncing/);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.remote.get("r1")!.tags, ["work"]);
    assert.equal(h.files.get("paper.md"), source);
    assert.equal(
      h.requests.some((request) => request.type !== "snapshot"),
      false,
    );
  }
});

test("section-mode checkpoint cloning preserves tag baselines while legacy migration still removes them", () => {
  const state = linkedState();
  state.links[ID].base = { ...state.links[ID].base, tags: ["native"] };
  assert.deepEqual(migrateRemindersSyncState(state, true).links[ID].base.tags, ["native"]);
  assert.equal(migrateRemindersSyncState(state).links[ID].base.tags, undefined);
  assert.deepEqual(state.links[ID].base.tags, ["native"]);
});

test("legacy migration ignores obsolete tag shapes before native section tag validation", () => {
  for (const version of [1, 2]) {
    for (const tags of [["two words"], ["#old-tag"], { obsolete: true }]) {
      const saved = {
        ...linkedState(),
        version,
        links: { [ID]: { ...linkedState().links[ID], base: { ...base, tags } } },
        pendingCreate: { direction: "to-apple", taskId: SECOND_ID, path: "new.md", fields: { ...base, tags } },
        pendingContainerDeletion: {
          project: "Research",
          calendarId: "a",
          sourceId: "icloud",
          expectedTitle: "Research",
          direction: "to-apple",
          confirmed: true,
          tasks: [],
          trashedPaths: [],
          expectedReminders: [{ ...reminder(), tags }],
        },
      };
      const migrated = migrateRemindersSyncState(saved);
      assert.equal(migrated.links[ID].base.tags, undefined);
      assert.equal(migrated.pendingCreate?.fields.tags, undefined);
      assert.equal(migrated.pendingContainerDeletion?.expectedReminders[0].tags, undefined);
      assert.equal(migrated.version, 2);
      assert.deepEqual(saved.links[ID].base.tags, tags);
      assert.throws(() => migrateRemindersSyncState(saved, true), /invalid/);
    }
  }
});

test("notes body helpers preserve exact Markdown and frontmatter while excluding local metadata", () => {
  const prefix = "---\r\ntype: task\r\ntitle: Title\r\nprivate-field: keep\r\n---\r\n";
  const notes = "# Title\r\n\r\n- [ ] Child\r\nUnicode 📝 zażółć\r\n\tindent  \r\n\r\n";
  assert.equal(readReminderNotes(prefix + notes), notes);
  const changed = "---\nthis is body text, not metadata\n---\n\n";
  assert.equal(setReminderNotes(prefix + notes, changed), prefix + changed);
  assert.equal(readReminderNotes(setReminderNotes(prefix + notes, changed)), changed);
  assert.equal(setReminderNotes(prefix + notes, ""), prefix);
  assert.equal(readReminderNotes(setReminderNotes(prefix.slice(0, -2), notes)), notes);
  assert.throws(() => readReminderNotes("---\ntype: task\n"), /metadata/u);
});

test.each([
  ["", "Phone body\n", "Phone body\n"],
  ["Local body\n", "", "Local body\n"],
  ["Same body\n", "Same body\n", "Same body\n"],
  ["", "", ""],
])("unknown notes baseline pairs populated/equal text without guessing: %j / %j", (local, remote, expected) => {
  const merged = mergeReminderFields(base, { ...base, notes: local }, { ...base, notes: remote });
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.value.notes, expected);
});

test("unknown differing nonempty notes and simultaneous edits require review", () => {
  assert.deepEqual(mergeReminderFields(base, { ...base, notes: "Local" }, { ...base, notes: "Apple" }).conflicts, [
    "notes",
  ]);
  assert.deepEqual(
    mergeReminderFields({ ...base, notes: "Original" }, { ...base, notes: "Local" }, { ...base, notes: "Apple" })
      .conflicts,
    ["notes"],
  );
  assert.throws(() => mergeReminderFields(base, { ...base, notes: "Local" }, base), /notes are unavailable/u);
});

test("notes export and incoming edits preserve exact Markdown metadata, stages and local UUIDs", async () => {
  const source = taskSource();
  const body = readReminderNotes(source);
  const h = setup({ "paper.md": source }, [reminder({ notes: "" })]);
  h.ports.syncNotes = true;
  let state = (await syncReminders(linkedState(), h.tasks(), h.ports)).state;
  assert.equal(h.remote.get("r1")!.notes, body);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(state.links[ID].base.notes, body);
  const request = h.requests.find((item) => item.type === "upsert");
  assert.ok(request?.type === "upsert");
  assert.equal(request.reminder.notes, body);
  assert.equal(request.reminder.notes.includes("reminders-id:"), false);
  const updated = "# Rich Markdown\n\n- [ ] Keep this checkbox\n\nzażółć 📝  \n";
  h.remote.set("r1", { ...h.remote.get("r1")!, notes: updated, title: "[Review] Updated" });
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(readReminderNotes(h.files.get("paper.md")!), updated);
  assert.equal(readRemindersSyncId(h.files.get("paper.md")!), ID);
  assert.equal(h.tasks()[0].stage, "review");
  assert.equal(h.tasks()[0].title, "Updated");
  assert.equal(state.links[ID].base.notes, updated);
  assert.equal(h.remote.get("r1")!.notes, updated);
});

test("notes clearing and edits propagate in both directions after a baseline", async () => {
  const notes = readReminderNotes(taskSource());
  const h = setup(undefined, [reminder({ notes })]);
  h.ports.syncNotes = true;
  let state = (await syncReminders(linkedState(), h.tasks(), h.ports)).state;
  h.files.set("paper.md", setReminderNotes(h.files.get("paper.md")!, ""));
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(h.remote.get("r1")!.notes, "");
  h.files.set("paper.md", setReminderNotes(h.files.get("paper.md")!, "Local after clear\n"));
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(h.remote.get("r1")!.notes, "Local after clear\n");
  h.remote.set("r1", { ...h.remote.get("r1")!, notes: "" });
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(readReminderNotes(h.files.get("paper.md")!), "");
  assert.equal(state.links[ID].base.notes, "");
});

test("unavailable notes, bootstrap conflicts, dirty buffers and later note conflicts do not write either side", async () => {
  for (const problem of ["unavailable", "bootstrap-conflict", "dirty", "conflict"] as const) {
    const source = taskSource();
    const body = readReminderNotes(source);
    const h = setup(undefined, [reminder({ ...(problem === "unavailable" ? {} : { notes: "Phone notes" }) })]);
    h.ports.syncNotes = true;
    const state = linkedState();
    if (problem === "dirty") h.dirty.add("/notes/paper.md");
    if (problem === "conflict") state.links[ID].base.notes = "Older notes";
    if (problem === "dirty") await syncReminders(state, h.tasks(), h.ports);
    else await assert.rejects(syncReminders(state, h.tasks(), h.ports), /notes/u);
    assert.equal(readReminderNotes(h.files.get("paper.md")!), body);
    assert.equal(h.files.get("paper.md"), source);
    assert.deepEqual(h.writes, []);
    assert.deepEqual(h.saves, []);
  }
});

test("an incoming reminder creates its exact body even when notes start with YAML fences", async () => {
  const notes = "---\ntitle: This is authored body\n---\n\n- [ ] Native notes\n";
  const h = setup({}, [reminder({ notes })]);
  h.ports.syncNotes = true;
  const result = await syncReminders({ ...linkedState(), links: {} }, [], h.ports);
  const created = [...h.files.values()][0];
  assert.equal(readReminderNotes(created), notes);
  assert.equal(h.tasks()[0].title, base.title);
  assert.equal(readRemindersSyncId(created), SECOND_ID);
  assert.equal(result.state.links[SECOND_ID].base.notes, notes);
});

test("notes changed while applying remote fields stop before replacing fresh local content", () => {
  const source = taskSource();
  const task = parseTaskMarkdown(source, taskFile("paper.md"))!;
  const local = taskReminderFields(task, "a", false, readReminderNotes(source));
  const newer = setReminderNotes(source, "Fresh editor notes\n");
  assert.throws(
    () => applyReminderFields(newer, task, { ...local, notes: "Incoming notes\n" }, "Research", ID, local),
    /changed while syncing/u,
  );
  assert.equal(readReminderNotes(newer), "Fresh editor notes\n");
});

test("authored legacy-looking markers are preserved during first export and repeated native scans", async () => {
  const notes = `Example literal [obim-task:${ID}]\n\nDo not strip this authored text.\n`;
  const source = setReminderNotes(taskSource(), notes);
  const h = setup({ "paper.md": source }, [reminder({ notes: "" })]);
  h.ports.syncNotes = true;
  let state = (await syncReminders(linkedState(), h.tasks(), h.ports)).state;
  h.remote.set("r1", { ...h.remote.get("r1")!, legacySyncId: ID });
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  const edited = notes + "Remote appended text\n";
  h.remote.set("r1", { ...h.remote.get("r1")!, notes: edited, title: "Phone title", legacySyncId: ID });
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(readReminderNotes(h.files.get("paper.md")!), edited);
  assert.equal(h.remote.get("r1")!.notes, edited);
  assert.equal(state.links[ID].base.notes, edited);
  assert.equal(h.tasks()[0].title, "Phone title");
  assert.equal(h.writes.includes("clean-marker"), false);
  assert.equal(readRemindersSyncId(h.files.get("paper.md")!), ID);
});

test("literal marker text in an established notes baseline survives a stale migration flag", async () => {
  const notes = `Example [obim-task:${ID}]\n`;
  const source = setReminderNotes(taskSource(), notes);
  const h = setup({ "paper.md": source }, [reminder({ notes, legacySyncId: ID })]);
  h.ports.syncNotes = true;
  const state = { ...linkedState(), legacyCleanup: true as const };
  state.links[ID].base.notes = notes;
  const result = await syncReminders(state, h.tasks(), h.ports);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(h.remote.get("r1")!.notes, notes);
  assert.equal(h.writes.includes("clean-marker"), false);
  assert.equal(result.state.legacyCleanup, undefined);
});

test("genuine v1 cleanup does not export removed bookkeeping back through a notes baseline", async () => {
  const source = taskSource();
  const notes = readReminderNotes(source);
  const h = setup({ "paper.md": source }, [reminder({ notes: notes + `[obim-task:${ID}]`, legacySyncId: ID })]);
  h.ports.syncNotes = true;
  const state = migrateRemindersSyncState({ ...linkedState(), version: 1, links: {} });
  const result = await syncReminders(state, h.tasks(), h.ports);
  assert.equal(h.remote.get("r1")!.notes, notes);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(result.state.links[ID].base.notes, notes);
  assert.deepEqual(h.writes, ["clean-marker"]);
});

test("new native notes and interrupted imports preserve their original notes baseline across restart", async () => {
  const notes = "Original imported notes\n";
  const h = setup({}, [reminder({ notes })]);
  h.ports.syncNotes = true;
  const save = h.ports.save;
  let interrupted = false;
  h.ports.save = async (next) => {
    await save(next);
    if (!next.pendingCreate && next.links[SECOND_ID] && !interrupted) {
      interrupted = true;
      throw new Error("interrupted after import");
    }
  };
  await assert.rejects(syncReminders({ ...linkedState(), links: {} }, [], h.ports), /interrupted/u);
  const checkpoint = h.saves.find((next) => next.pendingCreate?.direction === "to-obim")!;
  assert.equal(checkpoint.pendingCreate?.fields.notes, notes);
  h.remote.set("r1", { ...h.remote.get("r1")!, notes: "Phone changed after interruption\n" });
  h.ports.save = save;
  const result = await syncReminders(checkpoint, h.tasks(), h.ports);
  assert.equal(h.files.size, 1);
  assert.equal(readReminderNotes([...h.files.values()][0]), "Phone changed after interruption\n");
  assert.equal(result.state.links[SECOND_ID].base.notes, "Phone changed after interruption\n");
});

test("bootstrap does not reinterpret an existing authored marker as pre-notes migration bookkeeping", async () => {
  const notes = `Author text [obim-task:${ID}]\n`;
  const source = setReminderNotes(taskSource(), notes);
  const h = setup({ "paper.md": source }, [reminder({ notes, legacySyncId: ID })]);
  h.ports.syncNotes = true;
  const result = await syncReminders(linkedState(), h.tasks(), h.ports);
  assert.equal(result.state.links[ID].base.notes, notes);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(h.remote.get("r1")!.notes, notes);
  assert.deepEqual(h.writes, []);
});

test("outgoing creation journals its exact body before an uncertain native result and never retries automatically", async () => {
  const notes = "New local body\n- [ ] Keep checklist\n";
  const source = setReminderNotes(taskSource(undefined), notes);
  const h = setup({ "paper.md": source }, []);
  h.ports.syncNotes = true;
  const apple = h.ports.apple;
  h.ports.apple = async (request) => {
    const response = await apple(request);
    if (request.type === "upsert") throw new Error("lost native response");
    return response;
  };
  await assert.rejects(syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports), /lost native response/u);
  const pending = h.saves.findLast((next) => next.pendingCreate?.direction === "to-apple")!;
  assert.equal(pending.pendingCreate?.fields.notes, notes);
  assert.equal([...h.remote.values()][0].notes, notes);
  assert.equal(readReminderNotes(h.files.get("paper.md")!), notes);
  const count = h.requests.filter((request) => request.type === "upsert").length;
  h.ports.apple = apple;
  await assert.rejects(syncReminders(pending, h.tasks(), h.ports), /interrupted/u);
  assert.equal(h.requests.filter((request) => request.type === "upsert").length, count);
  assert.equal(h.remote.size, 1);
});

test("individual deletion protects shared notes even if a provider leaves its revision unchanged", async () => {
  const state = confirmedDeletionState();
  state.links[ID].base.notes = "Earlier safe notes";
  const h = setup({}, [reminder({ notes: "New phone notes" })]);
  h.ports.syncNotes = true;
  await assert.rejects(syncReminders(state, [], h.ports), /changed in Reminders/u);
  assert.equal(h.remote.get("r1")!.notes, "New phone notes");
  assert.deepEqual(h.writes, []);
});

test("unsupported local notes stop before assigning an ID or creating a journal", async () => {
  const source = setReminderNotes(
    createTaskMarkdown({ taskName: base.title, project: "Research", dueDate: base.dueDate }),
    "Authored NUL: \0\n",
  );
  const h = setup({ "paper.md": source }, []);
  h.ports.syncNotes = true;
  await assert.rejects(syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports), /unsupported text/u);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(readRemindersSyncId(h.files.get("paper.md")!), undefined);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.saves, []);
});

test("recovering a genuine pre-notes marker never manufactures a shared notes baseline", async () => {
  const source = setReminderNotes(taskSource(), "Local note\n");
  const h = setup({ "paper.md": source }, [reminder({ notes: `Apple note\n[obim-task:${ID}]`, legacySyncId: ID })]);
  h.ports.syncNotes = true;
  const state = migrateRemindersSyncState({ ...linkedState(), version: 1, links: {} });
  await assert.rejects(syncReminders(state, h.tasks(), h.ports), /conflicting notes/u);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(h.remote.get("r1")!.notes, "Apple note\n");
  assert.deepEqual(h.writes, ["clean-marker"]);
  assert.equal(h.saves[0].links[ID].base.notes, undefined);
  const next = h.saves.at(-1)!;
  assert.equal(next.links[ID].base.notes, undefined);
  await assert.rejects(syncReminders(next, h.tasks(), h.ports), /conflicting notes/u);
  assert.deepEqual(h.writes, ["clean-marker"]);
  assert.equal(h.remote.get("r1")!.notes, "Apple note\n");
});

test("a crash after marker identity checkpoint retains pre-notes cleanup and bootstrap safeguards", async () => {
  const source = setReminderNotes(taskSource(), "Local note\n");
  const h = setup({ "paper.md": source }, [reminder({ notes: `Apple note\n[obim-task:${ID}]`, legacySyncId: ID })]);
  h.ports.syncNotes = true;
  const save = h.ports.save;
  h.ports.save = async (next) => {
    await save(next);
    throw new Error("crash after pairing checkpoint");
  };
  const state = migrateRemindersSyncState({ ...linkedState(), version: 1, links: {} });
  await assert.rejects(syncReminders(state, h.tasks(), h.ports), /crash after pairing/u);
  assert.deepEqual(h.writes, []);
  assert.equal(h.saves[0].links[ID].base.notes, undefined);
  h.ports.save = save;
  await assert.rejects(syncReminders(h.saves[0], h.tasks(), h.ports), /conflicting notes/u);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(h.remote.get("r1")!.notes, "Apple note\n");
  assert.deepEqual(h.writes, ["clean-marker"]);
});

test("unverified incoming note bodies keep their journal and cannot become an outgoing clear on recovery", async () => {
  const notes = "Keep this Apple note\n";
  const h = setup({}, [reminder({ notes })]);
  h.ports.syncNotes = true;
  const create = h.ports.create;
  h.ports.create = async (...args) => {
    const task = await create(...args);
    h.files.set(task.relativePath, setReminderNotes(h.files.get(task.relativePath)!, ""));
    return task;
  };
  await assert.rejects(syncReminders({ ...linkedState(), links: {} }, [], h.ports), /could not be verified/u);
  const checkpoint = h.saves.at(-1)!;
  assert.equal(checkpoint.pendingCreate?.fields.notes, notes);
  assert.equal(checkpoint.links[SECOND_ID], undefined);
  h.ports.create = create;
  await assert.rejects(syncReminders(checkpoint, h.tasks(), h.ports), /interrupted import has different notes/u);
  assert.equal(h.remote.get("r1")!.notes, notes);
  assert.equal(
    h.requests.some((request) => request.type === "upsert"),
    false,
  );
  assert.equal(h.files.size, 1);
  assert.equal(readReminderNotes([...h.files.values()][0]), "");
});

test("already aligned recovered import bodies resume without replacing either copy", async () => {
  const notes = "Original import plan\n";
  const changed = "Changed but aligned\n";
  const source = setReminderNotes(taskSource(SECOND_ID), changed);
  const h = setup({ "planned.md": source }, [reminder({ notes: changed })]);
  h.ports.syncNotes = true;
  const state: RemindersSyncState = {
    ...linkedState(),
    links: {},
    pendingCreate: {
      direction: "to-obim",
      taskId: SECOND_ID,
      path: "planned.md",
      fields: { ...base, notes },
      reminderId: "r1",
      externalId: "server-r1",
    },
  };
  const result = await syncReminders(state, h.tasks(), h.ports);
  assert.equal(result.state.pendingCreate, undefined);
  assert.equal(result.state.links[SECOND_ID].base.notes, changed);
  assert.equal(h.files.get("planned.md"), source);
  assert.equal(h.remote.get("r1")!.notes, changed);
  assert.deepEqual(h.writes, []);
});

test("turning notes off preserves independent bodies while other fields sync and re-enabling detects conflicts", async () => {
  const original = readReminderNotes(taskSource());
  const h = setup(undefined, [reminder({ notes: original })]);
  h.ports.syncNotes = true;
  let state = (await syncReminders(linkedState(), h.tasks(), h.ports)).state;
  h.ports.syncNotes = false;
  h.files.set("paper.md", setTaskPriority(setReminderNotes(h.files.get("paper.md")!, "Private Obim body\r\n"), "high"));
  h.remote.set("r1", { ...h.remote.get("r1")!, title: "[Review] Phone title", notes: "Private Apple body\n" });
  const outgoingBefore = h.requests.length;
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(readReminderNotes(h.files.get("paper.md")!), "Private Obim body\r\n");
  assert.equal(h.remote.get("r1")!.notes, "Private Apple body\n");
  assert.equal(h.tasks()[0].title, "Phone title");
  assert.equal(h.tasks()[0].stage, "review");
  assert.equal(h.remote.get("r1")!.priority, "high");
  assert.equal(state.links[ID].base.notes, undefined);
  const request = h.requests.slice(outgoingBefore).find((item) => item.type === "upsert");
  assert.ok(request?.type === "upsert");
  assert.equal(request.reminder.notes, undefined);
  assert.equal(request.expected?.notes, "Private Apple body\n");
  const source = h.files.get("paper.md");
  const writes = [...h.writes];
  h.ports.syncNotes = true;
  await assert.rejects(syncReminders(state, h.tasks(), h.ports), /conflicting notes/u);
  assert.equal(h.files.get("paper.md"), source);
  assert.equal(h.remote.get("r1")!.notes, "Private Apple body\n");
  assert.deepEqual(h.writes, writes);
});

test("clearing notes on either side while sharing is off never clears the other side", async () => {
  const h = setup(undefined, [reminder({ notes: "Apple only" })]);
  h.ports.syncNotes = false;
  let state = (await syncReminders(linkedState(), h.tasks(), h.ports)).state;
  h.files.set("paper.md", setReminderNotes(h.files.get("paper.md")!, ""));
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(h.remote.get("r1")!.notes, "Apple only");
  h.files.set("paper.md", setReminderNotes(h.files.get("paper.md")!, "Obim only"));
  h.remote.set("r1", { ...h.remote.get("r1")!, notes: "" });
  await syncReminders(state, h.tasks(), h.ports);
  assert.equal(readReminderNotes(h.files.get("paper.md")!), "Obim only");
  assert.equal(h.remote.get("r1")!.notes, "");
  assert.deepEqual(h.writes, []);
});

test("new Obim tasks do not export private notes when notes sharing is off", async () => {
  const notes = "Obim-only Markdown\n- [ ] Keep local\nNUL is not exported: \0\n";
  const source = createTaskMarkdown({ taskName: base.title, dueDate: base.dueDate, project: "Research" });
  const h = setup({ "paper.md": setReminderNotes(source, notes) }, []);
  h.ports.syncNotes = false;
  const result = await syncReminders({ ...linkedState(), links: {} }, h.tasks(), h.ports);
  assert.equal(readReminderNotes(h.files.get("paper.md")!), notes);
  const request = h.requests.find((item) => item.type === "upsert");
  assert.ok(request?.type === "upsert");
  assert.equal(request.reminder.notes, undefined);
  assert.equal([...h.remote.values()][0].notes ?? "", "");
  assert.equal(result.state.pendingCreate, undefined);
  assert.equal(result.state.links[SECOND_ID].base.notes, undefined);
});

test("new Apple reminders keep their private notes and import an empty Obim body when sharing is off", async () => {
  const h = setup({}, [reminder({ notes: "Apple-only text\r\n" })]);
  h.ports.syncNotes = false;
  const result = await syncReminders({ ...linkedState(), links: {} }, [], h.ports);
  assert.equal(readReminderNotes([...h.files.values()][0]), "");
  assert.equal(h.remote.get("r1")!.notes, "Apple-only text\r\n");
  assert.equal(result.state.links[SECOND_ID].base.notes, undefined);
  assert.equal(
    h.requests.some((request) => request.type === "upsert"),
    false,
  );
});

test("notes-off legacy identity recovery defers note cleanup until sharing is enabled", async () => {
  const notes = readReminderNotes(taskSource());
  const marked = notes + `[obim-task:${ID}]`;
  const h = setup(undefined, [reminder({ notes: marked, legacySyncId: ID })]);
  h.ports.syncNotes = false;
  let state = migrateRemindersSyncState({ ...linkedState(), version: 1, links: {} });
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(state.links[ID].reminderId, "r1");
  assert.equal(state.legacyCleanup, true);
  assert.equal(h.remote.get("r1")!.notes, marked);
  assert.equal(h.writes.includes("clean-marker"), false);
  const checkpoints = h.saves.length;
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(h.saves.length, checkpoints);
  h.ports.syncNotes = true;
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(state.legacyCleanup, undefined);
  assert.equal(h.remote.get("r1")!.notes, notes);
  assert.equal(state.links[ID].base.notes, notes);
});

test("forgetting a notes baseline during an off/on transition cannot reinterpret authored legacy examples", async () => {
  const notes = `Authored example\n\n[obim-task:${ID}]`;
  const h = setup({ "paper.md": setReminderNotes(taskSource(), notes) }, [reminder({ notes, legacySyncId: ID })]);
  let state: RemindersSyncState = { ...linkedState(), legacyCleanup: true };
  h.ports.syncNotes = false;
  state = (await syncReminders(state, h.tasks(), h.ports)).state;
  assert.equal(state.legacyCleanup, true);
  assert.equal(state.links[ID].base.notes, undefined);
  h.ports.syncNotes = true;
  const result = await syncReminders(state, h.tasks(), h.ports);
  assert.equal(result.state.links[ID].base.notes, notes);
  assert.equal(h.remote.get("r1")!.notes, notes);
  assert.equal(readReminderNotes(h.files.get("paper.md")!), notes);
  assert.equal(h.writes.includes("clean-marker"), false);
});

test("notes-off recovery ignores old planned note text without changing either current body", async () => {
  const source = setReminderNotes(taskSource(SECOND_ID), "Private recovered Obim notes\n");
  const h = setup({ "planned.md": source }, [reminder({ notes: "Private current Apple notes\n" })]);
  h.ports.syncNotes = false;
  const state: RemindersSyncState = {
    ...linkedState(),
    links: {},
    pendingCreate: {
      direction: "to-obim",
      taskId: SECOND_ID,
      path: "planned.md",
      fields: { ...base, notes: "Old shared notes\n" },
      reminderId: "r1",
      externalId: "server-r1",
    },
  };
  const result = await syncReminders(state, h.tasks(), h.ports);
  assert.equal(result.state.pendingCreate, undefined);
  assert.equal(result.state.links[SECOND_ID].base.notes, undefined);
  assert.equal(h.files.get("planned.md"), source);
  assert.equal(h.remote.get("r1")!.notes, "Private current Apple notes\n");
  assert.deepEqual(h.writes, []);
});

test("notes-off deletion still uses precise native revisions and full fresh expected notes", async () => {
  const state = confirmedDeletionState();
  state.links[ID].base.notes = "Previously shared notes";
  const changed = setup({}, [reminder({ notes: "New Apple-only notes", revision: "2" })]);
  changed.ports.syncNotes = false;
  await assert.rejects(syncReminders(state, [], changed.ports), /newer or unverified/u);
  assert.equal(changed.remote.get("r1")!.notes, "New Apple-only notes");
  assert.deepEqual(changed.writes, []);
  const unchanged = setup({}, [reminder({ notes: "Previously shared notes" })]);
  unchanged.ports.syncNotes = false;
  await syncReminders(state, [], unchanged.ports);
  const request = unchanged.requests.find((item) => item.type === "delete");
  assert.ok(request?.type === "delete");
  assert.equal(request.expected.notes, "Previously shared notes");
  assert.equal(unchanged.remote.size, 0);
});
