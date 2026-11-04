import { createHash } from "node:crypto";
import { lstat, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { app } from "electron";
import type { FileOperationResult } from "@shared/file-operations";
import { getFrontmatterProperty, parseFrontmatter } from "@shared/frontmatter";

import {
  emptyRemindersSyncState,
  isRemindersSyncId,
  migrateRemindersSyncState,
  prepareRemindersNotesSyncState,
  validateRemindersSyncState,
  type RemindersSyncState,
} from "@shared/reminders-sync";
import { resolveWorkspacePath } from "./workspace-paths";
import { mutateConfiguration } from "./config-persistence";
import { trustedIpcMain as ipcMain } from "./trusted-ipc";
import {
  assertRemindersAccountOwner,
  claimRemindersAccount,
  getRemindersAccountOwnership,
  releaseRemindersAccount,
  requireRemindersWorkspace,
} from "./reminders-ownership";
import { queueWorkspaceRead } from "./workspace-mutations";
import { assertRemindersDeletionReceipts, trashRemindersFileWithIntent } from "./reminders-checkpoint";
import {
  readRawRemindersSectionSyncState,
  recordRemindersSectionTrashIntent,
  registerRemindersSectionSyncStateIpc,
} from "./reminders-section-state";

const requireCurrentWorkspace = requireRemindersWorkspace;

const statePath = (workspacePath: unknown) => {
  const key = createHash("sha256").update(requireCurrentWorkspace(workspacePath)).digest("hex");
  return path.join(app.getPath("userData"), "apple-reminders", `${key}.json`);
};

/** Inaccessible files must never be mistaken for a deletion in the other app. */
export const remindersTaskFileExists = async (workspacePath: unknown, relativePath: unknown): Promise<boolean> => {
  const root = requireCurrentWorkspace(workspacePath);
  if (
    typeof relativePath !== "string" ||
    !relativePath ||
    relativePath.includes("\\") ||
    path.isAbsolute(relativePath) ||
    /^[a-z]:/iu.test(relativePath) ||
    !relativePath.split("/").every((part) => part && part !== "." && part !== "..")
  ) {
    throw new Error("Invalid task path for Reminders sync.");
  }
  try {
    await lstat(resolveWorkspacePath(root, relativePath));
    requireCurrentWorkspace(workspacePath);
    return true;
  } catch (cause) {
    requireCurrentWorkspace(workspacePath);
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw cause;
  }
};

export const readRawRemindersSyncState = (workspacePath: unknown): RemindersSyncState => {
  const filePath = statePath(workspacePath);
  try {
    return migrateRemindersSyncState(JSON.parse(readFileSync(filePath, "utf8")));
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT" && !existsSync(`${filePath}.bak`))
      return emptyRemindersSyncState();
    // A recovery copy may contain a deletion which the current snapshot canceled.
    throw new Error("Saved Reminders sync settings are invalid. They have been preserved for recovery.", { cause });
  }
};

export const readRemindersSyncState = (workspacePath: unknown): RemindersSyncState => {
  const state = readRawRemindersSyncState(workspacePath);
  if (
    state.enabled &&
    (!app.isPackaged ||
      !state.sourceId ||
      getRemindersAccountOwnership(workspacePath, state.sourceId).ownerWorkspacePath !==
        requireCurrentWorkspace(workspacePath))
  ) {
    return { ...state, enabled: false };
  }
  return state;
};

const commitRemindersSyncState = async (
  workspacePath: unknown,
  value: unknown,
  expectedIntents: readonly string[] | undefined,
): Promise<void> => {
  const filePath = statePath(workspacePath);
  if (!validateRemindersSyncState(value)) throw new Error("Invalid Reminders sync settings.");
  // Clone before awaiting so a caller cannot change the validated checkpoint.
  const state: RemindersSyncState = structuredClone(value);
  const before = readRawRemindersSyncState(workspacePath);
  prepareRemindersNotesSyncState(before, state);
  const expected = expectedIntents ?? before.taskDeletionIntents ?? [];
  if (state.enabled) {
    if (!app.isPackaged)
      throw new Error("Development builds use a separate Reminders list. Legacy account sync cannot be enabled here.");
    if (readRawRemindersSectionSyncState(workspacePath).connection)
      throw new Error(
        "This workspace uses project sections. Disconnect that connection before enabling legacy list sync.",
      );
    if (!state.sourceId) throw new Error("Choose the Reminders account before enabling synchronization.");
    await claimRemindersAccount(workspacePath, state.sourceId);
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await mutateConfiguration<Record<string, unknown>, void>(filePath, (previous) => {
    statePath(workspacePath);
    const current = readRawRemindersSyncState(workspacePath);
    const next = prepareRemindersNotesSyncState(current, state);
    if (state.enabled) {
      if (!app.isPackaged)
        throw new Error(
          "Development builds use a separate Reminders list. Legacy account sync cannot be enabled here.",
        );
      if (readRawRemindersSectionSyncState(workspacePath).connection)
        throw new Error(
          "This workspace uses project sections. Disconnect that connection before enabling legacy list sync.",
        );
      assertRemindersAccountOwner(workspacePath, state.sourceId);
    }
    assertRemindersDeletionReceipts(
      requireCurrentWorkspace(workspacePath),
      current,
      next,
      expected,
      Boolean(expectedIntents),
    );
    if (Object.keys(previous).length) {
      try {
        migrateRemindersSyncState(previous);
      } catch {
        throw new Error("Saved Reminders sync settings are invalid. They have been preserved for recovery.");
      }
    }
    for (const key of Object.keys(previous)) delete previous[key];
    Object.assign(previous, next);
  });
};

export const writeRemindersSyncState = async (
  workspacePath: unknown,
  value: unknown,
  expectedTaskDeletionIntents?: readonly string[],
): Promise<void> => {
  const snapshot: unknown = structuredClone(value);
  const baseline = expectedTaskDeletionIntents ? [...expectedTaskDeletionIntents] : undefined;
  const commit = () => queueWorkspaceRead(() => commitRemindersSyncState(workspacePath, snapshot, baseline));
  if (
    validateRemindersSyncState(snapshot) &&
    (snapshot.syncNotes !== false) !== (readRawRemindersSyncState(workspacePath).syncNotes !== false)
  ) {
    const { queueRemindersPreferenceChange } = await import("./apple-reminders");
    return queueRemindersPreferenceChange(commit);
  }
  return commit();
};

/** Only explicit app Trash operations authorize mirrored task deletion. */
export const recordRemindersTrashIntent = async (workspacePath: unknown, filePath: string): Promise<void> => {
  const root = requireCurrentWorkspace(workspacePath);
  if (readRawRemindersSectionSyncState(root).connection) {
    await recordRemindersSectionTrashIntent(root, filePath);
    return;
  }
  if (!app.isPackaged) return;
  const state = readRawRemindersSyncState(root);
  if (!state.sourceId || getRemindersAccountOwnership(root, state.sourceId).ownerWorkspacePath !== root) return;
  const relativePath = path.relative(root, filePath).replaceAll("\\", "/");
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath))
    throw new Error("The task is outside this workspace.");
  const candidates = Object.entries(state.links).filter(
    ([, link]) =>
      !link.detached && (!relativePath || link.path === relativePath || link.path.startsWith(`${relativePath}/`)),
  );
  const ids: string[] = [];
  for (const [id, link] of candidates) {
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
  if (!ids.length) return;
  const intents = [...new Set([...(state.taskDeletionIntents ?? []), ...ids])];
  if (intents.length !== state.taskDeletionIntents?.length)
    await commitRemindersSyncState(root, { ...state, taskDeletionIntents: intents }, undefined);
};

export const trashRemindersTaskFile = async (
  workspacePath: unknown,
  relativePath: unknown,
  expectedContentHash: unknown,
): Promise<FileOperationResult> => {
  return trashRemindersFileWithIntent(
    workspacePath,
    relativePath,
    expectedContentHash,
    (root, relative, contentHash) => {
      if (!app.isPackaged)
        throw new Error("Finish legacy project deletion in the installed app. Development builds preserve its notes.");
      const state = readRawRemindersSyncState(root);
      if (!state.sourceId) throw new Error("This workspace has no connected Reminders account.");
      assertRemindersAccountOwner(root, state.sourceId);
      if (
        !state.pendingContainerDeletion?.confirmed ||
        !state.pendingContainerDeletion.appleDeleted ||
        !state.pendingContainerDeletion.tasks.some((task) => task.path === relative && task.contentHash === contentHash)
      )
        throw new Error("The task is not part of the confirmed project deletion.");
    },
  );
};

export const disconnectRemindersAccount = async (workspacePath: unknown, sourceId: unknown): Promise<void> => {
  const state = readRawRemindersSyncState(workspacePath);
  if (state.enabled || state.pendingCreate || state.pendingContainerDeletion || state.taskDeletionIntents?.length)
    throw new Error("Pause sync and finish interrupted operations before disconnecting this workspace.");
  await releaseRemindersAccount(workspacePath, sourceId);
};

export const registerRemindersSyncStateIpc = () => {
  registerRemindersSectionSyncStateIpc();
  ipcMain.handle("get-reminders-account-ownership", (_event, workspacePath: unknown, sourceId: unknown) =>
    getRemindersAccountOwnership(workspacePath, sourceId),
  );
  ipcMain.handle("release-reminders-account", (_event, workspacePath: unknown, sourceId: unknown) =>
    queueWorkspaceRead(() => disconnectRemindersAccount(workspacePath, sourceId)),
  );
  ipcMain.handle(
    "trash-reminders-task-file",
    (_event, workspacePath: unknown, relativePath: unknown, contentHash: unknown) =>
      trashRemindersTaskFile(workspacePath, relativePath, contentHash),
  );
  ipcMain.handle("reminders-task-file-exists", (_event, workspacePath: unknown, relativePath: unknown) =>
    remindersTaskFileExists(workspacePath, relativePath),
  );
  ipcMain.handle("read-reminders-sync-state", (_event, workspacePath: unknown) =>
    queueWorkspaceRead(async () => readRemindersSyncState(workspacePath)),
  );
  ipcMain.handle(
    "write-reminders-sync-state",
    (_event, workspacePath: unknown, state: unknown, expectedIntents: unknown) => {
      if (
        !Array.isArray(expectedIntents) ||
        expectedIntents.length > 100_000 ||
        expectedIntents.some((id) => !isRemindersSyncId(id)) ||
        new Set(expectedIntents).size !== expectedIntents.length
      )
        throw new Error("Refresh Reminders state before saving its deletion receipts.");
      return writeRemindersSyncState(workspacePath, state, expectedIntents);
    },
  );
};
