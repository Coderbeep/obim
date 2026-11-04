export type AppleReminderPriority = "high" | "medium" | "low";

export type AppleRemindersChangeEvent =
  { workspacePath: string; type: "ready" | "changed" } | { workspacePath: string; type: "error"; error: string };

export interface AppleReminderList {
  id: string;
  title: string;
  sourceId: string;
  sourceTitle: string;
  writable?: boolean;
}

export interface AppleReminder {
  id: string;
  externalId?: string;
  legacySyncId?: string;
  createdAt?: string;
  updatedAt?: string;
  /** Exact Apple modification instant, kept locally for stale-write detection. */
  revision?: string;
  calendarId: string;
  title: string;
  /** Missing is unshared/unknown; an empty string deliberately clears the note. */
  notes?: string;
  dueDate?: string;
  priority?: AppleReminderPriority;
  completed: boolean;
  /** Available only in the explicitly scoped sections integration. */
  tags?: string[];
}

export interface AppleReminderWrite extends Omit<
  AppleReminder,
  "id" | "legacySyncId" | "createdAt" | "updatedAt" | "revision"
> {
  id?: string;
}

export interface AppleRemindersSnapshot {
  lists: AppleReminderList[];
  reminders: AppleReminder[];
  defaultSourceId?: string;
  sources?: Array<{ id: string; title: string }>;
}

export interface AppleReminderSection {
  id: string;
  title: string;
}

export interface AppleSectionReminder extends AppleReminder {
  sectionId: string | null;
  tags: string[];
}

export interface AppleRemindersSectionSnapshot {
  list: AppleReminderList;
  sections: AppleReminderSection[];
  reminders: AppleSectionReminder[];
  metadataRevision: string;
}

interface AppleRemindersSectionScope {
  sourceId: string;
  calendarId: string;
}

interface AppleRemindersSectionExpectation extends AppleRemindersSectionScope {
  expectedMetadataRevision: string;
  expectedSections: AppleReminderSection[];
}

interface AppleRemindersNotesSyncScope {
  /** Local preference epoch; prevents a queued notes write from crossing an off/on change. */
  notesSyncRevision?: number;
}

export type AppleRemindersSectionRequest = AppleRemindersNotesSyncScope &
  (
    | { type: "create-section-list"; sourceId: string; title: string }
    | (AppleRemindersSectionScope & { type: "section-snapshot"; requestAccess?: boolean })
    | (AppleRemindersSectionExpectation & { type: "create-section"; title: string })
    | (AppleRemindersSectionExpectation & { type: "rename-section"; id: string; title: string; expectedTitle: string })
    | (AppleRemindersSectionExpectation & {
        type: "delete-section";
        id: string | null;
        expectedTitle: string;
        expectedReminders: AppleSectionReminder[];
      })
    | (AppleRemindersSectionExpectation & {
        type: "section-upsert";
        reminder: AppleReminderWrite & { sectionId: string | null; tags: string[] };
        expected?: AppleSectionReminder;
      })
    | (AppleRemindersSectionExpectation & {
        type: "section-delete";
        id: string;
        externalId?: string;
        expected: AppleSectionReminder;
      })
  );

export type AppleRemindersRequest = AppleRemindersNotesSyncScope &
  (
    | AppleRemindersSectionRequest
    | { type: "snapshot"; calendarIds: string[]; requestAccess?: boolean; includeReadOnlyLists?: boolean }
    | { type: "create-list"; title: string; sourceId?: string }
    | { type: "rename-list"; id: string; title: string; expectedTitle: string }
    | { type: "delete-list"; id: string; sourceId: string; expectedTitle: string; expectedReminders: AppleReminder[] }
    | { type: "upsert"; reminder: AppleReminderWrite; expected?: AppleReminder }
    | { type: "delete"; id: string; externalId?: string; expected: AppleReminder }
    | { type: "remove-legacy-marker"; id: string; expected: AppleReminder }
  );

export type AppleRemindersResponse =
  | {
      success: true;
      snapshot?: AppleRemindersSnapshot;
      list?: AppleReminderList;
      reminder?: AppleReminder;
      section?: AppleReminderSection;
      sectionSnapshot?: AppleRemindersSectionSnapshot;
    }
  | { success: false; error: string };

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 1024 && !/\p{Cc}/u.test(value);
const title = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= 4096 && !value.includes("\0");
const syncId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value);
const dueDate = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith("0000-")) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const createdAt = (value: unknown) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,9}Z$/u.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19);
};
const revision = (value: unknown): value is string =>
  typeof value === "string" && /^(?:0|[1-9]\d{0,19})$/u.test(value) && BigInt(value) <= 18_446_744_073_709_551_615n;
export const isAppleRemindersNotes = (value: unknown): value is string =>
  typeof value === "string" && !value.includes("\0");
const isReminderCore = (value: Record<string, unknown>) =>
  identifier(value.calendarId) &&
  title(value.title) &&
  (value.notes === undefined || isAppleRemindersNotes(value.notes)) &&
  (value.dueDate === undefined || dueDate(value.dueDate)) &&
  (value.priority === undefined ||
    (typeof value.priority === "string" && ["high", "medium", "low"].includes(value.priority))) &&
  typeof value.completed === "boolean" &&
  (value.tags === undefined || isAppleRemindersTags(value.tags));

const isReminder = (value: unknown): value is AppleReminder =>
  record(value) &&
  identifier(value.id) &&
  (value.externalId === undefined || identifier(value.externalId)) &&
  (value.legacySyncId === undefined || syncId(value.legacySyncId)) &&
  (value.createdAt === undefined || createdAt(value.createdAt)) &&
  (value.updatedAt === undefined || createdAt(value.updatedAt)) &&
  (value.revision === undefined || revision(value.revision)) &&
  value.syncId === undefined &&
  isReminderCore(value);

export const isAppleRemindersTags = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= 128 &&
  value.every((tag) => typeof tag === "string" && tag.length > 0 && tag.length <= 500 && !/[\s#\p{Cc}]/u.test(tag)) &&
  new Set(value.map((tag) => (tag as string).toLocaleLowerCase())).size === value.length;

const section = (value: unknown): value is AppleReminderSection =>
  record(value) && identifier(value.id) && title(value.title);
const sections = (value: unknown): value is AppleReminderSection[] =>
  Array.isArray(value) &&
  value.length <= 1000 &&
  value.every(section) &&
  new Set(value.map((item) => item.id)).size === value.length;
const metadataRevision = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const sectionId = (value: unknown): value is string | null => value === null || identifier(value);
const sectionReminder = (value: unknown): value is AppleSectionReminder =>
  isReminder(value) && record(value) && sectionId(value.sectionId) && isAppleRemindersTags(value.tags);

/** Validate renderer and helper boundaries before exposing the native reminder store. */
export const isAppleRemindersRequest = (value: unknown): value is AppleRemindersRequest => {
  if (!record(value)) return false;
  if (
    value.notesSyncRevision !== undefined &&
    (!Number.isSafeInteger(value.notesSyncRevision) || (value.notesSyncRevision as number) < 0)
  )
    return false;
  switch (value.type) {
    case "create-section-list":
      return identifier(value.sourceId) && title(value.title);
    case "section-snapshot":
      return (
        identifier(value.sourceId) &&
        identifier(value.calendarId) &&
        (value.requestAccess === undefined || typeof value.requestAccess === "boolean")
      );
    case "create-section":
    case "rename-section":
    case "delete-section":
    case "section-upsert":
    case "section-delete": {
      if (
        !identifier(value.sourceId) ||
        !identifier(value.calendarId) ||
        !metadataRevision(value.expectedMetadataRevision) ||
        !sections(value.expectedSections)
      )
        return false;
      if (value.type === "create-section") return title(value.title);
      if (value.type === "rename-section")
        return identifier(value.id) && title(value.title) && title(value.expectedTitle);
      if (value.type === "delete-section")
        return (
          sectionId(value.id) &&
          title(value.expectedTitle) &&
          Array.isArray(value.expectedReminders) &&
          value.expectedReminders.length <= 100_000 &&
          value.expectedReminders.every(
            (item) =>
              sectionReminder(item) &&
              revision(item.revision) &&
              item.calendarId === value.calendarId &&
              item.sectionId === value.id,
          ) &&
          new Set(value.expectedReminders.map((item) => item.id)).size === value.expectedReminders.length
        );
      if (value.type === "section-delete")
        return (
          identifier(value.id) &&
          (value.externalId === undefined || identifier(value.externalId)) &&
          sectionReminder(value.expected) &&
          revision(value.expected.revision) &&
          value.expected.calendarId === value.calendarId &&
          value.expected.id === value.id
        );
      const reminder = value.reminder;
      return (
        record(reminder) &&
        isReminderCore(reminder) &&
        reminder.calendarId === value.calendarId &&
        sectionId(reminder.sectionId) &&
        isAppleRemindersTags(reminder.tags) &&
        (reminder.id === undefined || identifier(reminder.id)) &&
        (reminder.externalId === undefined || identifier(reminder.externalId)) &&
        reminder.syncId === undefined &&
        reminder.legacySyncId === undefined &&
        reminder.createdAt === undefined &&
        reminder.updatedAt === undefined &&
        reminder.revision === undefined &&
        (reminder.id !== undefined || reminder.externalId !== undefined
          ? sectionReminder(value.expected) &&
            value.expected.calendarId === value.calendarId &&
            revision(value.expected.revision)
          : value.expected === undefined)
      );
    }
    case "snapshot":
      return (
        Array.isArray(value.calendarIds) &&
        value.calendarIds.length <= 500 &&
        value.calendarIds.every(identifier) &&
        (value.requestAccess === undefined || typeof value.requestAccess === "boolean") &&
        (value.includeReadOnlyLists === undefined || typeof value.includeReadOnlyLists === "boolean")
      );
    case "create-list":
      return title(value.title) && (value.sourceId === undefined || identifier(value.sourceId));
    case "rename-list":
      return identifier(value.id) && title(value.title) && title(value.expectedTitle);
    case "delete-list":
      return (
        identifier(value.id) &&
        identifier(value.sourceId) &&
        title(value.expectedTitle) &&
        Array.isArray(value.expectedReminders) &&
        value.expectedReminders.length <= 100_000 &&
        value.expectedReminders.every(
          (item) => isReminder(item) && revision(item.revision) && item.calendarId === value.id,
        ) &&
        new Set(value.expectedReminders.map((item) => item.id)).size === value.expectedReminders.length
      );
    case "delete":
      return (
        identifier(value.id) &&
        (value.externalId === undefined || identifier(value.externalId)) &&
        value.syncId === undefined &&
        isReminder(value.expected) &&
        revision(value.expected.revision)
      );
    case "remove-legacy-marker":
      return identifier(value.id) && isReminder(value.expected);
    case "upsert": {
      const reminder = value.reminder;
      return (
        record(reminder) &&
        (reminder.id === undefined || identifier(reminder.id)) &&
        (reminder.externalId === undefined || identifier(reminder.externalId)) &&
        reminder.tags === undefined &&
        reminder.sectionId === undefined &&
        reminder.syncId === undefined &&
        reminder.legacySyncId === undefined &&
        reminder.createdAt === undefined &&
        reminder.updatedAt === undefined &&
        reminder.revision === undefined &&
        isReminderCore(reminder) &&
        (reminder.id !== undefined || reminder.externalId !== undefined
          ? isReminder(value.expected)
          : value.expected === undefined)
      );
    }
    default:
      return false;
  }
};

const isList = (value: unknown): value is AppleReminderList =>
  record(value) &&
  identifier(value.id) &&
  title(value.title) &&
  identifier(value.sourceId) &&
  title(value.sourceTitle) &&
  (value.writable === undefined || typeof value.writable === "boolean");

export const isAppleRemindersResponse = (value: unknown): value is AppleRemindersResponse => {
  if (!record(value)) return false;
  if (value.success === false) return typeof value.error === "string" && value.error.length <= 8192;
  if (value.success !== true) return false;
  return (
    (value.list === undefined || isList(value.list)) &&
    (value.reminder === undefined || isReminder(value.reminder)) &&
    (value.section === undefined || section(value.section)) &&
    (value.sectionSnapshot === undefined || isAppleRemindersSectionSnapshot(value.sectionSnapshot)) &&
    (value.snapshot === undefined ||
      (record(value.snapshot) &&
        (value.snapshot.defaultSourceId === undefined || identifier(value.snapshot.defaultSourceId)) &&
        (value.snapshot.sources === undefined ||
          (Array.isArray(value.snapshot.sources) &&
            value.snapshot.sources.every(
              (source) => record(source) && identifier(source.id) && title(source.title),
            ))) &&
        Array.isArray(value.snapshot.lists) &&
        value.snapshot.lists.every(isList) &&
        Array.isArray(value.snapshot.reminders) &&
        value.snapshot.reminders.every(isReminder)))
  );
};

export const isAppleRemindersSectionSnapshot = (value: unknown): value is AppleRemindersSectionSnapshot => {
  if (
    !record(value) ||
    !isList(value.list) ||
    value.list.writable === false ||
    !sections(value.sections) ||
    !metadataRevision(value.metadataRevision) ||
    !Array.isArray(value.reminders) ||
    value.reminders.length > 100_000
  )
    return false;
  const list = value.list;
  const catalog = value.sections;
  return (
    value.reminders.every(
      (item) =>
        sectionReminder(item) &&
        item.calendarId === list.id &&
        (item.sectionId === null || catalog.some((entry) => entry.id === item.sectionId)),
    ) && new Set(value.reminders.map((item) => item.id)).size === value.reminders.length
  );
};
