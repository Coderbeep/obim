import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { shell } from "electron";
import type { RemindersSyncState } from "@shared/reminders-sync";
import type { FileOperationResult } from "@shared/file-operations";
import { resolveWorkspacePath } from "./workspace-paths";
import { requireRemindersWorkspace } from "./reminders-ownership";
import { queueWorkspaceMutation } from "./workspace-mutations";

/** A checkpoint may consume receipts, but only app Trash may issue them. */
export const assertRemindersDeletionReceipts = (
  workspacePath: string,
  current: RemindersSyncState,
  next: RemindersSyncState,
  expected: readonly string[],
  externalCheckpoint: boolean,
): void => {
  const currentIntents = current.taskDeletionIntents ?? [];
  const nextIntents = next.taskDeletionIntents ?? [];
  if (currentIntents.length !== expected.length || !currentIntents.every((id) => expected.includes(id)))
    throw new Error("Task deletion receipts changed during sync. Refresh and retry; they were preserved.");
  if (externalCheckpoint && nextIntents.some((id) => !currentIntents.includes(id)))
    throw new Error("Only an explicit app Trash operation can authorize task deletion.");
  for (const id of currentIntents.filter((item) => !nextIntents.includes(item))) {
    if (next.links[id]?.detached) continue;
    const taskPath = next.links[id]?.path ?? current.links[id]?.path;
    let restored = false;
    if (taskPath) {
      try {
        restored = lstatSync(resolveWorkspacePath(workspacePath, taskPath)).isFile();
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
      }
    }
    if (!restored) throw new Error("A task deletion receipt is still pending. Refresh before saving sync state.");
  }
};

export const trashRemindersFileWithIntent = async (
  workspacePath: unknown,
  relativePath: unknown,
  expectedContentHash: unknown,
  assertIntent: (root: string, relativePath: string, contentHash: string) => void,
): Promise<FileOperationResult> => {
  try {
    const root = requireRemindersWorkspace(workspacePath);
    if (
      typeof relativePath !== "string" ||
      typeof expectedContentHash !== "string" ||
      !/^[a-f0-9]{64}$/u.test(expectedContentHash)
    )
      throw new Error("Invalid Reminders deletion request.");
    const check = () => {
      requireRemindersWorkspace(root);
      assertIntent(root, relativePath, expectedContentHash);
    };
    check();
    await queueWorkspaceMutation(async () => {
      check();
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
      check();
      await shell.trashItem(filePath);
    });
    return { success: true };
  } catch (cause) {
    return { success: false, error: cause instanceof Error ? cause.message : "The task could not be moved to Trash." };
  }
};
