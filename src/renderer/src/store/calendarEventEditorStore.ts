import { atom } from "jotai";
import type {
  AppleCalendarCalendar,
  AppleCalendarCreateAttempt,
  AppleCalendarDetail,
  AppleCalendarEvent,
  AppleCalendarInterval,
} from "@shared/apple-calendar";
export interface CalendarEventFields {
  title: string;
  calendarId: string;
  allDay: boolean;
  startDay: string;
  endDay: string;
  startTime: string;
  endTime: string;
  timeZone: string;
}

export interface CalendarEventEditorSession {
  id: string;
  workspace: string;
  generation: number;
  open: boolean;
  source?: AppleCalendarEvent;
  fields: CalendarEventFields;
  initial: CalendarEventFields;
  calendars: AppleCalendarCalendar[];
  detail?: AppleCalendarDetail;
  rememberedTimedInterval?: Extract<AppleCalendarInterval, { allDay: false }>;
  loading: boolean;
  pending: boolean;
  error: string | null;
  unknown: boolean;
  attemptId?: string;
  confirm?: "close" | "delete" | "reload";
  deleteOnLoad?: boolean;
  choices?: { start: string[]; end: string[] };
  startChoice?: string;
  endChoice?: string;
  durationMs?: number;
  endFollowsStart?: boolean;
  allDaySpan?: number;
  trigger?: HTMLElement;
  anchorRect?: DOMRect;
  permissionBlocked?: boolean;
}

export const calendarEventEditorAtom = atom<CalendarEventEditorSession | null>(null);
export const calendarEventRecoveryOpenAtom = atom(false);
export const calendarEventRecoveryAtom = atom<{
  attempts: AppleCalendarCreateAttempt[];
  error: string | null;
  pending: boolean;
}>({ attempts: [], error: null, pending: false });
