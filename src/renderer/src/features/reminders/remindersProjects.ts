import type {
  AppleReminderList,
  AppleRemindersRequest,
  AppleRemindersResponse,
  AppleRemindersSnapshot,
} from "@shared/apple-reminders";
import type { RemindersSyncMapping, RemindersSyncState } from "@shared/reminders-sync";
import { parseSectionCalendarId } from "@shared/reminders-sections";
import { normalizeTaskBoardProjectName, taskBoardProjectNameKey } from "@renderer/shared/taskBoard";

interface Project {
  name: string;
}

export interface RemindersProjectPorts {
  current(): boolean;
  apple(request: AppleRemindersRequest): Promise<AppleRemindersResponse>;
  save(state: RemindersSyncState): Promise<void>;
  createProject(name: string): Promise<void>;
  renameProject(from: string, to: string): Promise<void>;
}

/** Names establish new pairs; persisted native list IDs own existing pairs. */
export const reconcileRemindersProjects = async (
  previous: RemindersSyncState,
  currentProjects: readonly Project[],
  snapshot: AppleRemindersSnapshot,
  ports: RemindersProjectPorts,
): Promise<{ state: RemindersSyncState; lists: AppleReminderList[]; projects: Project[]; warnings: string[] }> => {
  const state = structuredClone(previous);
  const projects = currentProjects.map(({ name }) => ({ name: normalizeTaskBoardProjectName(name) }));
  const lists = snapshot.lists.map((list) => ({ ...list }));
  const warnings: string[] = [];
  const result = () => ({ state, lists, projects, warnings });
  if (!state.enabled) return result();
  const assertCurrent = () => {
    if (!ports.current()) throw new Error("Project synchronization stopped because the workspace changed.");
  };
  const save = async () => {
    assertCurrent();
    await ports.save(state);
    assertCurrent();
  };
  const apple = async (request: AppleRemindersRequest) => {
    assertCurrent();
    const response = await ports.apple(request);
    assertCurrent();
    if (!response.success) throw new Error(response.error);
    return response;
  };
  assertCurrent();
  const sourceId = state.sourceId ?? snapshot.defaultSourceId;
  if (!sourceId) throw new Error("Choose the Reminders account to synchronize in Settings.");
  const sourceLists = () => lists.filter((list) => list.sourceId === sourceId && list.writable !== false);
  if (!sourceLists().length && !snapshot.sources?.some((source) => source.id === sourceId))
    throw new Error("The selected Reminders account is unavailable. Reconnect it in Settings.");
  const uniqueNames = (names: string[], kind: string) => {
    const seen = new Set<string>();
    for (const name of names) {
      if (normalizeTaskBoardProjectName(name).length > 500)
        throw new Error(`${kind} contains a name longer than 500 characters. Shorten it before synchronizing.`);
      const key = taskBoardProjectNameKey(name);
      if (!key || seen.has(key))
        throw new Error(
          `${kind} contains duplicate or empty names. Give each project and list a distinct name before synchronizing.`,
        );
      seen.add(key);
    }
  };
  uniqueNames(
    projects.map((project) => project.name),
    "Obim",
  );
  uniqueNames(
    sourceLists().map((list) => list.title),
    "The selected Reminders account",
  );
  for (const mapping of state.mappings) {
    if (mapping.deleted) continue;
    const list = lists.find((entry) => entry.id === mapping.calendarId);
    if (!mapping.detached && list && list.sourceId !== sourceId)
      throw new Error(`“${mapping.project}” is linked to a different Reminders account. Relink it in Settings.`);
  }
  if (state.sourceId !== sourceId) {
    state.sourceId = sourceId;
    await save();
  }
  const missing = (mapping: RemindersSyncMapping) =>
    `“${mapping.project}” has a removed project or Reminders list. Relink it in Settings to resume this pair; remaining notes and reminders were preserved.`;
  for (const mapping of state.mappings) {
    if (mapping.deleted) continue;
    if (mapping.detached) {
      warnings.push(missing(mapping));
      continue;
    }
    const listIndex = lists.findIndex((entry) => entry.id === mapping.calendarId);
    let project = projects.find(
      (entry) => taskBoardProjectNameKey(entry.name) === taskBoardProjectNameKey(mapping.project),
    );
    if (
      !project &&
      listIndex >= 0 &&
      mapping.baseProject !== undefined &&
      mapping.baseTitle !== undefined &&
      normalizeTaskBoardProjectName(lists[listIndex].title) === mapping.project &&
      mapping.project !== mapping.baseTitle
    ) {
      const original = projects.find(
        (entry) => taskBoardProjectNameKey(entry.name) === taskBoardProjectNameKey(mapping.baseProject!),
      );
      if (original && original.name !== mapping.project) {
        assertCurrent();
        await ports.renameProject(original.name, mapping.project);
        assertCurrent();
        original.name = mapping.project;
        project = original;
      }
    }
    if (listIndex >= 0 && lists[listIndex].writable === false) {
      mapping.detached = true;
      await save();
      warnings.push(
        `“${mapping.project}” is read-only in Reminders. Nothing was deleted; relink the writable list to resume.`,
      );
      continue;
    }
    if (!project || listIndex < 0) {
      if (parseSectionCalendarId(mapping.calendarId)?.sectionId === null)
        throw new Error(
          "Inbox represents Apple's permanent unsectioned reminders. Restore the Inbox project before syncing; move or delete its individual tasks instead.",
        );
      mapping.detached = true;
      if (!state.pendingContainerDeletion)
        state.pendingContainerDeletion = {
          project: mapping.project,
          calendarId: mapping.calendarId,
          sourceId,
          expectedTitle: mapping.baseTitle ?? mapping.project,
          direction: listIndex < 0 ? "to-obim" : "to-apple",
          confirmed: false,
          tasks: [],
          expectedReminders: [],
          trashedPaths: [],
        };
      await save();
      warnings.push(
        `“${mapping.project}” is missing on one side. Confirm its deletion in Reminders settings before removing the counterpart.`,
      );
      continue;
    }
    const list = lists[listIndex];
    const title = normalizeTaskBoardProjectName(list.title);
    // Legacy explicit mappings can intentionally have different names on their first v2 snapshot.
    if (mapping.baseProject === undefined || mapping.baseTitle === undefined) {
      mapping.project = project.name;
      mapping.baseProject = project.name;
      mapping.baseTitle = title;
      await save();
      continue;
    }
    const localChanged = project.name !== mapping.baseProject;
    const remoteChanged = title !== mapping.baseTitle;
    if (localChanged && remoteChanged && project.name !== title)
      throw new Error(
        `“${mapping.project}” was renamed differently in both apps. Give the project and list the same name, then synchronize again.`,
      );
    if (localChanged && project.name !== title) {
      if (
        sourceLists().some(
          (entry) =>
            entry.id !== list.id && taskBoardProjectNameKey(entry.title) === taskBoardProjectNameKey(project.name),
        )
      )
        throw new Error(
          `A Reminders list named “${project.name}” already exists. Resolve the duplicate before renaming.`,
        );
      const response = await apple({
        type: "rename-list",
        id: list.id,
        title: project.name,
        expectedTitle: list.title,
      });
      if (
        !response.list ||
        response.list.id !== list.id ||
        response.list.sourceId !== sourceId ||
        normalizeTaskBoardProjectName(response.list.title) !== project.name
      )
        throw new Error("Apple Reminders did not return the renamed list.");
      lists[listIndex] = response.list;
    } else if (remoteChanged && project.name !== title) {
      if (
        projects.some(
          (entry) => entry !== project && taskBoardProjectNameKey(entry.name) === taskBoardProjectNameKey(title),
        )
      )
        throw new Error(`An Obim project named “${title}” already exists. Resolve the duplicate before renaming.`);
      const from = project.name;
      mapping.project = title;
      await save();
      assertCurrent();
      await ports.renameProject(from, title);
      assertCurrent();
      project.name = title;
    }
    const nextTitle = normalizeTaskBoardProjectName(lists[listIndex].title);
    if (mapping.project !== project.name || mapping.baseProject !== project.name || mapping.baseTitle !== nextTitle) {
      mapping.project = project.name;
      mapping.baseProject = project.name;
      mapping.baseTitle = nextTitle;
      await save();
    }
  }
  const mappedProjects = new Set(state.mappings.map((mapping) => taskBoardProjectNameKey(mapping.project)));
  const mappedLists = new Set(state.mappings.map((mapping) => mapping.calendarId));
  const reservedNames = new Set<string>();
  for (const mapping of state.mappings) {
    if (!mapping.detached) continue;
    const list = lists.find((entry) => entry.id === mapping.calendarId);
    for (const name of [mapping.project, mapping.baseProject, mapping.baseTitle, list?.title])
      if (name) reservedNames.add(taskBoardProjectNameKey(name));
  }
  const pair = async (project: Project, list: AppleReminderList) => {
    state.mappings.push({
      project: project.name,
      calendarId: list.id,
      baseProject: project.name,
      baseTitle: normalizeTaskBoardProjectName(list.title),
    });
    mappedProjects.add(taskBoardProjectNameKey(project.name));
    mappedLists.add(list.id);
    await save();
  };
  for (const project of projects) {
    if (
      mappedProjects.has(taskBoardProjectNameKey(project.name)) ||
      reservedNames.has(taskBoardProjectNameKey(project.name))
    )
      continue;
    let list = sourceLists().find(
      (entry) => taskBoardProjectNameKey(entry.title) === taskBoardProjectNameKey(project.name),
    );
    if (list && mappedLists.has(list.id))
      throw new Error(
        `The Reminders list named “${project.name}” is already linked to another project. Relink it in Settings.`,
      );
    if (!list) {
      const response = await apple({ type: "create-list", title: project.name, sourceId });
      list = response.list;
      if (
        !list ||
        list.sourceId !== sourceId ||
        taskBoardProjectNameKey(list.title) !== taskBoardProjectNameKey(project.name) ||
        mappedLists.has(list.id)
      )
        throw new Error("Apple Reminders did not return a distinct list in the selected account.");
      if (!lists.some((entry) => entry.id === list!.id)) lists.push(list);
    }
    await pair(project, list);
  }
  for (const list of sourceLists()) {
    if (mappedLists.has(list.id)) continue;
    const name = normalizeTaskBoardProjectName(list.title);
    if (reservedNames.has(taskBoardProjectNameKey(name))) continue;
    if (projects.some((project) => taskBoardProjectNameKey(project.name) === taskBoardProjectNameKey(name)))
      throw new Error(`“${name}” already belongs to another project/list pair. Relink it in Settings.`);
    assertCurrent();
    await ports.createProject(name);
    assertCurrent();
    const project = { name };
    projects.push(project);
    await pair(project, list);
  }
  return result();
};
