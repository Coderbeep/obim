import type { AppleRemindersRequest, AppleRemindersResponse, AppleRemindersSnapshot } from "@shared/apple-reminders";
import { remindersContentHash, type RemindersSyncState } from "@shared/reminders-sync";
import { parseSectionCalendarId } from "@shared/reminders-sections";
import { getTaskProject, taskBoardProjectNameKey } from "@renderer/shared/taskBoard";
import { readTaskBody } from "@renderer/features/task-board/taskBoardFiles";
import type { TaskBoardTask } from "@renderer/features/task-board/taskBoardModel";
import {
  assertTaskReminderTags,
  readRemindersSyncId,
  sameReminderFields,
  taskReminderFields,
  reminderFields,
} from "./remindersSync";

export interface RemindersDeletionPorts {
  current(): boolean;
  tasks(): readonly TaskBoardTask[];
  dirty(path: string): boolean;
  read(task: TaskBoardTask): Promise<string>;
  exists(path: string): Promise<boolean>;
  trash(path: string, contentHash: string): Promise<void>;
  removeProject(project: string): Promise<void>;
  apple(request: AppleRemindersRequest): Promise<AppleRemindersResponse>;
  save(state: RemindersSyncState): Promise<void>;
}

const projectTasks = (tasks: readonly TaskBoardTask[], project: string) =>
  tasks.filter((task) => taskBoardProjectNameKey(getTaskProject(task.project)) === taskBoardProjectNameKey(project));

/** Explicit deletion owns a journal; a missing list alone never authorizes file removal. */
export const prepareRemindersContainerDeletion = async (
  previous: RemindersSyncState,
  project: string,
  direction: "to-apple" | "to-obim",
  snapshot: AppleRemindersSnapshot,
  ports: RemindersDeletionPorts,
) => {
  if (!ports.current()) throw new Error("The workspace changed before deletion could start.");
  if (previous.pendingCreate) throw new Error("Resolve the interrupted reminder creation before deleting a project.");
  if (previous.pendingContainerDeletion?.confirmed)
    throw new Error("Finish the pending project deletion before starting another.");
  const mapping = previous.mappings.find(
    (item) => taskBoardProjectNameKey(item.project) === taskBoardProjectNameKey(project),
  );
  if (!mapping || mapping.deleted || !previous.sourceId)
    throw new Error("The project is not linked to an active Reminders account.");
  if (parseSectionCalendarId(mapping.calendarId)?.sectionId === null)
    throw new Error(
      "Inbox represents Apple's permanent unsectioned reminders and cannot be deleted. Move or delete its individual tasks instead.",
    );
  const list = snapshot.lists.find((item) => item.id === mapping.calendarId);
  if (direction === "to-apple" && (!list || list.writable === false || list.sourceId !== previous.sourceId))
    throw new Error("The linked Reminders list is unavailable or read-only. Nothing was deleted.");
  if (direction === "to-obim" && list)
    throw new Error("The Reminders list is present. Refresh instead of confirming a deletion.");
  if (
    direction === "to-obim" &&
    (!snapshot.sources?.some((source) => source.id === previous.sourceId) ||
      snapshot.lists.some(
        (item) =>
          item.sourceId === previous.sourceId &&
          taskBoardProjectNameKey(item.title) === taskBoardProjectNameKey(mapping.baseTitle ?? mapping.project),
      ))
  )
    throw new Error("The account or list identity is uncertain. Reconnect Reminders before deleting Obim notes.");
  if (
    direction === "to-obim" &&
    snapshot.reminders.some((reminder) =>
      Object.values(previous.links).some(
        (link) =>
          !link.detached &&
          link.base.calendarId === mapping.calendarId &&
          (link.reminderId === reminder.id || (link.externalId && link.externalId === reminder.externalId)),
      ),
    )
  )
    throw new Error(
      "Linked reminders still exist in another list. Relink their project instead of deleting its notes.",
    );
  const expectedReminders = snapshot.reminders.filter((item) => item.calendarId === mapping.calendarId);
  for (const reminder of expectedReminders) {
    const link = Object.values(previous.links).find((item) => !item.detached && item.reminderId === reminder.id);
    if (
      !link ||
      !link.revision ||
      !reminder.revision ||
      link.revision !== reminder.revision ||
      !sameReminderFields(
        reminderFields({ ...reminder, notes: link.base.notes === undefined ? undefined : reminder.notes }),
        link.base,
      )
    )
      throw new Error(
        `“${reminder.title}” has unsynced Reminders changes. Sync and review them before deleting the project.`,
      );
  }
  const tasks: NonNullable<RemindersSyncState["pendingContainerDeletion"]>["tasks"] = [];
  for (const task of projectTasks(ports.tasks(), project)) {
    if (!ports.current()) throw new Error("The workspace changed before deletion could start.");
    if (ports.dirty(task.path) || task.metadataIssues.length)
      throw new Error(`Save and review “${task.title}” before deleting its project.`);
    const source = await ports.read(task);
    if (!ports.current() || ports.dirty(task.path))
      throw new Error(`“${task.title}” changed before deletion could start.`);
    const taskId = readRemindersSyncId(source);
    const contentHash = await remindersContentHash(source);
    const link = taskId ? previous.links[taskId] : undefined;
    if (link?.base.tags !== undefined) assertTaskReminderTags(source);
    if (
      !link ||
      link.detached ||
      link.base.calendarId !== mapping.calendarId ||
      link.sourceHash !== contentHash ||
      !sameReminderFields(
        taskReminderFields(
          task,
          mapping.calendarId,
          link.base.tags !== undefined,
          link.base.notes !== undefined ? readTaskBody(source) : undefined,
        ),
        link.base,
      )
    )
      throw new Error(`“${task.title}” has unsynced Obim changes. Sync and review it before deleting the project.`);
    tasks.push({ path: task.relativePath, contentHash, ...(taskId ? { taskId } : {}) });
  }
  const state = structuredClone(previous);
  state.pendingContainerDeletion = {
    project: mapping.project,
    calendarId: mapping.calendarId,
    sourceId: previous.sourceId,
    expectedTitle: list?.title ?? mapping.baseTitle ?? mapping.project,
    direction,
    confirmed: true,
    tasks,
    expectedReminders,
    trashedPaths: [],
    ...(direction === "to-obim" ? { appleDeleted: true } : {}),
  };
  await ports.save(state);
  return state;
};

export const finishRemindersContainerDeletion = async (previous: RemindersSyncState, ports: RemindersDeletionPorts) => {
  const state = structuredClone(previous);
  const pending = state.pendingContainerDeletion;
  if (!pending?.confirmed) return state;
  const assertCurrent = () => {
    if (!ports.current()) throw new Error("Project deletion paused because the workspace changed.");
  };
  const checkpoint = async () => {
    assertCurrent();
    await ports.save(state);
    assertCurrent();
  };
  assertCurrent();
  const knownPaths = new Set(pending.tasks.map((task) => task.path));
  if (projectTasks(ports.tasks(), pending.project).some((task) => !knownPaths.has(task.relativePath)))
    throw new Error("A new task was added while project deletion was pending. Review it before resuming deletion.");
  // Validate every remaining note before removing the remote container.
  for (const item of pending.tasks) {
    if (pending.trashedPaths.includes(item.path) || !(await ports.exists(item.path))) continue;
    assertCurrent();
    const task = ports.tasks().find((task) => task.relativePath === item.path);
    if (!task || ports.dirty(task.path) || (await remindersContentHash(await ports.read(task))) !== item.contentHash)
      throw new Error(`“${item.path}” changed during project deletion. Its note was preserved.`);
    assertCurrent();
  }
  if (!pending.appleDeleted) {
    const response = await ports.apple({
      type: "delete-list",
      id: pending.calendarId,
      sourceId: pending.sourceId,
      expectedTitle: pending.expectedTitle,
      expectedReminders: pending.expectedReminders,
    });
    assertCurrent();
    if (!response.success) throw new Error(response.error);
    pending.appleDeleted = true;
    await checkpoint();
  }
  for (const item of pending.tasks) {
    assertCurrent();
    if (pending.trashedPaths.includes(item.path)) continue;
    if (await ports.exists(item.path)) {
      assertCurrent();
      const task = ports.tasks().find((task) => task.relativePath === item.path);
      if (!task || ports.dirty(task.path)) throw new Error(`Save “${item.path}” before resuming project deletion.`);
      await ports.trash(item.path, item.contentHash);
      assertCurrent();
    }
    pending.trashedPaths.push(item.path);
    await checkpoint();
  }
  await ports.removeProject(pending.project);
  assertCurrent();
  state.mappings = state.mappings.map((mapping) =>
    mapping.calendarId === pending.calendarId ? { ...mapping, detached: true, deleted: true } : mapping,
  );
  for (const [id, link] of Object.entries(state.links))
    if (link.base.calendarId === pending.calendarId) state.links[id] = { ...link, detached: true };
  delete state.pendingContainerDeletion;
  await checkpoint();
  return state;
};
