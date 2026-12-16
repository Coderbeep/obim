import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { emptyRemindersSyncState, migrateRemindersSyncState } from "@shared/reminders-sync";
import { emptyRemindersSectionSyncState, validateRemindersSectionSyncState } from "@shared/reminders-section-sync";
import { requireRemindersWorkspace } from "./reminders-ownership";

type Checkpoint = "sync" | "section";

export const remindersCheckpointPath = (workspacePath: unknown, kind: Checkpoint) => {
  const root = requireRemindersWorkspace(workspacePath);
  const key = createHash("sha256").update(root).digest("hex");
  return path.join(
    app.getPath("userData"),
    "apple-reminders",
    kind === "section" ? `${key}.sections.json` : `${key}.json`,
  );
};

const readCheckpoint = <T>(
  workspacePath: unknown,
  kind: Checkpoint,
  empty: () => T,
  parse: (value: unknown) => T,
): T => {
  const filePath = remindersCheckpointPath(workspacePath, kind);
  try {
    return parse(JSON.parse(readFileSync(filePath, "utf8")));
  } catch (cause) {
    // A recovery copy may contain a deletion which the current snapshot canceled.
    if ((cause as NodeJS.ErrnoException).code === "ENOENT" && !existsSync(`${filePath}.bak`)) return empty();
    throw new Error(`Saved Reminders ${kind} settings are invalid. They have been preserved for recovery.`, { cause });
  }
};

export const readRawRemindersSyncState = (workspacePath: unknown) =>
  readCheckpoint(workspacePath, "sync", emptyRemindersSyncState, migrateRemindersSyncState);

export const readRawRemindersSectionSyncState = (workspacePath: unknown) =>
  readCheckpoint(workspacePath, "section", emptyRemindersSectionSyncState, (value) => {
    if (!validateRemindersSectionSyncState(value)) throw new Error("Invalid sections checkpoint");
    return value;
  });
