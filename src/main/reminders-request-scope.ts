import { isAppleRemindersRequest } from "@shared/apple-reminders";
import { lstatSync } from "node:fs";
import { resolveWorkspacePath } from "./workspace-paths";
import { assertRemindersAccountOwner, requireRemindersWorkspace } from "./reminders-ownership";
import { readRawRemindersSyncState } from "./reminders-sync-state";

const ownedState = (workspacePath: unknown) => {
  const root = requireRemindersWorkspace(workspacePath);
  const state = readRawRemindersSyncState(root);
  if (!state.enabled || !state.sourceId) throw new Error("Reminders sync is paused for this workspace.");
  assertRemindersAccountOwner(root, state.sourceId);
  return state;
};

export const assertRemindersRequestScope = (workspacePath: unknown, request: unknown) => {
  requireRemindersWorkspace(workspacePath);
  if (!isAppleRemindersRequest(request)) throw new Error("Invalid Reminders request.");
  if (request.type === "snapshot") return;
  const state = ownedState(workspacePath);
  if (request.type === "create-list") {
    if (request.sourceId !== state.sourceId) throw new Error("The Reminders list belongs to a different account.");
    return;
  }
  const listId =
    request.type === "upsert"
      ? request.reminder.calendarId
      : request.type === "rename-list" || request.type === "delete-list"
        ? request.id
        : request.expected.calendarId;
  const mapping = state.mappings.find((item) => item.calendarId === listId);
  if (!mapping || (mapping.detached && request.type !== "delete-list"))
    throw new Error("The Reminders list is not connected to this workspace.");
  if (request.type === "delete-list") {
    const intent = state.pendingContainerDeletion;
    if (
      request.sourceId !== state.sourceId ||
      !intent?.confirmed ||
      intent.sourceId !== state.sourceId ||
      intent.calendarId !== request.id ||
      intent.expectedTitle !== request.expectedTitle
    )
      throw new Error("The list is not part of a confirmed project deletion.");
    const revisions = (items: typeof request.expectedReminders) =>
      JSON.stringify(
        items
          .map((item) => ({ id: item.id, revision: item.revision ?? null }))
          .sort((left, right) => left.id.localeCompare(right.id)),
      );
    if (revisions(request.expectedReminders) !== revisions(intent.expectedReminders))
      throw new Error("The deletion request changed after confirmation. Newer reminders were preserved.");
    return;
  }
  if (
    request.type === "rename-list" ||
    (request.type === "upsert" && !request.reminder.id && !request.reminder.externalId)
  )
    return;
  const reminder = request.type === "upsert" ? request.reminder : request.expected;
  const pairing = Object.entries(state.links).find(
    ([, link]) =>
      !link.detached &&
      (link.reminderId === reminder.id || (link.externalId && link.externalId === reminder.externalId)),
  );
  if (!pairing) throw new Error("The reminder is not paired with a task in this workspace.");
  if (request.type === "delete") {
    const [taskId, link] = pairing;
    if (!state.taskDeletionIntents?.includes(taskId))
      throw new Error("A missing file is not permission to delete its Apple reminder.");
    if (!link.revision || request.expected.revision !== link.revision)
      throw new Error("The Apple reminder changed after the last safe sync. Its information was preserved.");
    try {
      lstatSync(resolveWorkspacePath(requireRemindersWorkspace(workspacePath), link.path));
      throw new Error("The task note is still present. Its Apple reminder was preserved.");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    }
  }
};
