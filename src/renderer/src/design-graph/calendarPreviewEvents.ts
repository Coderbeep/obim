import { format } from "date-fns";
import type {
  AppleCalendarCalendar,
  AppleCalendarCreateAttempt,
  AppleCalendarCreateInput,
  AppleCalendarEvent,
  AppleCalendarInterval,
  AppleCalendarRequest,
  AppleCalendarResponse,
} from "@shared/apple-calendar";

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const calendars: AppleCalendarCalendar[] = [
  { id: "work", title: "Work", color: "#4b82d1", readOnly: false },
  { id: "personal", title: "Personal", color: "#b46eac", readOnly: false },
  { id: "studio", title: "Studio notices", color: "#ba9955", readOnly: true },
].map((calendar) => ({ ...calendar, sourceId: "board", sourceTitle: "Sample workspace" }));
const events = new Map<string, { event: AppleCalendarEvent; interval: AppleCalendarInterval; revision: string }>();
const attempts = new Map<string, AppleCalendarCreateAttempt>();
let version = 0;

function put(id: string, input: AppleCalendarCreateInput, location = "") {
  const calendar = calendars.find((c) => c.id === input.calendarId)!;
  const { interval } = input;
  const event: AppleCalendarEvent = {
    id,
    title: input.title,
    location,
    calendarId: calendar.id,
    calendarName: calendar.title,
    color: calendar.color,
    readOnly: calendar.readOnly,
    allDay: interval.allDay,
    ...(interval.allDay
      ? {
          startDay: interval.startDay,
          endDayExclusive: interval.endDayExclusive,
          start: new Date(interval.startDay + "T00:00").toISOString(),
          end: new Date(interval.endDayExclusive + "T00:00").toISOString(),
        }
      : { start: interval.start, end: interval.end }),
  };
  events.set(id, { event, interval, revision: (++version).toString(16).padStart(64, "0") });
  return event;
}
for (const [id, title, calendarId, start, end, location] of [
  ["review", "Design review", "work", "22T09:30", "22T10:15", "Studio 2, West Building"],
  ["walk", "Walk with Maya", "personal", "22T12:15", "22T12:45", "Riverside entrance"],
  ["shift", "Studio night shift", "studio", "22T19:00", "23T07:00", "Production floor"],
]) {
  put(
    id,
    {
      title,
      calendarId,
      interval: {
        allDay: false,
        start: new Date("2026-10-" + start).toISOString(),
        end: new Date("2026-10-" + end).toISOString(),
        timeZone: zone,
      },
    },
    location,
  );
}

const ok = (
  data: Omit<Extract<AppleCalendarResponse, { success: true }>, "success" | "status"> = {},
): AppleCalendarResponse => ({ success: true, status: "authorized", ...data });
const fail = (error: string): AppleCalendarResponse => ({ success: false, outcome: "not-written", error });

// Only the transport is simulated. The board runs the same editor and agenda as the app.
export async function readPreviewCalendar(request: AppleCalendarRequest): Promise<AppleCalendarResponse> {
  switch (request.type) {
    case "status":
      return ok();
    case "calendars":
      return ok({ calendars, defaultCalendarId: "work" });
    case "events":
      return ok({
        events: [...events.values()]
          .map((item) => item.event)
          .filter(
            (e) =>
              e.start < request.end &&
              e.end > request.start &&
              (!request.calendarIds || request.calendarIds.includes(e.calendarId)),
          ),
      });
    case "detail": {
      const item = events.get(request.id);
      if (!item) return fail("This sample event was deleted.");
      const { event, interval, revision } = item;
      return ok({
        detail: {
          event,
          interval,
          revision,
          canEdit: !event.readOnly,
          readOnlyReason: event.readOnly ? "View only" : null,
          reference: {
            id: event.id,
            calendarId: event.calendarId,
            sourceId: "board",
            itemIdentifier: event.id,
            eventIdentifier: event.id,
            original: event.id,
            lookupStart: event.start,
            displayTimeZone: zone,
          },
        },
      });
    }
    case "resolve-wall-time": {
      if (request.timeZone !== zone) return fail("The sample calendars use the local time zone.");
      const wall = request.day + "T" + request.time;
      const utc = Date.parse(wall + "Z");
      const offsets = new Set([-1, 0, 1].map((day) => new Date(utc + day * 86400000).getTimezoneOffset()));
      const times = [...offsets]
        .map((offset) => new Date(utc + offset * 60000))
        .filter((date) => format(date, "yyyy-MM-dd'T'HH:mm") === wall)
        .map((date) => date.toISOString())
        .sort();
      return ok({ times });
    }
    case "prepare-create": {
      const attemptId = crypto.randomUUID();
      attempts.set(attemptId, {
        attemptId,
        input: request.input,
        state: "prepared",
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
      });
      return ok({ attemptId, attemptState: "prepared" });
    }
    case "create": {
      const attempt = attempts.get(request.attemptId);
      if (!attempt) return fail("This sample save has expired.");
      attempt.event ??= put(attempt.attemptId, attempt.input);
      attempt.state = "succeeded";
      return ok({ event: attempt.event, attemptId: attempt.attemptId, attemptState: attempt.state });
    }
    case "create-attempts":
      return ok({ attempts: [...attempts.values()].filter((attempt) => attempt.state !== "succeeded") });
    case "resolve-create":
      attempts.delete(request.attemptId);
      return ok();
    case "update":
    case "delete": {
      const item = events.get(request.reference.id);
      if (!item || item.event.readOnly || item.revision !== request.expectedRevision)
        return fail("The sample event changed or is view-only.");
      if (request.type === "delete") {
        events.delete(item.event.id);
        return ok({ deleted: true });
      }
      return ok({
        event: put(
          item.event.id,
          { title: item.event.title, calendarId: item.event.calendarId, interval: item.interval, ...request.patch },
          item.event.location,
        ),
      });
    }
    default:
      return fail("This action is unavailable for sample calendars.");
  }
}
