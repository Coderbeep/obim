import { TZDate } from "react-day-picker";
import { parseDueDate, toDateInputValue } from "@renderer/shared/date";
import { isTimeValue } from "@renderer/shared/time";
import {
  MAX_CALENDAR_EVENT_MS,
  type AppleCalendarDetail,
  type AppleCalendarEvent,
  type AppleCalendarInterval,
} from "@shared/apple-calendar";

import type { CalendarEventEditorSession, CalendarEventFields } from "@renderer/store/calendarEventEditorStore";
import type { TimedCalendarInterval } from "./calendarEventTimedHistory";
export type { CalendarEventFields } from "@renderer/store/calendarEventEditorStore";

const dayMs = 86_400_000;
const validDuration = (ms: number) => ms > 0 && ms <= MAX_CALENDAR_EVENT_MS;

export const shiftCalendarDay = (day: string, amount: number) => {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
};

/** The displayed end is inclusive. A one-day event has an offset of zero. */
export const draftAllDaySpan = ({ startDay, endDay }: CalendarEventFields) => {
  if (!parseDueDate(startDay) || !parseDueDate(endDay)) return undefined;
  const offsetMs = Date.parse(endDay) - Date.parse(startDay);
  return validDuration(offsetMs + dayMs) ? offsetMs / dayMs : undefined;
};

export const wallFields = (instant: string, timeZone: string) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(instant))
      .map(({ type, value }) => [type, value]),
  );
  return { day: `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};

export const defaultEventDuration = 30 * 60_000;

export const newCalendarEventFields = (day: Date, now = new Date()): CalendarEventFields => {
  const start = new Date(day);
  start.setHours(9, 0, 0, 0);
  if (toDateInputValue(day) === toDateInputValue(now)) {
    start.setTime(now.getTime());
    start.setMinutes(Math.floor(start.getMinutes() / 30) * 30 + 30, 0, 0);
  }
  const end = new Date(start.getTime() + defaultEventDuration);
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    title: "",
    calendarId: "",
    allDay: false,
    startDay: toDateInputValue(start),
    endDay: toDateInputValue(end),
    startTime: wallFields(start.toISOString(), timeZone).time,
    endTime: wallFields(end.toISOString(), timeZone).time,
    timeZone,
  };
};

export const fieldsForCalendarEvent = (
  event: AppleCalendarEvent,
  zone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  timed?: TimedCalendarInterval,
): CalendarEventFields => {
  let timeZone = timed?.timeZone ?? zone;
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  }
  const start = wallFields(timed?.start ?? event.start, timeZone);
  const end = wallFields(timed?.end ?? event.end, timeZone);
  return {
    title: event.title,
    calendarId: event.calendarId,
    allDay: event.allDay,
    startDay: event.allDay ? event.startDay! : start.day,
    endDay: event.allDay ? shiftCalendarDay(event.endDayExclusive!, -1) : end.day,
    startTime: event.allDay && !timed ? "09:00" : start.time,
    endTime: event.allDay && !timed ? "09:30" : end.time,
    timeZone,
  };
};

export const fieldsForCalendarDetail = (detail: AppleCalendarDetail, remembered?: TimedCalendarInterval) =>
  fieldsForCalendarEvent(
    detail.event,
    detail.reference.displayTimeZone,
    detail.interval?.allDay === false ? detail.interval : remembered,
  );

const timedIntervalFor = (value: CalendarEventEditorSession) =>
  value.detail?.interval?.allDay === false ? value.detail.interval : value.rememberedTimedInterval;

const matchingCalendarInstant = (fields: CalendarEventFields, edge: "start" | "end", instant?: string) => {
  if (!instant) return undefined;
  const wall = wallFields(instant, fields.timeZone);
  return fields[`${edge}Day`] === wall.day && fields[`${edge}Time`] === wall.time ? instant : undefined;
};

export const knownCalendarInstant = (value: CalendarEventEditorSession, edge: "start" | "end") =>
  matchingCalendarInstant(value.fields, edge, value[edge === "start" ? "startChoice" : "endChoice"]) ??
  matchingCalendarInstant(value.fields, edge, timedIntervalFor(value)?.[edge]);

export const calendarIntervalChanged = (value: CalendarEventEditorSession) => {
  const { fields, initial } = value;
  return (
    fields.allDay !== initial.allDay ||
    fields.startDay !== initial.startDay ||
    fields.endDay !== initial.endDay ||
    (!fields.allDay &&
      (fields.startTime !== initial.startTime ||
        fields.endTime !== initial.endTime ||
        fields.timeZone !== initial.timeZone ||
        (["start", "end"] as const).some((edge) => {
          const known = knownCalendarInstant(value, edge);
          const original = timedIntervalFor(value)?.[edge];
          return known && original && Date.parse(known) !== Date.parse(original);
        })))
  );
};

export const calendarDraftChanged = (value: CalendarEventEditorSession) =>
  JSON.stringify(value.fields) !== JSON.stringify(value.initial) || calendarIntervalChanged(value);

export function draftInstants(day: string, time: string, zone: string) {
  const date = parseDueDate(day);
  if (!date || !isTimeValue(time)) return [];
  const wall = Date.parse(`${day}T${time}:00.000Z`);
  const offsets = new Set([-dayMs, 0, dayMs].map((shift) => new TZDate(wall + shift, zone).getTimezoneOffset()));
  return [...offsets]
    .map((offset) => wall + offset * 60_000)
    .filter((instant) => {
      const fields = wallFields(new Date(instant).toISOString(), zone);
      return fields.day === day && fields.time === time;
    })
    .sort((left, right) => left - right);
}

export const draftInstant = (fields: CalendarEventFields, edge: "start" | "end", known?: string) => {
  const exact = matchingCalendarInstant(fields, edge, known);
  if (exact) return Date.parse(exact);
  const times = draftInstants(fields[`${edge}Day`], fields[`${edge}Time`], fields.timeZone);
  return times.length === 1 ? times[0] : NaN;
};

export const draftDuration = (value: CalendarEventEditorSession, chosen?: { start?: string; end?: string }) => {
  const start = draftInstant(value.fields, "start", chosen?.start ?? knownCalendarInstant(value, "start"));
  const end = draftInstant(value.fields, "end", chosen?.end ?? knownCalendarInstant(value, "end"));
  const duration = end - start;
  return validDuration(duration) ? duration : undefined;
};

export function endAfterStart(fields: CalendarEventFields, duration: number, startChoice?: string) {
  const start = startChoice
    ? Date.parse(startChoice)
    : draftInstants(fields.startDay, fields.startTime, fields.timeZone)[0];
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) return {};
  const end = wallFields(new Date(start + duration).toISOString(), fields.timeZone);
  return { endDay: end.day, endTime: end.time };
}

export const allDayCalendarInterval = (fields: CalendarEventFields): AppleCalendarInterval => ({
  allDay: true,
  startDay: fields.startDay,
  endDayExclusive: shiftCalendarDay(fields.endDay, 1),
});
