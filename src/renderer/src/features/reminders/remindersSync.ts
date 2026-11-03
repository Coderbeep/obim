import type { AppleReminder, AppleRemindersRequest, AppleRemindersResponse } from "@shared/apple-reminders";
import {
  isRemindersSyncId,
  validateRemindersSyncState,
  migrateRemindersSyncState,
  remindersContentHash,
  type RemindersSyncFields,
  type RemindersSyncState,
} from "@shared/reminders-sync";
import { editFrontmatterSource, getFrontmatterProperty, parseFrontmatter } from "@shared/frontmatter";
import { getTaskProject, taskBoardProjectNameKey, type TaskBoardStage } from "@renderer/shared/taskBoard";
import {
  parseTaskMarkdown,
  setTaskBoardProject,
  setTaskBoardStage,
  setTaskDueDate,
  setTaskLifecycle,
  setTaskPriority,
  setTaskTitle,
} from "@renderer/features/task-board/taskBoardFiles";
import type { TaskBoardTask } from "@renderer/features/task-board/taskBoardModel";

export const REMINDERS_ID_FIELD = "reminders-id";
const fields = ["calendarId", "title", "dueDate", "priority", "completed"] as const;
const errorSummary = (errors: string[]) =>
  errors.slice(0, 5).join(" ") + (errors.length > 5 ? ` (${errors.length - 5} more task errors.)` : "");

const stagePrefix = /^\[(Doing|Review)\](?: |$)/u;

export const parseReminderTitle = (title: string): { title: string; stage: TaskBoardStage } => {
  const prefix = title.match(stagePrefix);
  if (!prefix) {
    if (stagePrefix.test(title.trimStart()))
      throw new Error("Remove whitespace before the Reminders stage prefix before syncing.");
    return { title, stage: "backlog" };
  }
  const cleanTitle = title.slice(prefix[0].length).trim();
  if (!cleanTitle) throw new Error("Add a task title after the Reminders stage prefix before syncing.");
  if (stagePrefix.test(cleanTitle)) throw new Error("Use only one leading Reminders stage prefix before syncing.");
  return { title: cleanTitle, stage: prefix[1] === "Doing" ? "doing" : "review" };
};

const formatReminderTitle = (title: string, stage: TaskBoardStage) => {
  if (stagePrefix.test(title.trimStart()))
    throw new Error(
      "The Obim task title begins with a reserved Reminders stage prefix. Rename it before syncing; its title was preserved.",
    );
  return stage === "backlog" ? title : `[${stage === "doing" ? "Doing" : "Review"}] ${title}`;
};

export const reminderFields = (reminder: RemindersSyncFields): RemindersSyncFields => ({
  calendarId: reminder.calendarId,
  title: reminder.title,
  ...(reminder.dueDate ? { dueDate: reminder.dueDate } : {}),
  ...(reminder.priority ? { priority: reminder.priority } : {}),
  completed: reminder.completed,
});

export const taskReminderFields = (task: TaskBoardTask, calendarId: string): RemindersSyncFields =>
  reminderFields({
    ...task,
    title: formatReminderTitle(task.title, task.stage ?? "backlog"),
    calendarId,
    completed: task.status !== "open",
  });

export const sameReminderFields = (left: RemindersSyncFields, right: RemindersSyncFields) =>
  fields.every((field) => left[field] === right[field]);

/** Merge independent edits; neither device wins a conflicting edit by guessing. */
export const mergeReminderFields = (
  base: RemindersSyncFields,
  local: RemindersSyncFields,
  remote: RemindersSyncFields,
): { value: RemindersSyncFields; conflicts: string[] } => {
  let baseTitle: ReturnType<typeof parseReminderTitle>;
  try {
    baseTitle = parseReminderTitle(base.title);
  } catch {
    // Old checkpoints may contain authored titles which predate reserved prefixes.
    baseTitle = { title: base.title, stage: "backlog" };
  }
  const baseFields = { ...base, ...baseTitle };
  const localFields = { ...local, ...parseReminderTitle(local.title) };
  const remoteFields = { ...remote, ...(remote.title === base.title ? baseTitle : parseReminderTitle(remote.title)) };
  const value = { ...localFields };
  const conflicts: string[] = [];
  for (const key of [...fields, "stage"] as const) {
    const localChanged = localFields[key] !== baseFields[key];
    const remoteChanged = remoteFields[key] !== baseFields[key];
    if (localChanged && remoteChanged && localFields[key] !== remoteFields[key]) conflicts.push(key);
    else if (remoteChanged) Object.assign(value, { [key]: remoteFields[key] });
  }
  return { value: reminderFields({ ...value, title: formatReminderTitle(value.title, value.stage) }), conflicts };
};

export const readRemindersSyncId = (source: string): string | undefined => {
  const parsed = parseFrontmatter(source);
  if (parsed.kind === "invalid") throw new Error("Repair the task’s frontmatter before syncing reminders.");
  const property = getFrontmatterProperty(parsed, REMINDERS_ID_FIELD);
  if (!property) return undefined;
  if (property.value.kind !== "string" || !isRemindersSyncId(property.value.value))
    throw new Error("The task’s reminders-id is invalid. Restore its original UUID before syncing.");
  return property.value.value.toLowerCase();
};

export const setRemindersSyncId = (source: string, id: string) => {
  if (!isRemindersSyncId(id)) throw new Error("Invalid reminder identity.");
  const current = readRemindersSyncId(source);
  if (current && current !== id) throw new Error("The task is already paired with a different reminder.");
  if (current) return source;
  const edited = editFrontmatterSource(source, { type: "insert", key: REMINDERS_ID_FIELD, value: id });
  if (!edited.success) throw new Error(edited.error);
  return edited.source;
};

export const applyReminderFields = (
  source: string,
  task: TaskBoardTask,
  desired: RemindersSyncFields,
  project: string,
  syncId: string,
  expected?: RemindersSyncFields,
) => {
  const current = parseTaskMarkdown(source, task);
  if (!current || current.metadataIssues.length)
    throw new Error("Repair the task’s metadata before syncing reminders.");
  const title = parseReminderTitle(desired.title);
  if (
    expected &&
    (!sameReminderFields(taskReminderFields(current, expected.calendarId), expected) ||
      taskBoardProjectNameKey(getTaskProject(current.project)) !==
        taskBoardProjectNameKey(getTaskProject(task.project)))
  )
    throw new Error(`“${task.title}” changed while syncing. Retry after saving the note.`);
  let next = setRemindersSyncId(source, syncId);
  if (current.title !== title.title) next = setTaskTitle(next, title.title);
  if ((current.stage ?? "backlog") !== title.stage) next = setTaskBoardStage(next, title.stage);
  next = setTaskBoardProject(next, project);
  next = setTaskDueDate(next, desired.dueDate);
  next = setTaskPriority(next, desired.priority);
  if ((current.status !== "open") !== desired.completed)
    next = setTaskLifecycle(next, desired.completed ? "done" : "open");
  return next;
};

export interface RemindersSyncPorts {
  current(): boolean;
  dirty(path: string): boolean;
  read(task: TaskBoardTask): Promise<string>;
  mutate(task: TaskBoardTask, transform: (source: string) => string): Promise<void>;
  planPath(fields: RemindersSyncFields, taskId: string): Promise<string>;
  recover(path: string, taskId: string): Promise<TaskBoardTask | undefined>;
  create(fields: RemindersSyncFields, project: string, taskId: string, path: string): Promise<TaskBoardTask>;
  exists(relativePath: string): Promise<boolean>;
  apple(request: AppleRemindersRequest): Promise<AppleRemindersResponse>;
  onSnapshot?(snapshot: import("@shared/apple-reminders").AppleRemindersSnapshot): void;
  save(state: RemindersSyncState): Promise<void>;
  uuid(): string;
}

class CheckpointError extends Error {}

export const syncReminders = async (
  previous: RemindersSyncState,
  tasks: readonly TaskBoardTask[],
  ports: RemindersSyncPorts,
) => {
  if (!validateRemindersSyncState(previous))
    throw new Error(
      "Reminders sync contains invalid or duplicate native reminder pairings. Repair its local settings before syncing.",
    );
  const state = migrateRemindersSyncState(previous);
  const assertCurrent = () => {
    if (!ports.current()) throw new Error("Reminders sync stopped because the workspace changed.");
  };
  const apple = async (request: AppleRemindersRequest) => {
    assertCurrent();
    const response = await ports.apple(request);
    assertCurrent();
    if (!response.success) throw new Error(response.error);
    return response;
  };
  const checkpoint = async () => {
    assertCurrent();
    try {
      await ports.save(state);
    } catch (error) {
      throw new CheckpointError(error instanceof Error ? error.message : String(error));
    }
    assertCurrent();
  };
  if (!state.enabled) return { state, lists: [] };
  if (state.pendingContainerDeletion?.confirmed)
    throw new Error("Finish the pending project deletion before syncing tasks.");
  const listing = (await apple({ type: "snapshot", calendarIds: [], includeReadOnlyLists: true })).snapshot;
  if (!listing) throw new Error("Apple Reminders did not return its lists.");
  const snapshot = (
    await apple({ type: "snapshot", calendarIds: listing.lists.map((list) => list.id), includeReadOnlyLists: true })
  ).snapshot;
  if (!snapshot) throw new Error("Apple Reminders did not return its reminders.");
  ports.onSnapshot?.(snapshot);
  const activeMappings = state.mappings.filter((mapping) => !mapping.detached);
  const detachedCalendars = new Set(
    state.mappings.filter((mapping) => mapping.detached).map((mapping) => mapping.calendarId),
  );
  for (const mapping of activeMappings)
    if (!snapshot.lists.some((list) => list.id === mapping.calendarId))
      throw new Error(
        `The Reminders list for “${mapping.project}” became unavailable. Relink it before syncing tasks.`,
      );
  const mappedCalendars = new Map(activeMappings.map((mapping) => [mapping.calendarId, mapping.project]));
  const mappedProjects = new Map(
    activeMappings.map((mapping) => [taskBoardProjectNameKey(mapping.project), mapping.calendarId]),
  );
  if (state.pendingCreate?.direction === "to-apple")
    throw new Error(
      `The creation of “${state.pendingCreate.fields.title}” was interrupted. Select its existing reminder or confirm a retry in Settings before syncing again.`,
    );
  const errors: string[] = [];
  const localById = new Map<string, TaskBoardTask>();
  const sources = new Map<string, string>();
  for (const task of tasks) {
    assertCurrent();
    try {
      const source = await ports.read(task);
      assertCurrent();
      sources.set(task.path, source);
      const id = readRemindersSyncId(source);
      if (!id) continue;
      if (localById.has(id))
        throw new Error(`Two task notes have reminders-id ${id}. Restore unique local IDs before syncing.`);
      localById.set(id, task);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (errors.length) throw new Error(errorSummary(errors));
  if (state.taskDeletionIntents?.some((id) => localById.has(id))) {
    for (const id of state.taskDeletionIntents) {
      const task = localById.get(id);
      if (task && state.links[id]) state.links[id].path = task.relativePath;
    }
    state.taskDeletionIntents = state.taskDeletionIntents.filter((id) => !localById.has(id));
    await checkpoint();
  }
  const remoteById = new Map(snapshot.reminders.map((reminder) => [reminder.id, reminder]));
  const lookup = (id: string, externalId?: string) => {
    const direct = remoteById.get(id);
    if (direct) {
      if (externalId && direct.externalId && direct.externalId !== externalId)
        throw new Error("An Apple reminder identifier now belongs to a different item. Relink it in Settings.");
      return direct;
    }
    if (!externalId) return undefined;
    const matches = snapshot.reminders.filter((reminder) => reminder.externalId === externalId);
    if (matches.length > 1)
      throw new Error("Apple returned an ambiguous server identifier. Relink the reminder in Settings.");
    return matches[0];
  };
  // Recover native identifiers before removing metadata written by the previous integration.
  if (
    state.legacyCleanup ||
    snapshot.reminders.some((item) => item.legacySyncId && localById.has(item.legacySyncId.toLowerCase()))
  ) {
    const seen = new Set<string>();
    for (const reminder of snapshot.reminders) {
      if (!reminder.legacySyncId) continue;
      const taskId = reminder.legacySyncId.toLowerCase();
      if (!state.links[taskId] && !localById.has(taskId)) continue;
      if (seen.has(taskId))
        throw new Error("Two reminders share a legacy Obim marker. Resolve the duplicate before migration.");
      seen.add(taskId);
      const task = localById.get(taskId);
      if (!state.links[taskId] && task)
        state.links[taskId] = {
          path: task.relativePath,
          reminderId: reminder.id,
          ...(reminder.externalId ? { externalId: reminder.externalId } : {}),
          base: reminderFields(reminder),
        };
      else
        state.links[taskId] = {
          ...state.links[taskId],
          reminderId: reminder.id,
          ...(reminder.externalId ? { externalId: reminder.externalId } : {}),
        };
      await checkpoint();
      const cleaned = (await apple({ type: "remove-legacy-marker", id: reminder.id, expected: reminder })).reminder;
      if (!cleaned) throw new Error("Apple did not return the cleaned reminder.");
      remoteById.set(cleaned.id, cleaned);
      const index = snapshot.reminders.findIndex((item) => item.id === reminder.id);
      snapshot.reminders[index] = cleaned;
    }
    delete state.legacyCleanup;
    await checkpoint();
  }
  const upsert = async (value: RemindersSyncFields, remote?: AppleReminder) => {
    const response = await apple({
      type: "upsert",
      reminder: {
        ...reminderFields(value),
        ...(remote ? { id: remote.id, ...(remote.externalId ? { externalId: remote.externalId } : {}) } : {}),
      },
      ...(remote ? { expected: remote } : {}),
    });
    if (!response.reminder) throw new Error("Apple Reminders did not return the saved reminder.");
    remoteById.set(response.reminder.id, response.reminder);
    return response.reminder;
  };
  const saveLink = async (taskId: string, task: TaskBoardTask, remote: AppleReminder, base: RemindersSyncFields) => {
    const old = state.links[taskId];
    let sourceHash = old?.sourceHash;
    if (!ports.dirty(task.path)) {
      const source = await ports.read(task);
      assertCurrent();
      if (!ports.dirty(task.path)) sourceHash = await remindersContentHash(source);
      assertCurrent();
    }
    const next = {
      path: task.relativePath,
      reminderId: remote.id,
      ...(remote.externalId ? { externalId: remote.externalId } : {}),
      ...(remote.revision ? { revision: remote.revision } : {}),
      ...(sourceHash ? { sourceHash } : {}),
      base,
    };
    if (
      !old ||
      old.path !== next.path ||
      old.reminderId !== next.reminderId ||
      old.externalId !== next.externalId ||
      old.revision !== next.revision ||
      old.sourceHash !== next.sourceHash ||
      !sameReminderFields(old.base, next.base) ||
      old.detached
    ) {
      state.links[taskId] = next;
      await checkpoint();
    }
  };
  const handled = new Set<string>();
  if (state.pendingCreate?.direction === "to-obim") {
    const pending = state.pendingCreate;
    const remote = lookup(pending.reminderId!, pending.externalId);
    let task = localById.get(pending.taskId) ?? (await ports.recover(pending.path, pending.taskId));
    assertCurrent();
    if (!task && remote && mappedCalendars.has(remote.calendarId)) {
      parseReminderTitle(remote.title);
      task = await ports.create(
        reminderFields(remote),
        mappedCalendars.get(remote.calendarId)!,
        pending.taskId,
        pending.path,
      );
    }
    assertCurrent();
    if (task) {
      state.links[pending.taskId] = {
        path: task.relativePath,
        reminderId: remote?.id ?? pending.reminderId!,
        ...((remote?.externalId ?? pending.externalId) ? { externalId: remote?.externalId ?? pending.externalId } : {}),
        ...(remote?.revision ? { revision: remote.revision } : {}),
        sourceHash: await remindersContentHash(await ports.read(task)),
        base: pending.fields,
      };
      localById.set(pending.taskId, task);
      if (remote) handled.add(remote.id);
    }
    delete state.pendingCreate;
    await checkpoint();
  }
  for (const task of tasks) {
    assertCurrent();
    if (ports.dirty(task.path) || task.metadataIssues.length) continue;
    const source = sources.get(task.path)!;
    const currentTask = parseTaskMarkdown(source, task);
    if (!currentTask || currentTask.metadataIssues.length) continue;
    const calendarId = mappedProjects.get(taskBoardProjectNameKey(getTaskProject(currentTask.project)));
    if (!calendarId) continue;
    let taskId = readRemindersSyncId(source);
    if (taskId && state.links[taskId]?.detached) continue;
    try {
      const local = taskReminderFields(currentTask, calendarId);
      if (!taskId) {
        taskId = ports.uuid();
        await ports.mutate(task, (current) => {
          if (current !== source) throw new Error(`“${task.title}” changed before it could be paired. Retry syncing.`);
          return setRemindersSyncId(current, taskId!);
        });
        assertCurrent();
        localById.set(taskId, task);
      }
      let link = state.links[taskId];
      if (link && detachedCalendars.has(link.base.calendarId)) continue;
      const remote = link ? lookup(link.reminderId, link.externalId) : undefined;
      if (remote) handled.add(remote.id);
      const reassignedList =
        link && local.calendarId !== link.base.calendarId && remote?.calendarId === link.base.calendarId;
      if (remote && !mappedCalendars.has(remote.calendarId) && !reassignedList) {
        state.links[taskId] = {
          ...link,
          path: task.relativePath,
          reminderId: remote.id,
          base: reminderFields(remote),
          detached: true,
        };
        await checkpoint();
        continue;
      }
      if (!remote && link) {
        await ports.mutate(task, (current) => {
          if (readRemindersSyncId(current) !== taskId || current !== source)
            throw new Error(`“${task.title}” changed while syncing. Retry after saving the note.`);
          return setTaskLifecycle(current, "cancelled");
        });
        state.links[taskId] = { ...link, path: task.relativePath, detached: true };
        await checkpoint();
        continue;
      }
      if (!remote) {
        state.pendingCreate = { direction: "to-apple", taskId, path: task.relativePath, fields: local };
        await checkpoint();
        const created = await upsert(local);
        // Persist Apple's returned identifiers before another creation can fail.
        state.links[taskId] = {
          path: task.relativePath,
          reminderId: created.id,
          ...(created.externalId ? { externalId: created.externalId } : {}),
          ...(created.revision ? { revision: created.revision } : {}),
          base: reminderFields(created),
        };
        delete state.pendingCreate;
        await checkpoint();
        link = state.links[taskId];
        handled.add(created.id);
        await saveLink(taskId, task, created, reminderFields(created));
        continue;
      }
      const before = reminderFields(remote);
      const merged = mergeReminderFields(link!.base, local, before);
      if (merged.conflicts.length)
        throw new Error(
          `“${task.title}” has conflicting ${merged.conflicts.join(", ")} edits. Make those fields match in both apps, then sync again.`,
        );
      const project = mappedCalendars.get(merged.value.calendarId)!;
      if (!sameReminderFields(local, merged.value)) {
        await ports.mutate(task, (current) =>
          applyReminderFields(current, currentTask, merged.value, project, taskId!, local),
        );
        assertCurrent();
      }
      const saved = !sameReminderFields(before, merged.value) ? await upsert(merged.value, remote) : remote;
      await saveLink(taskId, task, saved, reminderFields(saved));
    } catch (error) {
      if (error instanceof CheckpointError || state.pendingCreate) throw error;
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  for (const [taskId, link] of Object.entries(state.links)) {
    assertCurrent();
    if (link.detached || localById.has(taskId) || detachedCalendars.has(link.base.calendarId)) continue;
    if (await ports.exists(link.path)) {
      if (state.taskDeletionIntents?.includes(taskId)) {
        state.taskDeletionIntents = state.taskDeletionIntents.filter((id) => id !== taskId);
        await checkpoint();
      }
      continue;
    }
    assertCurrent();
    if (!mappedCalendars.has(link.base.calendarId)) continue;
    const remote = lookup(link.reminderId, link.externalId);
    try {
      if (remote) {
        handled.add(remote.id);
        if (!mappedCalendars.has(remote.calendarId)) continue;
        if (!state.taskDeletionIntents?.includes(taskId))
          throw new Error(
            `“${link.path}” is missing without a confirmed Obim deletion. Restore its note or delete its reminder in Apple Reminders; its remote content was preserved.`,
          );
        if (!link.revision || !remote.revision || link.revision !== remote.revision)
          throw new Error(
            `“${remote.title}” has newer or unverified Reminders content. Sync and review it before deleting its Obim note.`,
          );
        const current = reminderFields(remote);
        if (!sameReminderFields(current, link.base))
          throw new Error(
            `“${remote.title}” changed in Reminders after its Obim note was deleted. Restore the Obim note or delete the reminder in Apple Reminders to resolve this conflict.`,
          );
        await apple({
          type: "delete",
          id: remote.id,
          ...(remote.externalId ? { externalId: remote.externalId } : {}),
          expected: remote,
        });
      }
      state.links[taskId] = { ...link, detached: true };
      if (state.taskDeletionIntents)
        state.taskDeletionIntents = state.taskDeletionIntents.filter((id) => id !== taskId);
      await checkpoint();
    } catch (error) {
      if (error instanceof CheckpointError) throw error;
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  for (const remote of snapshot.reminders) {
    assertCurrent();
    const project = mappedCalendars.get(remote.calendarId);
    if (
      !project ||
      handled.has(remote.id) ||
      Object.values(state.links).some(
        (link) => link.reminderId === remote.id || (link.externalId && link.externalId === remote.externalId),
      )
    )
      continue;
    const taskId = ports.uuid();
    const value = reminderFields(remote);
    parseReminderTitle(value.title);
    const path = await ports.planPath(value, taskId);
    assertCurrent();
    state.pendingCreate = {
      direction: "to-obim",
      taskId,
      path,
      fields: value,
      reminderId: remote.id,
      ...(remote.externalId ? { externalId: remote.externalId } : {}),
    };
    await checkpoint();
    const task = await ports.create(value, project, taskId, path);
    assertCurrent();
    state.links[taskId] = {
      path: task.relativePath,
      reminderId: remote.id,
      ...(remote.externalId ? { externalId: remote.externalId } : {}),
      ...(remote.revision ? { revision: remote.revision } : {}),
      sourceHash: await remindersContentHash(await ports.read(task)),
      base: value,
    };
    delete state.pendingCreate;
    await checkpoint();
    localById.set(taskId, task);
  }
  if (errors.length) throw new Error(errorSummary(errors));
  return { state, lists: snapshot.lists };
};
