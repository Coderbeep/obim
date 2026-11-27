import { endOfMonth, endOfWeek, startOfDay, startOfMonth, startOfWeek, addDays } from "date-fns";
import { toDateInputValue } from "@renderer/shared/date";
import type { AppleCalendarCalendar, AppleCalendarEvent } from "@shared/apple-calendar";

export const writableEventCalendars = (
  calendars: AppleCalendarCalendar[],
  visibleIds: string[] | null,
  sourceId?: string,
) =>
  calendars.filter(
    (calendar) =>
      !calendar.readOnly &&
      (!visibleIds || visibleIds.includes(calendar.id)) &&
      (sourceId === undefined || calendar.sourceId === sourceId),
  );

export interface CalendarEventRange {
  start: string;
  end: string;
  calendarIds?: string[];
}

export const calendarEventRanges = (
  month: Date,
  selectedDate: Date,
  calendarIds?: string[] | null,
): CalendarEventRange[] => {
  const start = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  const end = addDays(startOfDay(endOfWeek(endOfMonth(month), { weekStartsOn: 1 })), 1);
  const ranges = [{ start: start.toISOString(), end: end.toISOString() }];
  if (selectedDate < start || selectedDate >= end) {
    const day = startOfDay(selectedDate);
    ranges.push({ start: day.toISOString(), end: addDays(day, 1).toISOString() });
  }
  return calendarIds ? ranges.map((range) => ({ ...range, calendarIds })) : ranges;
};

export const calendarEventsByDate = (
  events: readonly AppleCalendarEvent[],
  ranges: readonly CalendarEventRange[],
): ReadonlyMap<string, AppleCalendarEvent[]> => {
  const days = new Map<string, { start: number; end: number }>();
  for (const range of ranges) {
    for (let date = new Date(range.start); date < new Date(range.end); date = addDays(date, 1)) {
      days.set(toDateInputValue(date), { start: date.getTime(), end: addDays(date, 1).getTime() });
    }
  }
  const grouped = new Map<string, AppleCalendarEvent[]>();
  // The same native occurrence can be returned by the month and selected-day queries.
  for (const event of new Map(events.map((event) => [event.id, event])).values()) {
    const start = Date.parse(event.start);
    const end = Date.parse(event.end);
    for (const [day, bounds] of days) {
      const matches = event.allDay
        ? event.startDay! <= day && day < event.endDayExclusive!
        : start === end
          ? start >= bounds.start && start < bounds.end
          : start < bounds.end && end > bounds.start;
      if (matches) {
        const existing = grouped.get(day);
        if (existing) existing.push(event);
        else grouped.set(day, [event]);
      }
    }
  }
  for (const rows of grouped.values())
    rows.sort(
      (a, b) =>
        Number(b.allDay) - Number(a.allDay) ||
        Date.parse(a.start) - Date.parse(b.start) ||
        Date.parse(a.end) - Date.parse(b.end) ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
  return grouped;
};

export function eventTimeLabel(event: AppleCalendarEvent, date: Date) {
  const dateLabel = (value: Date) => value.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  if (event.allDay) {
    if (!event.startDay || !event.endDayExclusive) return "All day";
    const start = new Date(`${event.startDay}T12:00:00`);
    const end = new Date(`${event.endDayExclusive}T12:00:00`);
    end.setDate(end.getDate() - 1);
    return event.startDay === toDateInputValue(end) ? "All day" : `All day · ${dateLabel(start)}–${dateLabel(end)}`;
  }
  const start = new Date(event.start);
  const end = new Date(event.end);
  const selectedDay = toDateInputValue(date);
  const includeDate = toDateInputValue(start) !== selectedDay || toDateInputValue(end) !== selectedDay;
  const time = (value: Date) => value.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return includeDate
    ? `${dateLabel(start)} ${time(start)}–${dateLabel(end)} ${time(end)}`
    : `${time(start)}–${time(end)}`;
}
