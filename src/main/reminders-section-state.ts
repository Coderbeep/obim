import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import { getFrontmatterProperty, parseFrontmatter } from "@shared/frontmatter";
import { isRemindersSyncId, prepareRemindersNotesSyncState } from "@shared/reminders-sync";
import {
  emptyRemindersSectionSyncState,
  remindersSectionEngineIsEmpty,
  validateRemindersSectionSyncState,
  type RemindersSectionSyncState,
} from "@shared/reminders-section-sync";
import { mutateConfiguration } from "./config-persistence";
import { assertRemindersDeletionReceipts, trashRemindersFileWithIntent } from "./reminders-checkpoint";
import {
  assertRemindersListOwner,
  claimRemindersList,
  getRemindersListOwnership,
  releaseRemindersList,
  requireRemindersWorkspace,
} from "./reminders-ownership";
import { trustedIpcMain as ipcMain } from "./trusted-ipc";
import { resolveWorkspacePath } from "./workspace-paths";
import { queueWorkspaceRead } from "./workspace-mutations";
import { readRawRemindersSyncState } from "./reminders-sync-state";

const statePath = (workspacePath: unknown) => {
  const root = requireRemindersWorkspace(workspacePath);
  const key = createHash("sha256").update(root).digest("hex");
  return path.join(app.getPath("userData"), "apple-reminders", `${key}.sections.json`);
};

export const readRawRemindersSectionSyncState = (workspacePath: unknown): RemindersSectionSyncState => {
  const filePath = statePath(workspacePath);
  try {
    const value: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!validateRemindersSectionSyncState(value)) throw new Error("Invalid sections checkpoint");
    return value;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT" && !existsSync(`${filePath}.bak`))
      return emptyRemindersSectionSyncState();
    throw new Error("Saved Reminders section settings are invalid. They have been preserved for recovery.", { cause });
  }
};

export const readRemindersSectionSyncState = (workspacePath: unknown): RemindersSectionSyncState => {
  const state = readRawRemindersSectionSyncState(workspacePath);
  const connection = state.connection;
  if (
    state.engine.enabled &&
    (!connection ||
      getRemindersListOwnership(workspacePath, connection.sourceId, connection.calendarId).ownerWorkspacePath !==
        requireRemindersWorkspace(workspacePath))
  )
    return { ...state, engine: { ...state.engine, enabled: false } };
  return state;
};

const sameConnection = (left: RemindersSectionSyncState, right: RemindersSectionSyncState): boolean =>
  left.connection?.sourceId === right.connection?.sourceId &&
  left.connection?.calendarId === right.connection?.calendarId;

const assertConnectionTransition = (current: RemindersSectionSyncState, next: RemindersSectionSyncState) => {
  if (
    !sameConnection(current, next) &&
    (current.engine.enabled || !remindersSectionEngineIsEmpty(current.engine) || current.connection !== undefined)
  )
    throw new Error("Disconnect the paused, empty Reminders section connection before choosing another list.");
};

const assertLegacyPaused = (
  workspacePath: string,
  current: RemindersSectionSyncState,
  next: RemindersSectionSyncState,
) => {
  if (!next.engine.enabled && (current.connection || !next.connection)) return;
  const legacy = readRawRemindersSyncState(workspacePath);
  if (legacy.enabled && app.isPackaged)
    throw new Error("Pause the existing project-list synchronization before setting up project sections.");
  if (legacy.pendingCreate || legacy.pendingContainerDeletion || legacy.taskDeletionIntents?.length)
    throw new Error("Finish the existing project-list recovery before setting up project sections.");
};

const commitSectionState = async (
  workspacePath: unknown,
  value: unknown,
  expectedIntents: readonly string[] | undefined,
): Promise<void> => {
  const root = requireRemindersWorkspace(workspacePath);
  const filePath = statePath(root);
  if (!validateRemindersSectionSyncState(value)) throw new Error("Invalid Reminders section settings.");
  const state = structuredClone(value);
  const before = readRawRemindersSectionSyncState(root);
  prepareRemindersNotesSyncState(before.engine, state.engine);
  assertConnectionTransition(before, state);
  assertLegacyPaused(root, before, state);
  const expected = expectedIntents ?? before.engine.taskDeletionIntents ?? [];
  if (state.engine.enabled) {
    if (!state.connection) throw new Error("Choose the Reminders list before enabling synchronization.");
    await claimRemindersList(root, state.connection.sourceId, state.connection.calendarId);
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await mutateConfiguration<Record<string, unknown>, void>(filePath, (previous) => {
    requireRemindersWorkspace(root);
    const current = readRawRemindersSectionSyncState(root);
    const next = { ...state, engine: prepareRemindersNotesSyncState(current.engine, state.engine) };
    assertConnectionTransition(current, state);
    assertLegacyPaused(root, current, state);
    if (state.engine.enabled && state.connection)
      assertRemindersListOwner(root, state.connection.sourceId, state.connection.calendarId);
    assertRemindersDeletionReceipts(root, current.engine, next.engine, expected, Boolean(expectedIntents));
    if (Object.keys(previous).length && !validateRemindersSectionSyncState(previous))
      throw new Error("Saved Reminders section settings are invalid. They have been preserved for recovery.");
    for (const key of Object.keys(previous)) delete previous[key];
    Object.assign(previous, next);
  });
};

export const writeRemindersSectionSyncState = async (
  workspacePath: unknown,
  value: unknown,
  expectedTaskDeletionIntents?: readonly string[],
): Promise<void> => {
  const state = structuredClone(value);
  const expected = expectedTaskDeletionIntents ? [...expectedTaskDeletionIntents] : undefined;
  const commit = () => queueWorkspaceRead(() => commitSectionState(workspacePath, state, expected));
  if (
    validateRemindersSectionSyncState(state) &&
    (state.engine.syncNotes !== false) !== (readRawRemindersSectionSyncState(workspacePath).engine.syncNotes !== false)
  ) {
    const { queueRemindersPreferenceChange } = await import("./apple-reminders");
    return queueRemindersPreferenceChange(commit);
  }
  return commit();
};

export const recordRemindersSectionTrashIntent = async (workspacePath: unknown, filePath: string): Promise<void> => {
  const root = requireRemindersWorkspace(workspacePath);
  const state = readRawRemindersSectionSyncState(root);
  const connection = state.connection;
  if (
    !connection ||
    getRemindersListOwnership(root, connection.sourceId, connection.calendarId).ownerWorkspacePath !== root
  )
    return;
  const relative = path.relative(root, filePath).replaceAll("\\", "/");
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("The task is outside this workspace.");
  const ids: string[] = [];
  for (const [id, link] of Object.entries(state.engine.links)) {
    if (link.detached || (relative && link.path !== relative && !link.path.startsWith(`${relative}/`))) continue;
    let source: string;
    try {
      source = await readFile(resolveWorkspacePath(root, link.path), "utf8");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw cause;
    }
    const identity = getFrontmatterProperty(parseFrontmatter(source), "reminders-id")?.value;
    if (identity?.kind === "string" && identity.value.toLowerCase() === id) ids.push(id);
  }
  const intents = [...new Set([...(state.engine.taskDeletionIntents ?? []), ...ids])];
  if (intents.length !== (state.engine.taskDeletionIntents?.length ?? 0))
    await commitSectionState(root, { ...state, engine: { ...state.engine, taskDeletionIntents: intents } }, undefined);
};

export const trashRemindersSectionTaskFile = (workspacePath: unknown, relativePath: unknown, contentHash: unknown) =>
  trashRemindersFileWithIntent(workspacePath, relativePath, contentHash, (root, relative, hash) => {
    const { engine, connection } = readRawRemindersSectionSyncState(root);
    if (!connection) throw new Error("This workspace has no connected Reminders list.");
    assertRemindersListOwner(root, connection.sourceId, connection.calendarId);
    if (
      !engine.pendingContainerDeletion?.confirmed ||
      !engine.pendingContainerDeletion.appleDeleted ||
      !engine.pendingContainerDeletion.tasks.some((task) => task.path === relative && task.contentHash === hash)
    )
      throw new Error("The task is not part of the confirmed project deletion.");
  });

export const disconnectRemindersList = async (workspacePath: unknown, sourceId: unknown, calendarId: unknown) => {
  const state = readRawRemindersSectionSyncState(workspacePath);
  if (!state.connection || state.connection.sourceId !== sourceId || state.connection.calendarId !== calendarId)
    throw new Error("The Reminders list connection changed. Refresh before disconnecting it.");
  if (
    state.engine.enabled ||
    state.engine.pendingCreate ||
    state.engine.pendingContainerDeletion ||
    state.engine.taskDeletionIntents?.length
  )
    throw new Error("Pause sync and finish interrupted operations before disconnecting this workspace.");
  const owner = getRemindersListOwnership(workspacePath, sourceId, calendarId).ownerWorkspacePath;
  if (owner) await releaseRemindersList(workspacePath, sourceId, calendarId);
  if (remindersSectionEngineIsEmpty(state.engine)) {
    const filePath = statePath(workspacePath);
    await mkdir(path.dirname(filePath), { recursive: true });
    await mutateConfiguration<Record<string, unknown>, void>(filePath, (value) => {
      const current = readRawRemindersSectionSyncState(workspacePath);
      if (!sameConnection(current, state) || current.engine.enabled || !remindersSectionEngineIsEmpty(current.engine))
        throw new Error("The Reminders connection changed before it could be disconnected.");
      for (const key of Object.keys(value)) delete value[key];
      const empty = emptyRemindersSectionSyncState();
      if (current.engine.syncNotes !== undefined) empty.engine.syncNotes = current.engine.syncNotes;
      if (current.engine.notesSyncRevision !== undefined)
        empty.engine.notesSyncRevision = current.engine.notesSyncRevision;
      Object.assign(value, empty);
    });
  }
};

export const registerRemindersSectionSyncStateIpc = () => {
  ipcMain.handle("get-reminders-list-ownership", (_event, workspace: unknown, source: unknown, calendar: unknown) =>
    getRemindersListOwnership(workspace, source, calendar),
  );
  ipcMain.handle("release-reminders-list", (_event, workspace: unknown, source: unknown, calendar: unknown) =>
    queueWorkspaceRead(() => disconnectRemindersList(workspace, source, calendar)),
  );
  ipcMain.handle("read-reminders-section-sync-state", (_event, workspace: unknown) =>
    queueWorkspaceRead(async () => readRemindersSectionSyncState(workspace)),
  );
  ipcMain.handle(
    "write-reminders-section-sync-state",
    (_event, workspace: unknown, state: unknown, expected: unknown) => {
      if (
        !Array.isArray(expected) ||
        expected.length > 100_000 ||
        !expected.every(isRemindersSyncId) ||
        new Set(expected).size !== expected.length
      )
        throw new Error("Refresh Reminders section state before saving its deletion receipts.");
      return writeRemindersSectionSyncState(workspace, state, expected);
    },
  );
  ipcMain.handle("trash-reminders-section-task-file", (_event, workspace: unknown, relative: unknown, hash: unknown) =>
    trashRemindersSectionTaskFile(workspace, relative, hash),
  );
};
