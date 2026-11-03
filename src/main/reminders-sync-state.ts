import { createHash } from "node:crypto";
import { lstat, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { app, shell } from "electron";
import type { FileOperationResult } from "@shared/file-operations";
import { getFrontmatterProperty, parseFrontmatter } from "@shared/frontmatter";

import {
  emptyRemindersSyncState,
  isRemindersSyncId,
  migrateRemindersSyncState,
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
import { queueWorkspaceMutation, queueWorkspaceRead } from "./workspace-mutations";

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
    (!state.sourceId ||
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
  const expected = expectedIntents ?? before.taskDeletionIntents ?? [];
  if (state.enabled) {
    if (!state.sourceId) throw new Error("Choose the Reminders account before enabling synchronization.");
    await claimRemindersAccount(workspacePath, state.sourceId);
  }
  await mkdir(path.dirname(filePath), { recursive: true });
  await mutateConfiguration<Record<string, unknown>, void>(filePath, (previous) => {
    statePath(workspacePath);
    const current = readRawRemindersSyncState(workspacePath);
    if (state.enabled) assertRemindersAccountOwner(workspacePath, state.sourceId);
    const currentIntents = current.taskDeletionIntents ?? [];
    const nextIntents = state.taskDeletionIntents ?? [];
    const same = (left: readonly string[], right: readonly string[]) =>
      left.length === right.length && left.every((id) => right.includes(id));
    if (!same(currentIntents, expected))
      throw new Error("Task deletion receipts changed during sync. Refresh and retry; they were preserved.");
    if (expectedIntents && nextIntents.some((id) => !currentIntents.includes(id)))
      throw new Error("Only an explicit app Trash operation can authorize task deletion.");
    for (const id of currentIntents.filter((item) => !nextIntents.includes(item))) {
      if (state.links[id]?.detached) continue;
      const taskPath = state.links[id]?.path ?? current.links[id]?.path;
      let restored = false;
      if (taskPath) {
        try {
          restored = lstatSync(resolveWorkspacePath(requireCurrentWorkspace(workspacePath), taskPath)).isFile();
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
        }
      }
      if (!restored) throw new Error("A task deletion receipt is still pending. Refresh before saving sync state.");
    }
    if (Object.keys(previous).length) {
      try {
        migrateRemindersSyncState(previous);
      } catch {
        throw new Error("Saved Reminders sync settings are invalid. They have been preserved for recovery.");
      }
    }
    for (const key of Object.keys(previous)) delete previous[key];
    Object.assign(previous, state);
  });
};

export const writeRemindersSyncState = async (
  workspacePath: unknown,
  value: unknown,
  expectedTaskDeletionIntents?: readonly string[],
): Promise<void> => {
  const snapshot: unknown = structuredClone(value);
  const baseline = expectedTaskDeletionIntents ? [...expectedTaskDeletionIntents] : undefined;
  return queueWorkspaceRead(() => commitRemindersSyncState(workspacePath, snapshot, baseline));
};

/** Only explicit app Trash operations authorize mirrored task deletion. */
export const recordRemindersTrashIntent = async (workspacePath: unknown, filePath: string): Promise<void> => {
  const root = requireCurrentWorkspace(workspacePath);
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
  try {
    const root = requireCurrentWorkspace(workspacePath);
    if (
      typeof relativePath !== "string" ||
      typeof expectedContentHash !== "string" ||
      !/^[a-f0-9]{64}$/u.test(expectedContentHash)
    )
      throw new Error("Invalid Reminders deletion request.");
    const checkIntent = () => {
      requireCurrentWorkspace(root);
      const state = readRawRemindersSyncState(root);
      if (!state.sourceId) throw new Error("This workspace has no connected Reminders account.");
      assertRemindersAccountOwner(root, state.sourceId);
      if (
        !state.pendingContainerDeletion?.confirmed ||
        !state.pendingContainerDeletion.appleDeleted ||
        !state.pendingContainerDeletion.tasks.some(
          (task) => task.path === relativePath && task.contentHash === expectedContentHash,
        )
      )
        throw new Error("The task is not part of the confirmed project deletion.");
    };
    checkIntent();
    await queueWorkspaceMutation(async () => {
      checkIntent();
      const filePath = resolveWorkspacePath(root, relativePath);
      let source: Buffer;
      try {
        source = await readFile(filePath);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") return;
        throw cause;
      }
      if (createHash("sha256").update(source).digest("hex") !== expectedContentHash)
        throw new Error("The task changed after deletion was requested. Its content was preserved.");
      checkIntent();
      await shell.trashItem(filePath);
    });
    return { success: true };
  } catch (cause) {
    return { success: false, error: cause instanceof Error ? cause.message : "The task could not be moved to Trash." };
  }
};

export const disconnectRemindersAccount = async (workspacePath: unknown, sourceId: unknown): Promise<void> => {
  const state = readRawRemindersSyncState(workspacePath);
  if (state.enabled || state.pendingCreate || state.pendingContainerDeletion || state.taskDeletionIntents?.length)
    throw new Error("Pause sync and finish interrupted operations before disconnecting this workspace.");
  await releaseRemindersAccount(workspacePath, sourceId);
};

export const registerRemindersSyncStateIpc = () => {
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
