import {
  isAppleCalendarInterval,
  type AppleCalendarDetail,
  type AppleCalendarEvent,
  type AppleCalendarInterval,
} from "@shared/apple-calendar";

export type TimedCalendarInterval = Extract<AppleCalendarInterval, { allDay: false }>;

type TimedHistoryBackup = {
  calendarId: string;
  startDay: string;
  endDayExclusive: string;
  interval: TimedCalendarInterval;
};

const savedKey = (id: string) => `obim.calendar.timed-interval:${id}`;
const backupKey = ({ sourceId, itemIdentifier }: AppleCalendarDetail["reference"]) =>
  `obim.calendar.timed-interval-backup:${JSON.stringify([sourceId, itemIdentifier])}`;

const readStored = (key: string): unknown => {
  try {
    const raw = window.localStorage.getItem(key);
    return raw && raw.length <= 32_768 ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
};

const isTimedInterval = (value: unknown): value is TimedCalendarInterval =>
  isAppleCalendarInterval(value) && !value.allDay;

const matchesAllDayEvent = (backup: TimedHistoryBackup, event: AppleCalendarEvent) =>
  event.allDay &&
  backup.calendarId === event.calendarId &&
  backup.startDay === event.startDay &&
  backup.endDayExclusive === event.endDayExclusive;

export function readCalendarTimedHistory(detail: AppleCalendarDetail): TimedCalendarInterval | undefined {
  if (!detail.canEdit || !detail.event.allDay) return undefined;
  const saved = readStored(savedKey(detail.event.id));
  if (isTimedInterval(saved)) return saved;
  const backup = readStored(backupKey(detail.reference)) as TimedHistoryBackup | undefined;
  return backup && matchesAllDayEvent(backup, detail.event) && isTimedInterval(backup.interval)
    ? backup.interval
    : undefined;
}

export function prepareCalendarTimedHistory(
  detail: AppleCalendarDetail,
  remembered: TimedCalendarInterval | undefined,
  interval: AppleCalendarInterval | null,
  calendarId: string,
) {
  const timed = detail.interval?.allDay === false ? detail.interval : remembered;
  const backup: TimedHistoryBackup | undefined =
    interval?.allDay && timed
      ? { calendarId, startDay: interval.startDay, endDayExclusive: interval.endDayExclusive, interval: timed }
      : undefined;
  if (!backup && (!detail.event.allDay || interval?.allDay)) return;

  const oldKey = savedKey(detail.event.id);
  const pendingKey = backupKey(detail.reference);
  const pending = backup && JSON.stringify(backup);
  let previous: string | null = null;
  if (pending) {
    try {
      // Keep a recovery copy before EventKit changes the event's occurrence ID.
      previous = window.localStorage.getItem(pendingKey);
      window.localStorage.setItem(pendingKey, pending);
    } catch {
      throw new Error("Obim could not remember the previous event times. The event was not changed.");
    }
  }

  return {
    confirm(event?: AppleCalendarEvent): boolean {
      if (backup) {
        if (!event || !matchesAllDayEvent(backup, event)) return false;
        try {
          window.localStorage.setItem(savedKey(event.id), JSON.stringify(backup.interval));
        } catch {
          return false;
        }
      }
      try {
        if (!backup || event?.id !== detail.event.id) window.localStorage.removeItem(oldKey);
        if (!pending || window.localStorage.getItem(pendingKey) === pending) window.localStorage.removeItem(pendingKey);
      } catch {
        // Cleanup does not affect the confirmed Calendar write.
      }
      return true;
    },
    discard() {
      if (!pending) return;
      try {
        if (window.localStorage.getItem(pendingKey) !== pending) return;
        if (previous === null) window.localStorage.removeItem(pendingKey);
        else window.localStorage.setItem(pendingKey, previous);
      } catch {
        // A remaining backup can only be read for the matching all-day event.
      }
    },
  };
}
