export type AppleCalendarPermission =
  "unsupported" | "notDetermined" | "authorized" | "denied" | "restricted" | "writeOnly";

export interface AppleCalendarEvent {
  /** Native occurrence identity, including its original occurrence date. */
  id: string;
  title: string;
  calendarId: string;
  calendarName: string;
  color: string;
  start: string;
  end: string;
  allDay: boolean;
  readOnly: boolean;
  location: string;
  startDay?: string;
  endDayExclusive?: string;
}

export type AppleCalendarInterval =
  | { allDay: false; start: string; end: string; timeZone: string }
  | { allDay: true; startDay: string; endDayExclusive: string };

export interface AppleCalendarCreateInput {
  calendarId: string;
  title: string;
  interval: AppleCalendarInterval;
}

export interface AppleCalendarCalendar {
  id: string;
  title: string;
  sourceId: string;
  sourceTitle: string;
  color: string;
  readOnly: boolean;
}

/** Fresh native lookup hints, never a permission grant or a permanent global identifier. */
export interface AppleCalendarReference {
  id: string;
  calendarId: string;
  sourceId: string;
  eventIdentifier: string;
  itemIdentifier: string;
  original: string;
  lookupStart: string;
  displayTimeZone: string;
}

export interface AppleCalendarDetail {
  event: AppleCalendarEvent;
  reference: AppleCalendarReference;
  revision: string | null;
  interval: AppleCalendarInterval | null;
  canEdit: boolean;
  readOnlyReason: string | null;
}

export interface AppleCalendarCreateAttempt {
  attemptId: string;
  input: AppleCalendarCreateInput;
  state: "prepared" | "succeeded" | "unknown";
  createdAt: string;
  expiresAt: string;
  event?: AppleCalendarEvent;
}

export type AppleCalendarReadRequest =
  | { type: "status" | "connect" | "open-settings" | "calendars" }
  | { type: "create-attempts" }
  | { type: "events"; start: string; end: string; calendarIds?: string[] }
  | { type: "detail"; id: string; start: string }
  | { type: "resolve-wall-time"; day: string; time: string; timeZone: string };

export type AppleCalendarTargetRequest =
  | {
      type: "update";
      reference: AppleCalendarReference;
      expectedRevision: string;
      patch: { title?: string; interval?: AppleCalendarInterval; calendarId?: string };
    }
  | { type: "delete"; reference: AppleCalendarReference; expectedRevision: string };

export type AppleCalendarRequest =
  | AppleCalendarReadRequest
  | { type: "open-calendar" }
  | AppleCalendarTargetRequest
  | { type: "prepare-create"; input: AppleCalendarCreateInput }
  | { type: "create" | "resolve-create"; attemptId: string };

export type AppleCalendarHelperRequest =
  | Exclude<AppleCalendarReadRequest, { type: "create-attempts" }>
  | AppleCalendarTargetRequest
  | { type: "create"; input: AppleCalendarCreateInput };

export type AppleCalendarResponse =
  | {
      success: true;
      status: AppleCalendarPermission;
      events?: AppleCalendarEvent[];
      calendars?: AppleCalendarCalendar[];
      defaultCalendarId?: string;
      detail?: AppleCalendarDetail;
      times?: string[];
      event?: AppleCalendarEvent;
      deleted?: boolean;
      attemptId?: string;
      attemptState?: AppleCalendarCreateAttempt["state"];
      attempts?: AppleCalendarCreateAttempt[];
    }
  | { success: false; error: string; outcome?: "not-written" | "unknown"; attemptId?: string };

export type AppleCalendarChangeEvent = { type: "ready" | "changed" } | { type: "error"; error: string };

export const MAX_CALENDAR_RANGE_MS = 62 * 24 * 60 * 60 * 1000;
export const MAX_CALENDAR_EVENTS = 10_000;
export const MAX_CALENDAR_EVENT_MS = 366 * 24 * 60 * 60 * 1000;

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const string = (value: unknown, max: number, empty = false): value is string =>
  typeof value === "string" && (empty || value.length > 0) && value.length <= max;
export const isCalendarIdList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 500 && v.every((id) => string(id, 4096)) && new Set(v).size === v.length;
const instant = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const day = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/u.test(value) && instant(`${value}T00:00:00.000Z`);

const keys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key));
const zone = (value: unknown): value is string => {
  if (!string(value, 256)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return !/^[+-]|^GMT[+-]/iu.test(value);
  } catch {
    return false;
  }
};
const title = (value: unknown): value is string => string(value, 16_384) && value.trim().length > 0;
export const isAppleCalendarInterval = (value: unknown): value is AppleCalendarInterval => {
  if (!record(value)) return false;
  if (value.allDay === true)
    return (
      keys(value, ["allDay", "startDay", "endDayExclusive"]) &&
      day(value.startDay) &&
      day(value.endDayExclusive) &&
      value.endDayExclusive > value.startDay &&
      Date.parse(value.endDayExclusive) - Date.parse(value.startDay) <= MAX_CALENDAR_EVENT_MS
    );
  return (
    value.allDay === false &&
    keys(value, ["allDay", "start", "end", "timeZone"]) &&
    instant(value.start) &&
    instant(value.end) &&
    Date.parse(value.end) > Date.parse(value.start) &&
    Date.parse(value.end) - Date.parse(value.start) <= MAX_CALENDAR_EVENT_MS &&
    zone(value.timeZone)
  );
};

export const isAppleCalendarCreateInput = (value: unknown): value is AppleCalendarCreateInput =>
  record(value) &&
  keys(value, ["calendarId", "title", "interval"]) &&
  string(value.calendarId, 4096) &&
  title(value.title) &&
  isAppleCalendarInterval(value.interval);

const reference = (value: unknown): value is AppleCalendarReference =>
  record(value) &&
  keys(value, [
    "id",
    "calendarId",
    "sourceId",
    "eventIdentifier",
    "itemIdentifier",
    "original",
    "lookupStart",
    "displayTimeZone",
  ]) &&
  ["id", "calendarId", "sourceId", "eventIdentifier", "itemIdentifier"].every((key) => string(value[key], 4096)) &&
  string(value.original, 128) &&
  instant(value.lookupStart) &&
  string(value.displayTimeZone, 256);
const revision = (value: unknown): value is string => typeof value === "string" && /^[\da-f]{64}$/u.test(value);

export const isAppleCalendarRequest = (value: unknown): value is AppleCalendarRequest => {
  if (!record(value)) return false;
  if (
    typeof value.type === "string" &&
    ["status", "connect", "open-settings", "open-calendar", "calendars", "create-attempts"].includes(value.type)
  )
    return Object.keys(value).length === 1;
  if (value.type === "detail")
    return keys(value, ["type", "id", "start"]) && string(value.id, 4096) && instant(value.start);
  if (value.type === "resolve-wall-time")
    return (
      keys(value, ["type", "day", "time", "timeZone"]) &&
      day(value.day) &&
      typeof value.time === "string" &&
      /^([01]\d|2[0-3]):[0-5]\d$/u.test(value.time) &&
      zone(value.timeZone)
    );
  if (value.type === "prepare-create") return keys(value, ["type", "input"]) && isAppleCalendarCreateInput(value.input);
  if (value.type === "create" || value.type === "resolve-create")
    return keys(value, ["type", "attemptId"]) && string(value.attemptId, 128);
  if (value.type === "update" || value.type === "delete") {
    if (!reference(value.reference) || !revision(value.expectedRevision)) return false;
    if (value.type === "delete") return keys(value, ["type", "reference", "expectedRevision"]);
    return (
      keys(value, ["type", "reference", "expectedRevision", "patch"]) &&
      record(value.patch) &&
      keys(value.patch, ["title", "interval", "calendarId"]) &&
      Object.values(value.patch).some((field) => field !== undefined) &&
      (value.patch.title === undefined || title(value.patch.title)) &&
      (value.patch.interval === undefined || isAppleCalendarInterval(value.patch.interval)) &&
      (value.patch.calendarId === undefined || string(value.patch.calendarId, 4096))
    );
  }
  return (
    value.type === "events" &&
    keys(value, ["type", "start", "end", "calendarIds"]) &&
    (value.calendarIds === undefined || isCalendarIdList(value.calendarIds)) &&
    instant(value.start) &&
    instant(value.end) &&
    Date.parse(value.end) > Date.parse(value.start) &&
    Date.parse(value.end) - Date.parse(value.start) <= MAX_CALENDAR_RANGE_MS
  );
};

export const isAppleCalendarHelperRequest = (value: unknown): value is AppleCalendarHelperRequest =>
  record(value) && value.type === "create"
    ? keys(value, ["type", "input"]) && isAppleCalendarCreateInput(value.input)
    : isAppleCalendarRequest(value) &&
      !["prepare-create", "create", "create-attempts", "resolve-create", "open-calendar"].includes(value.type);

export const isAppleCalendarEvent = (value: unknown): value is AppleCalendarEvent =>
  record(value) &&
  string(value.id, 4096) &&
  string(value.title, 16_384, true) &&
  string(value.calendarId, 4096) &&
  string(value.calendarName, 4096, true) &&
  typeof value.color === "string" &&
  /^#[\da-f]{6}$/iu.test(value.color) &&
  instant(value.start) &&
  instant(value.end) &&
  Date.parse(value.end) >= Date.parse(value.start) &&
  typeof value.allDay === "boolean" &&
  typeof value.readOnly === "boolean" &&
  string(value.location, 16_384, true) &&
  (!value.allDay || (day(value.startDay) && day(value.endDayExclusive) && value.endDayExclusive > value.startDay));

export const isAppleCalendarCreateAttempt = (value: unknown): value is AppleCalendarCreateAttempt =>
  record(value) &&
  keys(value, ["attemptId", "input", "state", "createdAt", "expiresAt", "event"]) &&
  string(value.attemptId, 128) &&
  isAppleCalendarCreateInput(value.input) &&
  typeof value.state === "string" &&
  ["prepared", "succeeded", "unknown"].includes(value.state) &&
  instant(value.createdAt) &&
  instant(value.expiresAt) &&
  value.expiresAt > value.createdAt &&
  (value.event === undefined || isAppleCalendarEvent(value.event)) &&
  (value.state !== "succeeded" || value.event !== undefined);

const calendar = (value: unknown): value is AppleCalendarCalendar =>
  record(value) &&
  string(value.id, 4096) &&
  string(value.title, 4096, true) &&
  string(value.sourceId, 4096) &&
  string(value.sourceTitle, 4096, true) &&
  typeof value.color === "string" &&
  /^#[\da-f]{6}$/iu.test(value.color) &&
  typeof value.readOnly === "boolean";
const detail = (value: unknown): value is AppleCalendarDetail =>
  record(value) &&
  isAppleCalendarEvent(value.event) &&
  reference(value.reference) &&
  value.reference.id === value.event.id &&
  value.reference.calendarId === value.event.calendarId &&
  (value.revision === null || revision(value.revision)) &&
  (value.interval === null ||
    (isAppleCalendarInterval(value.interval) &&
      value.interval.allDay === value.event.allDay &&
      (value.interval.allDay
        ? value.interval.startDay === value.event.startDay &&
          value.interval.endDayExclusive === value.event.endDayExclusive
        : value.interval.start === value.event.start && value.interval.end === value.event.end))) &&
  typeof value.canEdit === "boolean" &&
  (value.readOnlyReason === null || string(value.readOnlyReason, 4096)) &&
  (!value.canEdit ||
    (!value.event.readOnly && value.revision !== null && value.interval !== null && value.readOnlyReason === null));

export const isAppleCalendarResponse = (value: unknown): value is AppleCalendarResponse => {
  if (!record(value)) return false;
  if (value.success === false)
    return (
      string(value.error, 4096) &&
      (value.outcome === undefined || value.outcome === "not-written" || value.outcome === "unknown") &&
      (value.attemptId === undefined || string(value.attemptId, 128))
    );
  return (
    value.success === true &&
    typeof value.status === "string" &&
    ["unsupported", "notDetermined", "authorized", "denied", "restricted", "writeOnly"].includes(value.status) &&
    (value.events === undefined ||
      (Array.isArray(value.events) &&
        value.events.length <= MAX_CALENDAR_EVENTS &&
        value.events.every(isAppleCalendarEvent))) &&
    (value.calendars === undefined ||
      (Array.isArray(value.calendars) && value.calendars.length <= 500 && value.calendars.every(calendar))) &&
    (value.defaultCalendarId === undefined || string(value.defaultCalendarId, 4096)) &&
    (value.detail === undefined || detail(value.detail)) &&
    (value.times === undefined ||
      (Array.isArray(value.times) && value.times.length <= 2 && value.times.every(instant))) &&
    (value.event === undefined || isAppleCalendarEvent(value.event)) &&
    (value.deleted === undefined || typeof value.deleted === "boolean") &&
    (value.attemptId === undefined || string(value.attemptId, 128)) &&
    (value.attemptState === undefined || ["prepared", "succeeded", "unknown"].includes(value.attemptState as string)) &&
    (value.attempts === undefined ||
      (Array.isArray(value.attempts) &&
        value.attempts.length <= 1000 &&
        value.attempts.every(isAppleCalendarCreateAttempt)))
  );
};

export const isAppleCalendarChangeEvent = (value: unknown): value is AppleCalendarChangeEvent =>
  record(value) &&
  (value.type === "ready" || value.type === "changed" || (value.type === "error" && string(value.error, 4096)));
