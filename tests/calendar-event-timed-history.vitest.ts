import { afterEach, expect, it, vi } from "vitest";
import type { AppleCalendarDetail, AppleCalendarEvent, AppleCalendarInterval } from "../src/shared/apple-calendar";
import {
  prepareCalendarTimedHistory,
  readCalendarTimedHistory,
  type TimedCalendarInterval,
} from "../src/renderer/src/features/daily-notes/calendarEventTimedHistory";

const timed: TimedCalendarInterval = {
  allDay: false,
  start: "2026-11-10T15:00:42.000Z",
  end: "2026-11-10T16:30:42.000Z",
  timeZone: "Europe/Warsaw",
};
const allDay = { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-11" } as const;
const event: AppleCalendarEvent = {
  id: "timed-event",
  calendarId: "work",
  calendarName: "Work",
  color: "#336699",
  title: "Planning",
  start: timed.start,
  end: timed.end,
  allDay: false,
  readOnly: false,
  location: "",
};
const converted = {
  ...event,
  ...allDay,
  id: "all-day-event",
  start: "2026-11-10T00:00:00.000Z",
  end: "2026-11-11T00:00:00.000Z",
};
const detail = (
  event: AppleCalendarEvent,
  interval: AppleCalendarInterval,
  itemIdentifier = "calendar-item",
): AppleCalendarDetail => ({
  event,
  interval,
  reference: {
    id: event.id,
    calendarId: event.calendarId,
    sourceId: "account",
    itemIdentifier,
    eventIdentifier: "event",
    original: "123",
    lookupStart: event.start,
    displayTimeZone: "UTC",
  },
  revision: "a".repeat(64),
  canEdit: true,
  readOnlyReason: null,
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

it("can recover an uncertain conversion only for the same item, calendar and all-day dates", () => {
  const write = prepareCalendarTimedHistory(detail(event, timed), undefined, allDay, event.calendarId)!;
  expect(readCalendarTimedHistory(detail(converted, allDay))).toEqual(timed);
  expect(readCalendarTimedHistory(detail(converted, allDay, "different-item"))).toBeUndefined();
  expect(readCalendarTimedHistory(detail({ ...converted, calendarId: "other-calendar" }, allDay))).toBeUndefined();
  expect(readCalendarTimedHistory(detail({ ...converted, endDayExclusive: "2026-11-12" }, allDay))).toBeUndefined();

  write.discard();
  expect(readCalendarTimedHistory(detail(converted, allDay))).toBeUndefined();
});

it("carries a confirmed schedule through changed IDs and clears it after timed restoration", () => {
  const conversion = prepareCalendarTimedHistory(detail(event, timed), undefined, allDay, event.calendarId)!;
  expect(conversion.confirm(converted)).toBe(true);
  const convertedDetail = detail(converted, allDay, "converted-item");
  expect(readCalendarTimedHistory(convertedDetail)).toEqual(timed);

  const moved = { ...converted, calendarId: "personal", id: "moved-event" };
  const move = prepareCalendarTimedHistory(convertedDetail, timed, allDay, moved.calendarId)!;
  expect(move.confirm(moved)).toBe(true);
  expect(readCalendarTimedHistory(convertedDetail)).toBeUndefined();
  const movedDetail = detail(moved, allDay, "moved-item");
  expect(readCalendarTimedHistory(movedDetail)).toEqual(timed);

  const restoration = prepareCalendarTimedHistory(movedDetail, timed, timed, moved.calendarId)!;
  expect(restoration.confirm({ ...event, id: "restored-event", calendarId: "personal" })).toBe(true);
  expect(readCalendarTimedHistory(movedDetail)).toBeUndefined();
});

it("requires a recoverable copy before changing a timed event", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  expect(() => prepareCalendarTimedHistory(detail(event, timed), undefined, allDay, event.calendarId)).toThrow(
    "The event was not changed.",
  );
});
