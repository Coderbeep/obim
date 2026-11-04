import { isAppleRemindersRequest, type AppleRemindersSectionRequest } from "@shared/apple-reminders";
import { parseSectionCalendarId, sectionCalendarId } from "@shared/reminders-sections";
import { lstatSync } from "node:fs";
import { app } from "electron";
import { resolveWorkspacePath } from "./workspace-paths";
import {
  assertRemindersAccountOwner,
  assertRemindersListOwner,
  requireRemindersWorkspace,
} from "./reminders-ownership";
import { readRawRemindersSyncState } from "./reminders-sync-state";
import { readRawRemindersSectionSyncState } from "./reminders-section-state";
import { remindersSectionEngineIsEmpty } from "@shared/reminders-section-sync";

const assertSectionRequestScope = (workspacePath: unknown, request: AppleRemindersSectionRequest) => {
  const root = requireRemindersWorkspace(workspacePath);
  const saved = readRawRemindersSectionSyncState(root);
  if (request.type === "section-snapshot") {
    if (
      saved.connection &&
      (request.calendarId !== saved.connection.calendarId || request.sourceId !== saved.connection.sourceId)
    )
      throw new Error("The Reminders snapshot is outside this workspace's selected list.");
    return;
  }
  const legacy = readRawRemindersSyncState(root);
  if (legacy.enabled && app.isPackaged)
    throw new Error("Pause the existing project-list synchronization before setting up project sections.");
  if (legacy.pendingCreate || legacy.pendingContainerDeletion || legacy.taskDeletionIntents?.length)
    throw new Error("Finish the existing project-list recovery before setting up project sections.");
  if (request.type === "create-section-list") {
    if (saved.connection || saved.engine.enabled || !remindersSectionEngineIsEmpty(saved.engine))
      throw new Error("Disconnect the paused, empty section connection before creating a different list.");
    return;
  }
  const { connection, engine } = saved;
  if (!connection || !engine.enabled) throw new Error("Reminders section sync is paused for this workspace.");
  if (connection.sourceId !== request.sourceId || connection.calendarId !== request.calendarId)
    throw new Error("The Reminders request is outside this workspace's selected list.");
  assertRemindersListOwner(root, connection.sourceId, connection.calendarId);
  if (request.type === "section-upsert" && request.reminder.notes !== undefined) {
    if (engine.syncNotes === false) throw new Error("Note syncing is off. Apple Reminders notes were preserved.");
    if ((request.notesSyncRevision ?? 0) !== (engine.notesSyncRevision ?? 0))
      throw new Error("Notes synchronization settings changed. Refresh before continuing.");
  }
  if (request.type === "delete-section" && request.id === null)
    throw new Error("Apple's unsectioned Inbox is permanent. Move or delete its tasks instead.");
  if (
    (request.type === "create-section" || request.type === "rename-section") &&
    request.title.trim().replace(/\s+/gu, " ").toLocaleLowerCase() === "inbox"
  )
    throw new Error("Inbox is reserved for reminders outside named sections. Choose another project name.");
  if (request.type === "create-section") return;

  const targetSection =
    request.type === "section-upsert"
      ? request.reminder.sectionId
      : request.type === "section-delete"
        ? request.expected.sectionId
        : request.id;
  const virtualCalendar = sectionCalendarId(connection.calendarId, targetSection);
  const mapping = engine.mappings.find((item) => item.calendarId === virtualCalendar);
  if (!mapping || (mapping.detached && request.type !== "delete-section"))
    throw new Error("The Reminders section is not connected to this workspace.");
  if (request.type === "delete-section") {
    const intent = engine.pendingContainerDeletion;
    if (
      !intent?.confirmed ||
      intent.direction !== "to-apple" ||
      intent.sourceId !== connection.sourceId ||
      intent.calendarId !== virtualCalendar ||
      intent.expectedTitle !== request.expectedTitle
    )
      throw new Error("The section is not part of a confirmed project deletion.");
    const expected = intent.expectedReminders.map((item) => {
      const section = parseSectionCalendarId(item.calendarId);
      if (!section || section.calendarId !== connection.calendarId || section.sectionId !== request.id)
        throw new Error("The confirmed deletion belongs to a different Reminders section.");
      return { ...item, calendarId: connection.calendarId, sectionId: section.sectionId };
    });
    const recordedNotes = new Set(expected.filter((item) => item.notes !== undefined).map((item) => item.id));
    const normalized = (items: typeof request.expectedReminders) =>
      JSON.stringify(
        items
          .map((item) => ({
            id: item.id,
            externalId: item.externalId ?? null,
            revision: item.revision ?? null,
            calendarId: item.calendarId,
            sectionId: item.sectionId,
            title: item.title,
            completed: item.completed,
            dueDate: item.dueDate ?? null,
            priority: item.priority ?? null,
            tags: [...(item.tags ?? [])].sort(),
            ...(recordedNotes.has(item.id) ? { notes: item.notes } : {}),
          }))
          .sort((left, right) => left.id.localeCompare(right.id)),
      );
    if (
      expected.some((item) => !Array.isArray(item.tags)) ||
      normalized(expected as typeof request.expectedReminders) !== normalized(request.expectedReminders)
    )
      throw new Error("The deletion request changed after confirmation. Newer reminders were preserved.");
    return;
  }
  if (request.type === "rename-section") return;
  if (request.type === "section-upsert" && !request.reminder.id && !request.reminder.externalId) {
    const intent = engine.pendingCreate;
    if (
      !intent ||
      intent.direction !== "to-apple" ||
      intent.fields.calendarId !== virtualCalendar ||
      intent.reminderId ||
      intent.externalId ||
      intent.fields.title !== request.reminder.title ||
      intent.fields.completed !== request.reminder.completed ||
      intent.fields.dueDate !== request.reminder.dueDate ||
      intent.fields.priority !== request.reminder.priority ||
      intent.fields.notes !== request.reminder.notes ||
      !Array.isArray(intent.fields.tags) ||
      JSON.stringify([...intent.fields.tags].sort()) !== JSON.stringify([...request.reminder.tags].sort())
    )
      throw new Error("Save the reminder creation journal before creating its Apple reminder.");
    return;
  }
  const reminder = request.type === "section-upsert" ? request.reminder : request.expected;
  const pairing = Object.entries(engine.links).find(
    ([, link]) =>
      !link.detached &&
      (link.reminderId === reminder.id || (link.externalId && link.externalId === reminder.externalId)),
  );
  if (!pairing) throw new Error("The reminder is not paired with a task in this workspace.");
  if (request.type === "section-delete") {
    const [taskId, link] = pairing;
    if (!engine.taskDeletionIntents?.includes(taskId))
      throw new Error("A missing file is not permission to delete its Apple reminder.");
    const section = parseSectionCalendarId(link.base.calendarId);
    const fields = link.base;
    if (
      !link.revision ||
      request.expected.revision !== link.revision ||
      section?.calendarId !== connection.calendarId ||
      section.sectionId !== request.expected.sectionId ||
      fields.title !== request.expected.title ||
      fields.completed !== request.expected.completed ||
      fields.dueDate !== request.expected.dueDate ||
      fields.priority !== request.expected.priority ||
      (fields.notes !== undefined && fields.notes !== request.expected.notes) ||
      !Array.isArray(fields.tags) ||
      JSON.stringify([...fields.tags].sort()) !== JSON.stringify([...request.expected.tags].sort())
    )
      throw new Error("The Apple reminder changed after the last safe sync. Its information was preserved.");
    try {
      lstatSync(resolveWorkspacePath(root, link.path));
      throw new Error("The task note is still present. Its Apple reminder was preserved.");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    }
  }
};

const ownedState = (workspacePath: unknown) => {
  const root = requireRemindersWorkspace(workspacePath);
  const state = readRawRemindersSyncState(root);
  if (!state.enabled || !state.sourceId) throw new Error("Reminders sync is paused for this workspace.");
  assertRemindersAccountOwner(root, state.sourceId);
  return state;
};

export const assertRemindersWatchScope = (workspacePath: unknown): string => {
  const root = requireRemindersWorkspace(workspacePath);
  const { connection, engine } = readRawRemindersSectionSyncState(root);
  if (connection) {
    if (!engine.enabled) throw new Error("Reminders sync is paused for this workspace.");
    assertRemindersListOwner(root, connection.sourceId, connection.calendarId);
  } else {
    if (!app.isPackaged)
      throw new Error("Development builds use a separate Reminders list. Legacy account sync is paused here.");
    ownedState(root);
  }
  return root;
};

export const assertRemindersRequestScope = (workspacePath: unknown, request: unknown) => {
  requireRemindersWorkspace(workspacePath);
  if (!isAppleRemindersRequest(request)) throw new Error("Invalid Reminders request.");
  switch (request.type) {
    case "create-section-list":
    case "section-snapshot":
    case "create-section":
    case "rename-section":
    case "delete-section":
    case "section-upsert":
    case "section-delete":
      return assertSectionRequestScope(workspacePath, request);
  }
  const sections = readRawRemindersSectionSyncState(workspacePath);
  if (request.type === "snapshot") {
    if (sections.connection && request.calendarIds.some((id) => id !== sections.connection?.calendarId))
      throw new Error("The Reminders snapshot is outside this workspace's selected list.");
    return;
  }
  if (!app.isPackaged)
    throw new Error("Development builds use a separate Reminders list. Legacy account writes are disabled here.");
  if (sections.connection) throw new Error("This workspace uses project sections. Its legacy list writes are paused.");
  const state = ownedState(workspacePath);
  if (request.type === "remove-legacy-marker" || (request.type === "upsert" && request.reminder.notes !== undefined)) {
    if (state.syncNotes === false) throw new Error("Note syncing is off. Apple Reminders notes were preserved.");
    if ((request.notesSyncRevision ?? 0) !== (state.notesSyncRevision ?? 0))
      throw new Error("Notes synchronization settings changed. Refresh before continuing.");
  }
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
    const recordedNotes = new Set(
      intent.expectedReminders.filter((item) => item.notes !== undefined).map((item) => item.id),
    );
    const revisions = (items: typeof request.expectedReminders) =>
      JSON.stringify(
        items
          .map((item) => ({
            id: item.id,
            revision: item.revision ?? null,
            ...(recordedNotes.has(item.id) ? { notes: item.notes } : {}),
          }))
          .sort((left, right) => left.id.localeCompare(right.id)),
      );
    if (revisions(request.expectedReminders) !== revisions(intent.expectedReminders))
      throw new Error("The deletion request changed after confirmation. Newer reminders were preserved.");
    return;
  }
  if (request.type === "rename-list") return;
  if (request.type === "upsert" && !request.reminder.id && !request.reminder.externalId) {
    const intent = state.pendingCreate;
    if (
      (request.reminder.notes !== undefined || intent?.fields.notes !== undefined) &&
      (!intent ||
        intent.direction !== "to-apple" ||
        intent.reminderId ||
        intent.externalId ||
        intent.fields.calendarId !== request.reminder.calendarId ||
        intent.fields.title !== request.reminder.title ||
        intent.fields.completed !== request.reminder.completed ||
        intent.fields.dueDate !== request.reminder.dueDate ||
        intent.fields.priority !== request.reminder.priority ||
        intent.fields.notes !== request.reminder.notes)
    )
      throw new Error("Save the reminder creation journal before creating its Apple reminder.");
    return;
  }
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
    if (
      !link.revision ||
      request.expected.revision !== link.revision ||
      (link.base.notes !== undefined && link.base.notes !== request.expected.notes)
    )
      throw new Error("The Apple reminder changed after the last safe sync. Its information was preserved.");
    try {
      lstatSync(resolveWorkspacePath(requireRemindersWorkspace(workspacePath), link.path));
      throw new Error("The task note is still present. Its Apple reminder was preserved.");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    }
  }
};
