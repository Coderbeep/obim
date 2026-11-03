import assert from "node:assert/strict";
import { test } from "vitest";
import type { AppleReminderList, AppleRemindersRequest, AppleRemindersSnapshot } from "../src/shared/apple-reminders";
import {
  emptyRemindersSyncState,
  type RemindersSyncMapping,
  type RemindersSyncState,
} from "../src/shared/reminders-sync";
import {
  reconcileRemindersProjects,
  type RemindersProjectPorts,
} from "../src/renderer/src/features/reminders/remindersProjects";

const list = (id: string, title: string, sourceId = "icloud"): AppleReminderList => ({
  id,
  title,
  sourceId,
  sourceTitle: sourceId === "icloud" ? "iCloud" : "Other account",
});
const state = (mappings: RemindersSyncMapping[] = []): RemindersSyncState => ({
  ...emptyRemindersSyncState(),
  enabled: true,
  sourceId: "icloud",
  mappings,
});
const paired = (): RemindersSyncMapping => ({
  project: "Research",
  calendarId: "research",
  baseProject: "Research",
  baseTitle: "Research",
});
const setup = (lists = [list("research", "Research")]) => {
  let current = true;
  const saved: RemindersSyncState[] = [];
  const requests: AppleRemindersRequest[] = [];
  const created: string[] = [];
  const renamed: Array<[string, string]> = [];
  const snapshot: AppleRemindersSnapshot = { lists, reminders: [], defaultSourceId: "icloud" };
  const ports: RemindersProjectPorts = {
    current: () => current,
    save: async (next) => {
      saved.push(structuredClone(next));
    },
    createProject: async (name) => {
      created.push(name);
    },
    renameProject: async (from, to) => {
      renamed.push([from, to]);
    },
    apple: async (request) => {
      requests.push(request);
      if (request.type === "create-list")
        return { success: true, list: list(`created-${request.title}`, request.title, request.sourceId) };
      if (request.type === "rename-list") {
        const currentList = lists.find((entry) => entry.id === request.id)!;
        return { success: true, list: { ...currentList, title: request.title } };
      }
      throw new Error("Unexpected native operation");
    },
  };
  return {
    ports,
    snapshot,
    saved,
    requests,
    created,
    renamed,
    invalidate: () => {
      current = false;
    },
  };
};

test("disabled synchronization does not select an account or discover containers", async () => {
  const h = setup();
  const initial = emptyRemindersSyncState();
  const result = await reconcileRemindersProjects(initial, [{ name: "Research" }], h.snapshot, h.ports);
  assert.deepEqual(result.state, initial);
  assert.notEqual(result.state, initial);
  assert.deepEqual(h.saved, []);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.created, []);
});

test("unique same-name project/list pairs use independent name baselines without rewriting either side", async () => {
  const h = setup([list("research", "RESEARCH")]);
  const initial = state();
  const result = await reconcileRemindersProjects(initial, [{ name: " Research " }], h.snapshot, h.ports);
  assert.deepEqual(result.state.mappings, [
    { project: "Research", calendarId: "research", baseProject: "Research", baseTitle: "RESEARCH" },
  ]);
  assert.deepEqual(initial.mappings, []);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.created, []);
  assert.equal(h.saved.length, 1);
});

test("discovery creates lists and projects only in the selected account", async () => {
  const h = setup([list("phone", "Phone list"), list("foreign", "Private", "foreign")]);
  const result = await reconcileRemindersProjects(state(), [{ name: "Obim project" }], h.snapshot, h.ports);
  assert.deepEqual(h.requests, [{ type: "create-list", title: "Obim project", sourceId: "icloud" }]);
  assert.deepEqual(h.created, ["Phone list"]);
  assert.deepEqual(result.projects, [{ name: "Obim project" }, { name: "Phone list" }]);
  assert.deepEqual(
    result.state.mappings.map((mapping) => [mapping.project, mapping.calendarId]),
    [
      ["Obim project", "created-Obim project"],
      ["Phone list", "phone"],
    ],
  );
  assert.equal(h.saved.length, 2);
});

test("the initial account uses Apple's default and is saved before container changes", async () => {
  const h = setup();
  const initial = state();
  delete initial.sourceId;
  await reconcileRemindersProjects(initial, [{ name: "Research" }], h.snapshot, h.ports);
  assert.equal(h.saved[0].sourceId, "icloud");
  assert.deepEqual(h.saved[0].mappings, []);
  assert.equal(h.saved[1].mappings[0].calendarId, "research");
});

test.each([
  { lists: [list("one", "Research"), list("two", " research ")], projects: [{ name: "Research" }] },
  { lists: [list("research", "Research")], projects: [{ name: "Research" }, { name: " research " }] },
])("ambiguous names stop before any writes (%j)", async ({ lists, projects }) => {
  const h = setup(lists);
  await assert.rejects(reconcileRemindersProjects(state(), projects, h.snapshot, h.ports), /duplicate or empty names/u);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.created, []);
  assert.deepEqual(h.saved, []);
});

test("active mappings from another account require relinking", async () => {
  const h = setup([list("research", "Research", "foreign"), list("other", "Other")]);
  await assert.rejects(
    reconcileRemindersProjects(state([paired()]), [{ name: "Research" }], h.snapshot, h.ports),
    /different Reminders account/u,
  );
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.saved, []);
});

test("an Obim project rename changes its existing native list", async () => {
  const h = setup();
  const mapping = { ...paired(), project: "Writing" };
  const result = await reconcileRemindersProjects(state([mapping]), [{ name: "Writing" }], h.snapshot, h.ports);
  assert.deepEqual(h.requests, [{ type: "rename-list", id: "research", title: "Writing", expectedTitle: "Research" }]);
  assert.deepEqual(h.renamed, []);
  assert.deepEqual(result.state.mappings[0], {
    project: "Writing",
    calendarId: "research",
    baseProject: "Writing",
    baseTitle: "Writing",
  });
});

test("an Apple list rename journals its planned project name before renaming Obim", async () => {
  const h = setup([list("research", "Writing")]);
  h.ports.renameProject = async (from, to) => {
    assert.equal(h.saved.at(-1)!.mappings[0].project, "Writing");
    assert.equal(h.saved.at(-1)!.mappings[0].baseProject, "Research");
    h.renamed.push([from, to]);
  };
  const result = await reconcileRemindersProjects(state([paired()]), [{ name: "Research" }], h.snapshot, h.ports);
  assert.deepEqual(h.renamed, [["Research", "Writing"]]);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(result.projects, [{ name: "Writing" }]);
  assert.equal(result.state.mappings[0].baseProject, "Writing");
  assert.equal(h.saved.length, 2);
});

test("a failed incoming rename resumes the saved plan without inventing another container", async () => {
  const h = setup([list("research", "Writing")]);
  h.ports.renameProject = async () => {
    throw new Error("Could not save project");
  };
  await assert.rejects(
    reconcileRemindersProjects(state([paired()]), [{ name: "Research" }], h.snapshot, h.ports),
    /Could not save project/u,
  );
  const planned = h.saved.at(-1)!;
  assert.equal(planned.mappings[0].project, "Writing");
  assert.equal(planned.mappings[0].baseProject, "Research");
  h.ports.renameProject = async (from, to) => {
    h.renamed.push([from, to]);
  };
  const result = await reconcileRemindersProjects(planned, [{ name: "Research" }], h.snapshot, h.ports);
  assert.deepEqual(h.renamed, [["Research", "Writing"]]);
  assert.equal(result.state.mappings[0].detached, undefined);
  assert.deepEqual(h.created, []);
  assert.deepEqual(h.requests, []);
});

test("differing simultaneous names stop without overwriting either side", async () => {
  const h = setup([list("research", "Phone name")]);
  const mapping = { ...paired(), project: "Obim name" };
  await assert.rejects(
    reconcileRemindersProjects(state([mapping]), [{ name: "Obim name" }], h.snapshot, h.ports),
    /renamed differently/u,
  );
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.renamed, []);
  assert.deepEqual(h.saved, []);
});

test("matching simultaneous renames just advance both baselines", async () => {
  const h = setup([list("research", "Writing")]);
  const result = await reconcileRemindersProjects(
    state([{ ...paired(), project: "Writing" }]),
    [{ name: "Writing" }],
    h.snapshot,
    h.ports,
  );
  assert.equal(result.state.mappings[0].baseTitle, "Writing");
  assert.equal(result.state.mappings[0].baseProject, "Writing");
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.renamed, []);
});

test("unequal legacy mapping names establish independent baselines on their first snapshot", async () => {
  const h = setup([list("research", "Articles")]);
  const result = await reconcileRemindersProjects(
    state([{ project: "Research", calendarId: "research" }]),
    [{ name: "Research" }],
    h.snapshot,
    h.ports,
  );
  assert.deepEqual(result.state.mappings[0], {
    project: "Research",
    calendarId: "research",
    baseProject: "Research",
    baseTitle: "Articles",
  });
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.renamed, []);
});

test.each(["project", "list"])(
  "a removed %s leaves a durable detached mapping and preserves the other side",
  async (removed) => {
    const h = setup(removed === "list" ? [list("replacement", "Research")] : [list("research", "Research")]);
    const result = await reconcileRemindersProjects(
      state([paired()]),
      removed === "project" ? [] : [{ name: "Research" }],
      h.snapshot,
      h.ports,
    );
    assert.match(result.warnings[0], /Confirm its deletion/u);
    assert.equal(result.state.pendingContainerDeletion?.confirmed, false);
    const saved = h.saved.at(-1)!;
    assert.equal(saved.mappings[0].detached, true);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.created, []);
    const retry = await reconcileRemindersProjects(saved, [{ name: "Research" }], h.snapshot, h.ports);
    assert.match(retry.warnings[0], /Relink it in Settings/u);
    assert.deepEqual(h.requests, []);
    assert.deepEqual(h.created, []);
  },
);

test("a detached pair does not block another pair or unrelated list discovery", async () => {
  const h = setup([list("research", "Research"), list("home", "Home"), list("phone", "Phone")]);
  const initial = state([paired(), { project: "Home", calendarId: "home", baseProject: "Home", baseTitle: "Home" }]);
  const result = await reconcileRemindersProjects(initial, [{ name: "Home" }], h.snapshot, h.ports);
  assert.equal(result.state.mappings[0].detached, true);
  assert.equal(result.state.mappings[1].detached, undefined);
  assert.equal(result.warnings.length, 1);
  assert.deepEqual(h.created, ["Phone"]);
  assert.equal(result.state.mappings[2].calendarId, "phone");
  assert.deepEqual(h.requests, []);
});

test("a completed deletion tombstone cannot recreate its project or list from a stale workspace view", async () => {
  const h = setup([list("home", "Home")]);
  const result = await reconcileRemindersProjects(
    state([{ ...paired(), detached: true, deleted: true }]),
    [{ name: "Research" }],
    h.snapshot,
    h.ports,
  );
  assert.equal(result.state.mappings[0].deleted, true);
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.created, ["Home"]);
  assert.deepEqual(result.warnings, []);
});

test("a list becoming read-only pauses its pair and cannot authorize counterpart deletion", async () => {
  const h = setup([{ ...list("research", "Research"), writable: false }, list("home", "Home")]);
  const result = await reconcileRemindersProjects(state([paired()]), [{ name: "Research" }], h.snapshot, h.ports);
  assert.equal(result.state.mappings[0].detached, true);
  assert.equal(result.state.pendingContainerDeletion, undefined);
  assert.match(result.warnings[0], /read-only/u);
  assert.deepEqual(h.requests, []);
});

test("an incoming rename cannot overwrite an existing Obim project", async () => {
  const h = setup([list("research", "Writing")]);
  await assert.rejects(
    reconcileRemindersProjects(state([paired()]), [{ name: "Research" }, { name: "Writing" }], h.snapshot, h.ports),
    /already exists/u,
  );
  assert.deepEqual(h.renamed, []);
  assert.deepEqual(h.saved, []);
});

test("a source change or workspace switch cannot cause writes into an unverified account", async () => {
  const h = setup();
  const initial = state();
  initial.sourceId = "unavailable";
  await assert.rejects(
    reconcileRemindersProjects(initial, [{ name: "Research" }], h.snapshot, h.ports),
    /account is unavailable/u,
  );
  h.invalidate();
  await assert.rejects(
    reconcileRemindersProjects(state(), [{ name: "Research" }], h.snapshot, h.ports),
    /workspace changed/u,
  );
  assert.deepEqual(h.saved, []);
  assert.deepEqual(h.requests, []);
});

test("failed checkpoints stop subsequent native creations", async () => {
  const h = setup([list("placeholder", "Phone")]);
  h.ports.save = async () => {
    throw new Error("Disk full");
  };
  await assert.rejects(
    reconcileRemindersProjects(state(), [{ name: "First" }, { name: "Second" }], h.snapshot, h.ports),
    /Disk full/u,
  );
  assert.deepEqual(h.requests, [{ type: "create-list", title: "First", sourceId: "icloud" }]);
  assert.deepEqual(h.created, []);
});

test("oversized names fail before creating a container that cannot be checkpointed", async () => {
  const h = setup();
  await assert.rejects(
    reconcileRemindersProjects(state(), [{ name: "x".repeat(501) }], h.snapshot, h.ports),
    /longer than 500 characters/u,
  );
  assert.deepEqual(h.requests, []);
  assert.deepEqual(h.saved, []);
});
