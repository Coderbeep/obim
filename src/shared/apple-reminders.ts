export type AppleReminderPriority = "high" | "medium" | "low";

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
  dueDate?: string;
  priority?: AppleReminderPriority;
  completed: boolean;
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

export type AppleRemindersRequest =
  | { type: "snapshot"; calendarIds: string[]; requestAccess?: boolean; includeReadOnlyLists?: boolean }
  | { type: "create-list"; title: string; sourceId?: string }
  | { type: "rename-list"; id: string; title: string; expectedTitle: string }
  | { type: "delete-list"; id: string; sourceId: string; expectedTitle: string; expectedReminders: AppleReminder[] }
  | { type: "upsert"; reminder: AppleReminderWrite; expected?: AppleReminder }
  | { type: "delete"; id: string; externalId?: string; expected: AppleReminder }
  | { type: "remove-legacy-marker"; id: string; expected: AppleReminder };

export type AppleRemindersResponse =
  | {
      success: true;
      snapshot?: AppleRemindersSnapshot;
      list?: AppleReminderList;
      reminder?: AppleReminder;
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
const isReminderCore = (value: Record<string, unknown>) =>
  identifier(value.calendarId) &&
  title(value.title) &&
  (value.dueDate === undefined || dueDate(value.dueDate)) &&
  (value.priority === undefined ||
    (typeof value.priority === "string" && ["high", "medium", "low"].includes(value.priority))) &&
  typeof value.completed === "boolean";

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

/** Validate renderer and helper boundaries before exposing the native reminder store. */
export const isAppleRemindersRequest = (value: unknown): value is AppleRemindersRequest => {
  if (!record(value)) return false;
  switch (value.type) {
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
