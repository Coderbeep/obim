export interface RemindersSyncFields {
  calendarId: string;
  title: string;
  /** Missing is an older/unshared baseline, not an empty note. */
  notes?: string;
  dueDate?: string;
  priority?: "high" | "medium" | "low";
  completed: boolean;
  /** Present only for the separately persisted sections integration. */
  tags?: string[];
}

export interface RemindersSyncMapping {
  project: string;
  calendarId: string;
  baseProject?: string;
  baseTitle?: string;
  detached?: boolean;
  deleted?: boolean;
}

export interface RemindersSyncLink {
  path: string;
  reminderId: string;
  externalId?: string;
  revision?: string;
  sourceHash?: string;
  base: RemindersSyncFields;
  /** A deletion or move out of linked lists must not resurrect either copy. */
  detached?: boolean;
}

export interface RemindersSyncState {
  version: 2;
  enabled: boolean;
  /** Older connections retain their existing two-way notes behavior. */
  syncNotes?: boolean;
  /** Reject checkpoints written before a notes preference change. */
  notesSyncRevision?: number;
  sourceId?: string;
  mappings: RemindersSyncMapping[];
  links: Record<string, RemindersSyncLink>;
  pendingCreate?: {
    direction: "to-apple" | "to-obim";
    taskId: string;
    path: string;
    fields: RemindersSyncFields;
    reminderId?: string;
    externalId?: string;
  };
  legacyCleanup?: true;
  taskDeletionIntents?: string[];
  pendingContainerDeletion?: {
    project: string;
    calendarId: string;
    sourceId: string;
    expectedTitle: string;
    direction: "to-apple" | "to-obim";
    confirmed: boolean;
    tasks: Array<{ path: string; contentHash: string; taskId?: string }>;
    expectedReminders: AppleReminder[];
    trashedPaths: string[];
    appleDeleted?: boolean;
  };
}

export const emptyRemindersSyncState = (): RemindersSyncState => ({
  version: 2,
  enabled: false,
  mappings: [],
  links: {},
});

export const prepareRemindersNotesSyncState = (
  current: RemindersSyncState,
  next: RemindersSyncState,
): RemindersSyncState => {
  const revision = current.notesSyncRevision ?? 0;
  if ((next.notesSyncRevision ?? 0) !== revision)
    throw new Error("Notes synchronization settings changed. Refresh before continuing.");
  // Older checkpoints may omit preferences only before the first preference change.
  const incoming = { ...next };
  if (revision === 0) {
    if (incoming.syncNotes === undefined && current.syncNotes !== undefined) incoming.syncNotes = current.syncNotes;
    if (incoming.notesSyncRevision === undefined && current.notesSyncRevision !== undefined)
      incoming.notesSyncRevision = current.notesSyncRevision;
  }
  if ((current.syncNotes !== false) === (incoming.syncNotes !== false)) return incoming;
  if (
    [current, incoming].some(
      (state) => state.pendingCreate || state.pendingContainerDeletion || state.taskDeletionIntents?.length,
    )
  )
    throw new Error("Finish the pending Reminders operation before changing note syncing.");
  if (revision === Number.MAX_SAFE_INTEGER) throw new Error("The notes synchronization revision is exhausted.");
  return {
    ...incoming,
    syncNotes: incoming.syncNotes !== false,
    notesSyncRevision: revision + 1,
    links: Object.fromEntries(
      Object.entries(incoming.links).map(([id, link]) => {
        const base = { ...link.base };
        delete base.notes;
        return [id, { ...link, base }];
      }),
    ),
  };
};

export const isRemindersSyncId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(value);

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 4096): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= max &&
  Array.from(value).every((character) => character.charCodeAt(0) >= 32);
const validDate = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
};
const relativePath = (value: unknown): value is string =>
  text(value) &&
  !value.includes("\\") &&
  !value.startsWith("/") &&
  !/^[a-z]:/iu.test(value) &&
  value.split("/").every((part) => part && part !== "." && part !== "..");
const hash = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

export const remindersContentHash = async (source: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

export const validateRemindersSyncFields = (value: unknown): value is RemindersSyncFields =>
  record(value) &&
  text(value.calendarId) &&
  text(value.title) &&
  Boolean(value.title.trim()) &&
  typeof value.completed === "boolean" &&
  (value.notes === undefined || isAppleRemindersNotes(value.notes)) &&
  (value.tags === undefined || isAppleRemindersTags(value.tags)) &&
  (value.dueDate === undefined || validDate(value.dueDate)) &&
  (value.priority === undefined || ["high", "medium", "low"].includes(value.priority as string));

export const validateRemindersSyncState = (value: unknown): value is RemindersSyncState => {
  if (
    !record(value) ||
    value.version !== 2 ||
    typeof value.enabled !== "boolean" ||
    !Array.isArray(value.mappings) ||
    value.mappings.length > 1000 ||
    !record(value.links) ||
    Object.keys(value.links).length > 100_000
  )
    return false;
  if (value.sourceId !== undefined && !text(value.sourceId)) return false;
  if (value.syncNotes !== undefined && typeof value.syncNotes !== "boolean") return false;
  if (
    value.notesSyncRevision !== undefined &&
    (!Number.isSafeInteger(value.notesSyncRevision) || (value.notesSyncRevision as number) < 0)
  )
    return false;
  if (value.legacyCleanup !== undefined && value.legacyCleanup !== true) return false;
  if (
    value.taskDeletionIntents !== undefined &&
    (!Array.isArray(value.taskDeletionIntents) ||
      value.taskDeletionIntents.length > 100_000 ||
      !value.taskDeletionIntents.every(isRemindersSyncId) ||
      new Set(value.taskDeletionIntents).size !== value.taskDeletionIntents.length)
  )
    return false;
  const projects = new Set<string>();
  const calendars = new Set<string>();
  for (const mapping of value.mappings) {
    if (!record(mapping) || !text(mapping.project, 500) || !text(mapping.calendarId)) return false;
    if (
      (mapping.baseProject !== undefined && !text(mapping.baseProject, 500)) ||
      (mapping.baseTitle !== undefined && !text(mapping.baseTitle, 500)) ||
      (mapping.detached !== undefined && typeof mapping.detached !== "boolean") ||
      (mapping.deleted !== undefined && typeof mapping.deleted !== "boolean") ||
      (mapping.deleted === true && mapping.detached !== true)
    )
      return false;
    const project = mapping.project.trim().replace(/\s+/gu, " ").toLocaleLowerCase();
    if (!project || projects.has(project) || calendars.has(mapping.calendarId)) return false;
    projects.add(project);
    calendars.add(mapping.calendarId);
  }
  if (value.pendingContainerDeletion !== undefined) {
    const pending = value.pendingContainerDeletion;
    const tasks = record(pending) && Array.isArray(pending.tasks) ? pending.tasks : [];
    if (
      !record(pending) ||
      !text(pending.project, 500) ||
      !text(pending.calendarId) ||
      !text(pending.sourceId) ||
      !text(pending.expectedTitle, 500) ||
      !["to-apple", "to-obim"].includes(pending.direction as string) ||
      typeof pending.confirmed !== "boolean" ||
      !Array.isArray(pending.tasks) ||
      pending.tasks.length > 100_000 ||
      !pending.tasks.every(
        (task) =>
          record(task) &&
          relativePath(task.path) &&
          hash(task.contentHash) &&
          (task.taskId === undefined || isRemindersSyncId(task.taskId)),
      ) ||
      new Set(pending.tasks.map((task) => task.path)).size !== pending.tasks.length ||
      !Array.isArray(pending.expectedReminders) ||
      pending.expectedReminders.length > 100_000 ||
      !isAppleRemindersResponse({ success: true, snapshot: { lists: [], reminders: pending.expectedReminders } }) ||
      new Set(pending.expectedReminders.map((item) => item.id)).size !== pending.expectedReminders.length ||
      !pending.expectedReminders.every((item) => item.calendarId === pending.calendarId) ||
      !Array.isArray(pending.trashedPaths) ||
      !pending.trashedPaths.every((path) => relativePath(path) && tasks.some((task) => task.path === path)) ||
      (pending.appleDeleted !== undefined && typeof pending.appleDeleted !== "boolean")
    )
      return false;
  }
  if (value.pendingCreate !== undefined) {
    const pending = value.pendingCreate;
    if (
      !record(pending) ||
      !["to-apple", "to-obim"].includes(pending.direction as string) ||
      !isRemindersSyncId(pending.taskId) ||
      !relativePath(pending.path) ||
      !validateRemindersSyncFields(pending.fields) ||
      (pending.reminderId !== undefined && !text(pending.reminderId)) ||
      (pending.externalId !== undefined && !text(pending.externalId)) ||
      (pending.direction === "to-obim" && !text(pending.reminderId))
    )
      return false;
  }
  const reminderIds = new Set<string>();
  const externalIds = new Set<string>();
  return Object.entries(value.links).every(([id, link]) => {
    if (
      !isRemindersSyncId(id) ||
      !record(link) ||
      !relativePath(link.path) ||
      !text(link.reminderId) ||
      (link.externalId !== undefined && !text(link.externalId)) ||
      (link.revision !== undefined && (typeof link.revision !== "string" || !/^\d{1,20}$/u.test(link.revision))) ||
      (link.sourceHash !== undefined && !hash(link.sourceHash)) ||
      !validateRemindersSyncFields(link.base) ||
      (link.detached !== undefined && typeof link.detached !== "boolean")
    )
      return false;
    if (link.detached) return true;
    if (reminderIds.has(link.reminderId) || (typeof link.externalId === "string" && externalIds.has(link.externalId)))
      return false;
    reminderIds.add(link.reminderId);
    if (typeof link.externalId === "string") externalIds.add(link.externalId);
    return true;
  });
};

/** Existing task UUIDs remain local; old remote markers are removed after native IDs are recovered. */
export const migrateRemindersSyncState = (value: unknown, preserveTags = false): RemindersSyncState => {
  // Legacy tags were unused metadata and had no native tag-name restrictions.
  // Remove them before applying the stricter section-mode schema.
  const candidate: unknown = structuredClone(value);
  if (!preserveTags && record(candidate)) {
    if (record(candidate.links))
      for (const link of Object.values(candidate.links)) if (record(link) && record(link.base)) delete link.base.tags;
    if (record(candidate.pendingCreate) && record(candidate.pendingCreate.fields))
      delete candidate.pendingCreate.fields.tags;
    if (
      record(candidate.pendingContainerDeletion) &&
      Array.isArray(candidate.pendingContainerDeletion.expectedReminders)
    )
      for (const reminder of candidate.pendingContainerDeletion.expectedReminders)
        if (record(reminder)) delete reminder.tags;
  }
  if (validateRemindersSyncState(candidate)) return candidate;
  if (record(candidate) && candidate.version === 1) {
    const migrated = { ...candidate, version: 2, legacyCleanup: true };
    if (validateRemindersSyncState(migrated)) return migrated;
  }
  throw new Error("Saved Reminders sync settings are invalid and have been preserved for recovery.");
};
import {
  isAppleRemindersResponse,
  isAppleRemindersNotes,
  isAppleRemindersTags,
  type AppleReminder,
} from "./apple-reminders";
