import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { IconEllipsisSm, IconTrash } from "@pierre/icons";
import { SettingsDropdownButton } from "@renderer/app/SettingsDropdownButton";
import { getWorkspacePath } from "@renderer/config";
import { Input } from "@renderer/shared/ui/input";
import { Label } from "@renderer/shared/ui/label";
import { DateInput } from "@renderer/shared/ui/date-input";
import { TimeInput } from "@renderer/shared/ui/time-input";
import { isTimeValue as validTime } from "@renderer/shared/time";
import { formatDueDate, parseDueDate } from "@renderer/shared/date";
import { Button } from "@renderer/shared/ui/button";
import { Switch } from "@renderer/shared/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@renderer/shared/ui/dialog";
import { Popover, PopoverAnchor, PopoverArrow, PopoverContent } from "@renderer/shared/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { contextMenuRequestAtom } from "@renderer/store/contextMenuStore";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import {
  getWorkspaceTransitionGeneration,
  runWorkspaceMutation,
  workspaceTransitionAtom,
} from "@renderer/store/workspaceTransitionStore";
import {
  isAppleCalendarResponse,
  isAppleCalendarRequest,
  isAppleCalendarInterval,
  MAX_CALENDAR_EVENT_MS,
  type AppleCalendarEvent,
  type AppleCalendarInterval,
  type AppleCalendarRequest,
} from "@shared/apple-calendar";
import {
  allDayCalendarInterval,
  calendarIntervalChanged,
  calendarDraftChanged,
  draftInstant,
  draftInstants,
  knownCalendarInstant,
  wallFields,
  defaultEventDuration,
  draftDuration,
  endAfterStart,
  fieldsForCalendarDetail,
  fieldsForCalendarEvent,
  newCalendarEventFields,
  shiftCalendarDay,
  type CalendarEventFields,
} from "./calendarEventDraft";
import { writableEventCalendars } from "./calendarEvents";
import "./CalendarEventEditor.css";
import { prepareCalendarTimedHistory, readCalendarTimedHistory } from "./calendarEventTimedHistory";
import { appleCalendarEnabledAtom, appleCalendarPreferencesAtom } from "@renderer/store/calendarStore";
import {
  clearAppleCalendarSnapshots,
  publishAppleCalendarMutation,
  subscribeAppleCalendarPermission,
} from "./useAppleCalendarEvents";

import {
  calendarEventEditorAtom as editorAtom,
  calendarEventRecoveryAtom as recoveryAtom,
  calendarEventRecoveryOpenAtom as recoveryOpenAtom,
  type CalendarEventEditorSession as EditorSession,
} from "@renderer/store/calendarEventEditorStore";

const visibleEventOrigin = (trigger: HTMLElement) => {
  if (!trigger.isConnected || trigger.closest('[hidden], [inert], [aria-hidden="true"]')) return null;
  const rect = trigger.getBoundingClientRect();
  let left = Math.max(0, rect.left);
  let right = Math.min(window.innerWidth, rect.right);
  let top = Math.max(0, rect.top);
  let bottom = Math.min(window.innerHeight, rect.bottom);
  for (let element: HTMLElement | null = trigger; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.opacity === "0"
    )
      return null;
    const bounds = element.getBoundingClientRect();
    if (/(auto|scroll|hidden|clip)/u.test(style.overflowX || style.overflow)) {
      left = Math.max(left, bounds.left);
      right = Math.min(right, bounds.right);
    }
    if (/(auto|scroll|hidden|clip)/u.test(style.overflowY || style.overflow)) {
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
    }
  }
  return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : null;
};

const invoke = async (request: AppleCalendarRequest, workspace?: string) => {
  if (!isAppleCalendarRequest(request))
    throw Object.assign(new Error("Enter a valid title, date and time before saving."), {
      outcome: "not-written",
    });
  const response: unknown = await window.api.appleCalendar(request, workspace);
  if (!isAppleCalendarResponse(response))
    throw new Error("Calendar returned an invalid response. Refresh and try again.");
  if (!response.success) throw Object.assign(new Error(response.error), { outcome: response.outcome });
  if (response.status !== "authorized") {
    clearAppleCalendarSnapshots(response.status);
    throw Object.assign(new Error(`Calendar access is ${response.status}. Reconnect Calendar before saving.`), {
      outcome: "not-written",
    });
  }
  return response;
};

export const useCalendarEventEditor = () => {
  const store = useStore();
  const setSession = useSetAtom(editorAtom);
  const setRecoveryOpen = useSetAtom(recoveryOpenAtom);
  const sameEvent = (existing: EditorSession, source?: AppleCalendarEvent) =>
    existing.workspace === getWorkspacePath() &&
    existing.generation === getWorkspaceTransitionGeneration() &&
    existing.source?.id === source?.id &&
    existing.source?.start === source?.start &&
    existing.source?.calendarId === source?.calendarId;
  const hasConflictingDraft = (source?: AppleCalendarEvent) => {
    const existing = store.get(editorAtom);
    return Boolean(
      existing &&
      !sameEvent(existing, source) &&
      (calendarDraftChanged(existing) || existing.pending || existing.unknown || existing.confirm),
    );
  };
  const canDeleteEvent = (source: AppleCalendarEvent) => {
    const existing = store.get(editorAtom);
    return Boolean(
      !source.readOnly &&
      store.get(appleCalendarEnabledAtom) !== false &&
      store.get(appleCalendarPreferencesAtom)?.allowEditing &&
      !hasConflictingDraft(source) &&
      (!existing ||
        !sameEvent(existing, source) ||
        (!existing.pending &&
          !existing.unknown &&
          !existing.permissionBlocked &&
          !existing.confirm &&
          (existing.loading || (existing.detail?.canEdit && existing.detail.revision)))),
    );
  };
  const unavailable = (message: string) =>
    store.set(addNotificationAtom, {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      level: NotificationLevel.WARNING,
      title: "Calendar",
      message,
      timeout: 5000,
    });
  const openEvent = (date: Date, source?: AppleCalendarEvent, trigger?: HTMLElement, deleting = false) => {
    if (store.get(appleCalendarEnabledAtom) === false) return;
    const existing = store.get(editorAtom);
    if (hasConflictingDraft(source)) {
      setSession((current) => current && { ...current, open: true });
      unavailable("Finish or cancel the current event before switching to another event.");
      return;
    }
    if (deleting && (!source || !canDeleteEvent(source) || (trigger && !trigger.isConnected))) return;
    const anchor =
      trigger ??
      document.querySelector<HTMLElement>(".daily-notes-widget-inspector .rdp-selected .rdp-day_button") ??
      undefined;
    const anchorRect = anchor?.getBoundingClientRect();
    if (existing && sameEvent(existing, source)) {
      const current: EditorSession = { ...existing, open: true, trigger: anchor, anchorRect, deleteOnLoad: undefined };
      if (deleting) {
        if (existing.loading) current.deleteOnLoad = true;
        else current.confirm = "delete";
      }
      setSession(current);
      return;
    }
    const fields = source ? fieldsForCalendarEvent(source) : newCalendarEventFields(date);
    setSession({
      id: crypto.randomUUID(),
      workspace: getWorkspacePath(),
      generation: getWorkspaceTransitionGeneration(),
      open: true,
      source,
      fields,
      initial: fields,
      calendars: [],
      loading: true,
      pending: false,
      unknown: false,
      error: null,
      trigger: anchor,
      anchorRect,
      deleteOnLoad: deleting || undefined,
    });
  };
  return {
    openEvent,
    hasConflictingDraft,
    canDeleteEvent,
    requestDeleteEvent: (date: Date, source: AppleCalendarEvent, trigger: HTMLElement) =>
      openEvent(date, source, trigger, true),
    recoverEvents: () => setRecoveryOpen(true),
  };
};

export const CalendarEventEditorHost = () => {
  const store = useStore();
  const calendarEnabled = useAtomValue(appleCalendarEnabledAtom);
  const preferences = useAtomValue(appleCalendarPreferencesAtom);
  const editingGeneration = useRef(0);
  useEffect(() => {
    if (!preferences?.allowEditing) editingGeneration.current++;
  }, [preferences?.allowEditing]);
  const [session, setSession] = useAtom(editorAtom);
  const [recoveryOpen, setRecoveryOpen] = useAtom(recoveryOpenAtom);
  const [recovery, setRecovery] = useAtom(recoveryAtom);
  // Observe workspace changes; an old draft remains intact but cannot cross the mutation boundary.
  useAtom(workspaceTransitionAtom);
  const lock = useRef(false);
  const permissionSequence = useRef(0);
  const returnFocus = useRef<HTMLElement | undefined>(undefined);
  const dismissedOutside = useRef(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const cancelAction = useRef<HTMLButtonElement>(null);
  const keepAction = useRef<HTMLButtonElement>(null);
  const moreAction = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const editorContent = useRef<HTMLDivElement>(null);
  const focusedWhileLoading = useRef(false);
  const cardId = useId();
  const [visibleOrigin, setVisibleOrigin] = useState<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const validationId = useId();
  const editorOpen = calendarEnabled === true && !!preferences && Boolean(session?.open);
  const dirty = session && calendarDraftChanged(session);
  const readOnly = !preferences?.allowEditing || Boolean(session?.source && !session.detail?.canEdit);
  const knownReadOnly = Boolean(
    session?.source &&
    (!preferences?.allowEditing || (session.detail ? !session.detail.canEdit : session.source.readOnly)),
  );
  const detailsView = Boolean(
    knownReadOnly && !dirty && !session?.pending && !session?.unknown && !session?.permissionBlocked,
  );
  const anchor = useMemo(() => {
    let lastRect = session?.anchorRect;
    const trigger = session?.trigger;
    return {
      contextElement: trigger,
      getBoundingClientRect: () => {
        const rect = trigger && visibleEventOrigin(trigger);
        if (rect) lastRect = rect;
        return lastRect ?? new DOMRect(Math.max(8, window.innerWidth - 24), 80, 16, 24);
      },
    };
  }, [session?.trigger, session?.anchorRect]);
  useEffect(() => {
    const trigger = session?.trigger;
    if (!editorOpen || !trigger) return;
    const attributes = ["aria-haspopup", "aria-expanded", "aria-controls", "data-calendar-event-origin"];
    const previous = attributes.map((name) => trigger.getAttribute(name));
    let disposed = false;
    const restore = () =>
      attributes.forEach((name, index) => {
        const value = previous[index];
        if (value === null) trigger.removeAttribute(name);
        else trigger.setAttribute(name, value);
      });
    const update = () => {
      if (disposed) return;
      const visible = visibleEventOrigin(trigger);
      if (visible) {
        trigger.setAttribute("aria-haspopup", "dialog");
        trigger.setAttribute("aria-expanded", "true");
        trigger.setAttribute("aria-controls", cardId);
        trigger.setAttribute("data-calendar-event-origin", "true");
      } else restore();
      setVisibleOrigin(visible ? trigger : null);
    };
    update();
    const mutations = new MutationObserver(update);
    for (let element: HTMLElement | null = trigger; element; element = element.parentElement) {
      mutations.observe(element, {
        childList: true,
        attributes: true,
        attributeFilter: ["hidden", "inert", "aria-hidden", "class", "style"],
      });
    }
    const intersection =
      typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(update, { threshold: [0, 1] });
    intersection?.observe(trigger);
    document.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      disposed = true;
      mutations.disconnect();
      intersection?.disconnect();
      document.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      restore();
    };
  }, [editorOpen, session?.trigger, cardId]);

  useEffect(() => {
    if (!editorOpen) {
      focusedWhileLoading.current = false;
      return;
    }
    dismissedOutside.current = false;
    if (session?.loading && !detailsView) {
      focusedWhileLoading.current = true;
      editorContent.current?.focus({ preventScroll: true });
      return;
    }
    const movedSinceLoading = focusedWhileLoading.current && document.activeElement !== editorContent.current;
    focusedWhileLoading.current = false;
    if (movedSinceLoading && !session?.confirm) return;
    (session?.confirm
      ? keepAction.current
      : titleInput.current && !titleInput.current.disabled
        ? titleInput.current
        : cancelAction.current
    )?.focus({ preventScroll: true });
  }, [editorOpen, session?.id, session?.loading, session?.anchorRect, detailsView]);
  useEffect(() => {
    if (session?.confirm) keepAction.current?.focus({ preventScroll: true });
  }, [session?.confirm]);
  useEffect(() => {
    if (calendarEnabled !== false) return;
    setRecoveryOpen(false);
    setSession((current) => {
      if (!current) return current;
      const dirty = calendarDraftChanged(current);
      return dirty || current.pending || current.unknown ? { ...current, open: false, confirm: undefined } : null;
    });
  }, [calendarEnabled, session?.id, setRecoveryOpen, setSession]);
  const patch = (id: string, changes: Partial<EditorSession>) =>
    setSession((current) => (current?.id === id ? { ...current, ...changes } : current));
  const notify = (message: string, level = NotificationLevel.INFO) =>
    store.set(addNotificationAtom, {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      level,
      title: "Calendar",
      message,
      timeout: 5000,
    });
  const loadRecovery = async () => {
    if (typeof window.api?.appleCalendar !== "function") return;
    try {
      const result = await window.api.appleCalendar({ type: "create-attempts" });
      if (!isAppleCalendarResponse(result) || !result.success)
        throw new Error(!result.success ? result.error : "Invalid recovery response.");
      setRecovery({ attempts: result.attempts ?? [], error: null, pending: false });
    } catch (error) {
      setRecovery((current) => ({ ...current, error: String(error), pending: false }));
    }
  };

  useEffect(() => {
    if (!editorOpen || !session?.loading) return;
    const { id, source, workspace } = session;
    const permission = permissionSequence.current;
    const editing = editingGeneration.current;
    let disposed = false;
    void Promise.all([
      invoke({ type: "calendars" }),
      source ? invoke({ type: "detail", id: source.id, start: source.start }) : Promise.resolve(null),
    ])
      .then(([calendars, detail]) => {
        if (!calendars.calendars || (source && !detail?.detail))
          throw new Error("Calendar returned incomplete editor details.");
        setSession((current) => {
          if (
            disposed ||
            current?.id !== id ||
            current.workspace !== workspace ||
            permission !== permissionSequence.current
          )
            return current;
          const rememberedTimedInterval = detail?.detail?.event.allDay
            ? readCalendarTimedHistory(detail.detail)
            : undefined;
          const prefs = store.get(appleCalendarPreferencesAtom);
          const preferredId = prefs?.defaultCalendarId ?? calendars.defaultCalendarId;
          const destination = writableEventCalendars(calendars.calendars!, prefs?.visibleCalendarIds ?? null).find(
            (c) => c.id === preferredId,
          );
          const fields = detail?.detail
            ? fieldsForCalendarDetail(detail.detail, rememberedTimedInterval)
            : { ...current.fields, calendarId: destination?.id ?? "" };
          return {
            ...current,
            calendars: calendars.calendars!,
            detail: detail?.detail,
            rememberedTimedInterval,
            source: detail?.detail?.event ?? current.source,
            fields,
            initial: fields,
            loading: false,
            durationMs: undefined,
            endFollowsStart: false,
            allDaySpan: undefined,
            permissionBlocked: false,
            deleteOnLoad: undefined,
            confirm:
              current.deleteOnLoad &&
              detail?.detail?.canEdit &&
              detail.detail.revision &&
              prefs?.allowEditing &&
              store.get(appleCalendarEnabledAtom) !== false &&
              editing === editingGeneration.current &&
              current.workspace === getWorkspacePath() &&
              current.generation === getWorkspaceTransitionGeneration() &&
              current.trigger?.isConnected
                ? "delete"
                : undefined,
          };
        });
      })
      .catch((cause) => {
        if (!disposed && permission === permissionSequence.current)
          patch(id, {
            loading: false,
            deleteOnLoad: undefined,
            error: cause instanceof Error ? cause.message : String(cause),
          });
      });
    return () => {
      disposed = true;
    };
  }, [editorOpen, session?.id]);

  useEffect(() => {
    if (calendarEnabled && recoveryOpen) void loadRecovery();
  }, [calendarEnabled, recoveryOpen]);

  const scopeIsCurrent = (value: EditorSession, generation: number) => {
    const prefs = store.get(appleCalendarPreferencesAtom);
    if (!prefs?.allowEditing || generation !== editingGeneration.current)
      throw new Error("Event editing was turned off in Settings → Integrations. Review the event before saving.");
    if (value.workspace !== getWorkspacePath() || value.generation !== getWorkspaceTransitionGeneration())
      throw new Error("The workspace changed. Copy your changes, then close and reopen this draft before saving.");
    return prefs;
  };
  const finish = (value: EditorSession) => {
    returnFocus.current = value.trigger;
    setSession((current) => (current?.id === value.id ? null : current));
  };
  useEffect(
    () =>
      subscribeAppleCalendarPermission((permission) => {
        permissionSequence.current += 1;
        const current = store.get(editorAtom);
        if (!current) return;
        if (!current.pending && !current.unknown && !calendarDraftChanged(current)) {
          finish(current);
        } else {
          patch(current.id, {
            loading: false,
            permissionBlocked: true,
            deleteOnLoad: undefined,
            calendars: [],
            source: current.source ? { ...current.source, location: "", calendarName: "" } : undefined,
            error: `Calendar access is ${permission}. Your draft is kept; recheck access before saving.`,
          });
        }
      }),
    [store],
  );
  const ask = (confirm: NonNullable<EditorSession["confirm"]>) => {
    if (!session) return;
    previousFocus.current = confirm === "delete" ? moreAction.current : (document.activeElement as HTMLElement | null);
    patch(session.id, { confirm });
  };
  const resume = () => {
    if (!session) return;
    patch(session.id, { confirm: undefined });
    requestAnimationFrame(() => {
      const target = previousFocus.current;
      (target?.isConnected && editorContent.current?.contains(target) ? target : titleInput.current)?.focus({
        preventScroll: true,
      });
    });
  };
  const close = () => {
    if (!session) return;
    if (session.pending || session.unknown) {
      returnFocus.current = session.trigger;
      patch(session.id, { open: false });
    } else if (dirty) ask("close");
    else finish(session);
  };
  const intervalFor = async (value: EditorSession): Promise<AppleCalendarInterval | null> => {
    const { fields } = value;
    if (!parseDueDate(fields.startDay) || !parseDueDate(fields.endDay))
      throw new Error("Enter real dates in DD-MM-YYYY format.");
    if (!fields.allDay && (!validTime(fields.startTime) || !validTime(fields.endTime)))
      throw new Error("Enter times in HH:mm format.");
    if (fields.allDay) {
      const interval = allDayCalendarInterval(fields);
      if (!isAppleCalendarInterval(interval))
        throw new Error("Choose a valid end date on or after the start date, within one year.");
      return interval;
    }
    const knownStart = knownCalendarInstant(value, "start");
    const knownEnd = knownCalendarInstant(value, "end");
    const duration = value.endFollowsStart ? value.durationMs : undefined;
    const [start, end] = await Promise.all([
      knownStart
        ? { times: [knownStart] }
        : invoke({
            type: "resolve-wall-time",
            day: fields.startDay,
            time: fields.startTime,
            timeZone: fields.timeZone,
          }),
      duration === undefined
        ? knownEnd
          ? { times: [knownEnd] }
          : invoke({ type: "resolve-wall-time", day: fields.endDay, time: fields.endTime, timeZone: fields.timeZone })
        : undefined,
    ]);
    if (!start.times?.length || (end && !end.times?.length))
      throw new Error("That time does not exist in this timezone because the clocks change. Choose another time.");
    const startInstant = start.times.length === 1 ? start.times[0] : value.startChoice;
    const ends = end?.times ?? [];
    const endInstant =
      duration !== undefined && startInstant
        ? new Date(Date.parse(startInstant) + duration).toISOString()
        : ends.length === 1
          ? ends[0]
          : value.endChoice;
    if (!startInstant || !endInstant) {
      patch(value.id, { choices: { start: start.times, end: ends } });
      throw new Error("The clocks repeat this time. Choose the intended offset below, then save.");
    }
    if (!start.times.includes(startInstant) || (end && !ends.includes(endInstant)))
      throw new Error("The time changed. Choose its offset again.");
    const interval: AppleCalendarInterval = {
      allDay: false,
      start: startInstant,
      end: endInstant,
      timeZone: fields.timeZone,
    };
    if (!isAppleCalendarInterval(interval)) throw new Error("End must be after start, within one year.");
    return interval;
  };
  const save = async (remove = false) => {
    if (
      !calendarEnabled ||
      !preferences?.allowEditing ||
      !session ||
      (session.source && !session.detail?.canEdit) ||
      session.loading ||
      session.pending ||
      session.unknown ||
      session.permissionBlocked ||
      lock.current
    )
      return;
    const value = session;
    const editGeneration = editingGeneration.current;
    lock.current = true;
    patch(value.id, { pending: true, error: null, confirm: undefined });
    let dispatched = false;
    let timedHistory: ReturnType<typeof prepareCalendarTimedHistory>;
    try {
      await runWorkspaceMutation(async () => {
        scopeIsCurrent(value, editGeneration);
        if (value.source && (!value.detail?.canEdit || !value.detail.revision))
          throw new Error("This event is view-only.");
        if (!remove && !value.fields.title.trim()) throw new Error("Enter an event title.");
        const intervalChanged = calendarIntervalChanged(value);
        const destinationChanged = value.fields.calendarId !== value.initial.calendarId;
        const interval = remove
          ? null
          : value.detail && !intervalChanged
            ? value.detail.interval
            : await intervalFor(value);
        const currentPrefs = scopeIsCurrent(value, editGeneration);
        const destinationAllowed = writableEventCalendars(
          value.calendars,
          currentPrefs.visibleCalendarIds,
          value.detail?.reference.sourceId,
        ).some((c) => c.id === value.fields.calendarId);
        let request: AppleCalendarRequest;
        if (remove) {
          request = { type: "delete", reference: value.detail!.reference, expectedRevision: value.detail!.revision! };
        } else if (value.detail) {
          const changes: Extract<AppleCalendarRequest, { type: "update" }>["patch"] = {};
          if (value.fields.title !== value.initial.title) changes.title = value.fields.title;
          if (intervalChanged && interval) changes.interval = interval;
          if (destinationChanged) {
            if (!destinationAllowed) throw new Error("Choose an available writable calendar in the same account.");
            changes.calendarId = value.fields.calendarId;
          }
          if (!Object.keys(changes).length) {
            finish(value);
            return;
          }
          request = {
            type: "update",
            reference: value.detail.reference,
            expectedRevision: value.detail.revision!,
            patch: changes,
          };
        } else {
          if (!interval) throw new Error("Choose an event interval.");
          if (!destinationAllowed) throw new Error("Choose an available writable calendar.");
          const prepared = await invoke(
            {
              type: "prepare-create",
              input: { title: value.fields.title, calendarId: value.fields.calendarId, interval },
            },
            value.workspace,
          );
          if (!prepared.attemptId) throw new Error("Calendar did not prepare the save. No event was created.");
          patch(value.id, { attemptId: prepared.attemptId });
          scopeIsCurrent(value, editGeneration);
          request = { type: "create", attemptId: prepared.attemptId };
        }
        if (value.detail && (remove || intervalChanged || destinationChanged))
          timedHistory = prepareCalendarTimedHistory(
            value.detail,
            value.rememberedTimedInterval,
            interval,
            value.fields.calendarId,
          );
        dispatched = true;
        const result = await invoke(request, value.workspace);
        if (remove ? !result.deleted : !result.event)
          throw Object.assign(
            new Error(
              "Calendar may have saved the change, but its result could not be verified. Review it in Apple Calendar.",
            ),
            { outcome: "unknown" },
          );
        const historyConfirmed = timedHistory?.confirm(result.event);
        publishAppleCalendarMutation(value.workspace, value.source?.id, result.event);
        if (historyConfirmed === false && result.event?.allDay)
          notify("Event saved. Obim may be unable to restore its previous times.", NotificationLevel.WARNING);
        else notify(remove ? "Event deleted." : "Event saved.");
        finish(value);
      });
    } catch (cause) {
      const outcome = cause && typeof cause === "object" && "outcome" in cause ? cause.outcome : undefined;
      if (outcome === "not-written") timedHistory?.discard();
      patch(value.id, {
        error: cause instanceof Error ? cause.message : String(cause),
        unknown: dispatched && outcome !== "not-written",
      });
    } finally {
      lock.current = false;
      patch(value.id, { pending: false });
    }
  };
  const change = (edits: Partial<CalendarEventFields>, chosen?: { start?: string; end?: string }) => {
    if (!session || session.pending || session.unknown) return;
    const fields = { ...session.fields, ...edits };
    const startEdited = edits.startTime !== undefined || edits.startDay !== undefined;
    const endEdited = edits.endTime !== undefined || edits.endDay !== undefined;
    if (!startEdited && !endEdited && edits.allDay === undefined && !chosen) {
      patch(session.id, { fields });
      return;
    }
    let durationMs = session.durationMs;
    let allDaySpan = session.allDaySpan;
    let endFollowsStart = session.endFollowsStart;
    let startChoice = chosen?.start ?? (startEdited ? undefined : session.startChoice);
    let endChoice = chosen?.end ?? (endEdited ? undefined : session.endChoice);
    const previousDuration = draftDuration(
      session.fields,
      knownCalendarInstant(session, "start"),
      knownCalendarInstant(session, "end"),
    );
    if (durationMs === undefined && previousDuration > 0 && previousDuration <= MAX_CALENDAR_EVENT_MS)
      durationMs = previousDuration;
    if (
      (allDaySpan === undefined || edits.allDay === true) &&
      parseDueDate(session.fields.startDay) &&
      parseDueDate(session.fields.endDay)
    ) {
      const span = (Date.parse(session.fields.endDay) - Date.parse(session.fields.startDay)) / 86_400_000;
      if (span >= 0 && (span + 1) * 86_400_000 <= MAX_CALENDAR_EVENT_MS) allDaySpan = span;
    }
    if (edits.allDay === false) {
      if (
        parseDueDate(fields.startDay) &&
        fields.endDay === fields.startDay &&
        validTime(fields.startTime) &&
        validTime(fields.endTime) &&
        fields.endTime <= fields.startTime
      )
        fields.endDay = shiftCalendarDay(fields.startDay, 1);
      const duration = draftDuration(
        fields,
        knownCalendarInstant({ ...session, fields }, "start"),
        knownCalendarInstant({ ...session, fields }, "end"),
      );
      if (duration > 0 && duration <= MAX_CALENDAR_EVENT_MS) durationMs = duration;
      endFollowsStart = false;
    }
    if (fields.allDay) {
      if (startEdited && allDaySpan !== undefined && parseDueDate(fields.startDay))
        fields.endDay = shiftCalendarDay(fields.startDay, allDaySpan);
      if (endEdited && parseDueDate(fields.startDay) && parseDueDate(fields.endDay)) {
        const span = (Date.parse(fields.endDay) - Date.parse(fields.startDay)) / 86_400_000;
        if (span >= 0 && (span + 1) * 86_400_000 <= MAX_CALENDAR_EVENT_MS) allDaySpan = span;
      }
    } else if (startEdited || (chosen?.start && endFollowsStart)) {
      durationMs ??= defaultEventDuration;
      endFollowsStart = true;
      startChoice = chosen?.start;
      const known = knownCalendarInstant({ ...session, fields, startChoice }, "start");
      Object.assign(fields, endAfterStart(fields, durationMs, known));
      const start = draftInstant(fields, "start", known);
      endChoice = Number.isFinite(start) ? new Date(start + durationMs).toISOString() : undefined;
    } else if (endEdited || chosen) {
      endFollowsStart = false;
      const duration = draftDuration(
        fields,
        chosen?.start ?? knownCalendarInstant({ ...session, fields, startChoice }, "start"),
        chosen?.end ?? knownCalendarInstant({ ...session, fields, endChoice }, "end"),
      );
      if (duration > 0 && duration <= MAX_CALENDAR_EVENT_MS) durationMs = duration;
    }
    patch(session.id, {
      fields,
      durationMs,
      allDaySpan,
      endFollowsStart,
      startChoice,
      endChoice,
      choices: startEdited || endEdited ? undefined : session.choices,
    });
  };
  const step = (edge: "start" | "end", direction: number) => {
    if (!session) return;
    if (session.fields.allDay) {
      change({ [`${edge}Day`]: shiftCalendarDay(session.fields[`${edge}Day`], direction) });
      return;
    }
    const known = knownCalendarInstant(session, edge);
    const times = draftInstants(session.fields[`${edge}Day`], session.fields[`${edge}Time`], session.fields.timeZone);
    if (!known && times.length > 1) {
      patch(session.id, {
        choices: { start: [], end: [], [edge]: times.map((time) => new Date(time).toISOString()) },
        error: "The clocks repeat this time. Choose the intended offset before stepping.",
      });
      return;
    }
    const current = draftInstant(session.fields, edge, known);
    if (!Number.isFinite(current)) return;
    const instant = new Date(current + direction * 15 * 60_000).toISOString();
    const wall = wallFields(instant, session.fields.timeZone);
    change({ [`${edge}Day`]: wall.day, [`${edge}Time`]: wall.time }, { [edge]: instant });
  };
  const reload = () => {
    if (!session) return;
    patch(session.id, {
      id: crypto.randomUUID(),
      loading: true,
      error: null,
      unknown: false,
      deleteOnLoad: undefined,
      detail: undefined,
      confirm: undefined,
      generation: getWorkspaceTransitionGeneration(),
      workspace: getWorkspacePath(),
    });
  };
  const disabled =
    !session ||
    session.loading ||
    session.pending ||
    readOnly ||
    session.unknown ||
    session.permissionBlocked ||
    !!session.confirm;
  const calendarOptions =
    session && preferences
      ? writableEventCalendars(session.calendars, preferences.visibleCalendarIds, session.detail?.reference.sourceId)
      : [];
  const selectedCalendar = calendarOptions.find((calendar) => calendar.id === session?.fields.calendarId);
  const calendarChanged = !!session && session.fields.calendarId !== session.initial.calendarId;
  const calendarName =
    selectedCalendar?.title || (!calendarChanged && session?.source?.calendarName) || "Choose a calendar";
  const calendarColor = selectedCalendar?.color ?? (!calendarChanged ? session?.source?.color : undefined);
  const invalidDate = Boolean(
    session && (!parseDueDate(session.fields.startDay) || !parseDueDate(session.fields.endDay)),
  );
  const invalidTime = Boolean(session && (!validTime(session.fields.startTime) || !validTime(session.fields.endTime)));
  const showValidationError = invalidDate || (invalidTime && !session?.fields.allDay);
  const validationError = invalidDate
    ? "Enter real dates in DD-MM-YYYY format."
    : invalidTime
      ? "Enter times in HH:mm format."
      : null;
  const offsetLabel = (instant: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: session!.fields.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "longOffset",
    }).format(new Date(instant));

  return (
    <>
      <Popover
        modal={false}
        open={editorOpen}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <PopoverAnchor virtualRef={{ current: anchor }} />
        <PopoverContent
          ref={editorContent}
          id={cardId}
          data-calendar-event-card
          side={window.innerWidth < 620 ? "bottom" : "left"}
          align="start"
          sideOffset={2}
          collisionPadding={8}
          size="auto"
          padding="none"
          className="calendar-event-editor"
          aria-labelledby={titleId}
          aria-describedby={session?.source?.location ? descriptionId : undefined}
          tabIndex={-1}
          onInteractOutside={(event) => {
            const target = event.target instanceof Element ? event.target : null;
            const eventRow = target?.closest(".daily-note-event-row > button");
            const calendarMenu = target?.closest('[data-context-menu-key^="calendar-event:"]');
            if (eventRow || calendarMenu) {
              event.preventDefault();
              return;
            }
            if (session?.confirm) {
              event.preventDefault();
            } else if (dirty && !session?.pending && !session?.unknown) {
              event.preventDefault();
              close();
            } else dismissedOutside.current = true;
          }}
          onEscapeKeyDown={(event) => {
            if (store.get(contextMenuRequestAtom)?.key.startsWith("calendar-event:")) {
              event.preventDefault();
              return;
            }
            if (session?.confirm) {
              event.preventDefault();
              resume();
            }
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (detailsView) cancelAction.current?.focus({ preventScroll: true });
            else if (session?.loading) editorContent.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (!calendarEnabled || store.get(editorAtom)?.open || store.get(recoveryOpenAtom)) return;
            if (dismissedOutside.current) {
              dismissedOutside.current = false;
              return;
            }
            const target = returnFocus.current?.isConnected
              ? returnFocus.current
              : document.querySelector<HTMLElement>(".daily-notes-widget-inspector .rdp-selected .rdp-day_button");
            target?.focus();
          }}
          onKeyDown={(event) => {
            if (event.defaultPrevented) return;
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (!disabled && dirty && !showValidationError) void save();
            }
          }}
        >
          <div className="event-card-scroll">
            <h2 id={titleId} className="sr-only">
              {session?.source ? "Event details" : "New event"}
            </h2>
            {session && (
              <>
                {detailsView ? (
                  <div className="event-card-details">
                    <h3 className="event-card-readonly-title">{session.fields.title || "Untitled event"}</h3>
                    {session.source?.location && (
                      <p className="event-card-location" id={descriptionId}>
                        {session.source.location}
                      </p>
                    )}
                    <p className="event-card-calendar-name">
                      {session.source?.color && (
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: session.source.color }}
                        />
                      )}
                      {session.source?.calendarName || calendarName}
                    </p>
                    {session.fields.allDay && <p className="event-card-all-day">All day</p>}
                    <dl className="event-card-details-range">
                      {(["start", "end"] as const).map((edge) => (
                        <div key={edge}>
                          <dt>{edge === "start" ? "Starts" : "Ends"}</dt>
                          <dd>
                            <time
                              dateTime={session.fields.allDay ? session.fields[`${edge}Day`] : session.source?.[edge]}
                            >
                              {formatDueDate(session.fields[`${edge}Day`])}
                              {!session.fields.allDay && ` · ${session.fields[`${edge}Time`]}`}
                            </time>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                ) : (
                  <fieldset disabled={disabled} inert={!!session.confirm}>
                    <div className="event-card-title">
                      <Input
                        density="compact"
                        className="flex-1"
                        aria-label="Event title"
                        ref={titleInput}
                        placeholder="Event title"
                        type="text"
                        autoComplete="off"
                        required
                        maxLength={16384}
                        disabled={disabled}
                        value={session.fields.title}
                        onChange={(event) => change({ title: event.target.value })}
                      />
                      {session.source && (
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <Button
                              ref={moreAction}
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label="More event actions"
                              aria-hidden={readOnly || undefined}
                              disabled={disabled || session.permissionBlocked}
                              className={readOnly ? "invisible" : undefined}
                            >
                              <IconEllipsisSm />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            align="end"
                            onCloseAutoFocus={(event) => {
                              if (session.confirm) event.preventDefault();
                            }}
                          >
                            <DropdownMenuItem variant="destructive" onSelect={() => ask("delete")}>
                              <IconTrash />
                              Delete event…
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                    {session.source?.location && (
                      <p className="event-card-location" id={descriptionId}>
                        {session.source.location}
                      </p>
                    )}
                    <div className="event-card-meta">
                      <div className="event-card-calendar">
                        <span aria-hidden="true">Calendar</span>
                        <DropdownMenu modal={false}>
                          <DropdownMenuTrigger asChild>
                            <SettingsDropdownButton
                              aria-label={`Calendar: ${calendarName}`}
                              title={calendarName}
                              disabled={
                                disabled ||
                                session.permissionBlocked ||
                                !calendarOptions.some((calendar) => calendar.id !== session.fields.calendarId)
                              }
                            >
                              <span className="flex min-w-0 items-center gap-1.5">
                                {calendarColor && (
                                  <span
                                    aria-hidden="true"
                                    className="size-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: calendarColor }}
                                  />
                                )}
                                <span className="truncate">{calendarName}</span>
                              </span>
                            </SettingsDropdownButton>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="settings-dropdown-menu">
                            <DropdownMenuRadioGroup
                              value={session.fields.calendarId}
                              onValueChange={(calendarId) =>
                                patch(session.id, { fields: { ...session.fields, calendarId } })
                              }
                            >
                              {calendarOptions.map((calendar) => (
                                <DropdownMenuRadioItem key={calendar.id} value={calendar.id} indicator="check">
                                  <span
                                    className="size-1.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: calendar.color }}
                                  />
                                  <span className="min-w-0">
                                    {calendar.title} · {calendar.sourceTitle}
                                  </span>
                                </DropdownMenuRadioItem>
                              ))}
                            </DropdownMenuRadioGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      <Label className="text-ui-control shrink-0 font-normal text-muted-foreground">
                        All day
                        <Switch
                          density="compact"
                          aria-label="All day"
                          checked={session.fields.allDay}
                          disabled={disabled || session.permissionBlocked}
                          onCheckedChange={(allDay) => change({ allDay })}
                        />
                      </Label>
                    </div>
                    <div className="event-card-track">
                      {(["start", "end"] as const).map((edge) => {
                        const label = edge === "start" ? "Start" : "End";
                        const validEndpoint =
                          parseDueDate(session.fields[`${edge}Day`]) &&
                          (session.fields.allDay || validTime(session.fields[`${edge}Time`]));
                        return (
                          <div key={edge} className="event-card-stop">
                            <span className="event-card-range-label">{edge === "start" ? "Starts" : "Ends"}</span>
                            <div className="event-card-range">
                              <DateInput
                                label={label + " date"}
                                value={session.fields[`${edge}Day`]}
                                disabled={disabled}
                                required
                                onChange={(value) => change({ [`${edge}Day`]: value })}
                                aria-describedby={invalidDate ? validationId : undefined}
                              />
                              <div className="event-card-time" hidden={session.fields.allDay}>
                                <TimeInput
                                  label={label + " time"}
                                  value={session.fields[`${edge}Time`]}
                                  disabled={disabled || session.fields.allDay}
                                  required={!session.fields.allDay}
                                  pickerContainerRef={editorContent}
                                  onChange={(value) => change({ [`${edge}Time`]: value })}
                                  aria-describedby={invalidTime && !session.fields.allDay ? validationId : undefined}
                                />
                              </div>
                              <div
                                className="event-card-steps"
                                role="group"
                                aria-label={`${label} ${session.fields.allDay ? "day" : "time"} steps`}
                              >
                                {([-1, 1] as const).map((direction) => (
                                  <Button
                                    key={direction}
                                    type="button"
                                    variant="ghost"
                                    size="xs"
                                    disabled={disabled || !validEndpoint}
                                    aria-label={`${label} ${direction < 0 ? "earlier" : "later"} by ${session.fields.allDay ? "1 day" : "15 minutes"}`}
                                    onClick={() => step(edge, direction)}
                                  >
                                    {direction < 0 ? "−" : "+"}
                                    {session.fields.allDay ? "1d" : "15m"}
                                  </Button>
                                ))}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </fieldset>
                )}
                {session.fields.timeZone !== Intl.DateTimeFormat().resolvedOptions().timeZone && (
                  <p className="text-ui-meta text-muted-foreground">Times in {session.fields.timeZone}</p>
                )}
                {session.choices &&
                  (["start", "end"] as const).map(
                    (edge) =>
                      session.choices![edge].length > 1 && (
                        <div key={edge} className="grid gap-0.5 text-ui-meta text-muted-foreground">
                          {edge === "start" ? "Start offset" : "End offset"}
                          <DropdownMenu modal={false}>
                            <DropdownMenuTrigger asChild>
                              <SettingsDropdownButton
                                disabled={disabled || session.fields.allDay}
                                aria-label={`${edge === "start" ? "Start offset" : "End offset"}: ${session[edge === "start" ? "startChoice" : "endChoice"] ? offsetLabel(session[edge === "start" ? "startChoice" : "endChoice"]!) : "Choose an offset"}`}
                              >
                                {session[edge === "start" ? "startChoice" : "endChoice"]
                                  ? offsetLabel(session[edge === "start" ? "startChoice" : "endChoice"]!)
                                  : "Choose an offset"}
                              </SettingsDropdownButton>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="start" className="settings-dropdown-menu">
                              <DropdownMenuRadioGroup
                                value={session[edge === "start" ? "startChoice" : "endChoice"] ?? ""}
                                onValueChange={(value) => change({}, { [edge]: value })}
                              >
                                {session.choices![edge].map((instant) => (
                                  <DropdownMenuRadioItem key={instant} value={instant}>
                                    {offsetLabel(instant)}
                                  </DropdownMenuRadioItem>
                                ))}
                              </DropdownMenuRadioGroup>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      ),
                  )}
              </>
            )}
            <div className="event-card-feedback" role="status">
              {session?.confirm ? (
                session.confirm === "delete" ? (
                  `Delete “${session.detail?.event.title || "Untitled event"}” from ${session.detail?.event.calendarName} on ${session.initial.startDay}?`
                ) : (
                  "Discard your unsaved changes?"
                )
              ) : session?.loading ? (
                "Loading calendar…"
              ) : !preferences?.allowEditing ? (
                dirty ? (
                  "Editing is off in Settings → Integrations. Your draft is kept here."
                ) : (
                  "Editing is off in Settings → Integrations."
                )
              ) : knownReadOnly ? (
                session?.detail?.readOnlyReason || "View only"
              ) : !session?.source && !selectedCalendar ? (
                calendarOptions.length ? (
                  "Choose a calendar for this event."
                ) : (
                  "Choose a visible writable calendar in Settings → Integrations."
                )
              ) : showValidationError ? (
                <span id={validationId} className="text-destructive">
                  {validationError}
                </span>
              ) : null}
            </div>
            {session?.error && (
              <p role="alert" className="text-ui-control">
                {session.error}
              </p>
            )}
            {session?.unknown && (
              <p className="text-ui-control">
                The change may already be saved. Review Apple Calendar before taking another action. Creating again
                could duplicate the event.
              </p>
            )}
            {session?.confirm ? (
              <footer>
                <Button size="sm" ref={keepAction} variant="ghost" onClick={resume}>
                  Keep editing
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={
                    session.pending || ((session.permissionBlocked || readOnly) && session.confirm === "delete")
                  }
                  onClick={() =>
                    session.confirm === "delete"
                      ? void save(true)
                      : session.confirm === "reload"
                        ? reload()
                        : finish(session)
                  }
                >
                  {session.confirm === "delete"
                    ? "Delete event"
                    : session.confirm === "reload"
                      ? "Discard and reload"
                      : "Discard changes"}
                </Button>
              </footer>
            ) : (
              <footer>
                {session?.source && session.error && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={session.pending}
                    onClick={() => (dirty ? ask("reload") : reload())}
                  >
                    {session.detail ? "Reload current event" : "Retry loading event details"}
                  </Button>
                )}
                {session?.permissionBlocked && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      const id = session.id;
                      const permission = permissionSequence.current;
                      void invoke({ type: "calendars" })
                        .then((result) => {
                          if (permission !== permissionSequence.current) return;
                          if (!result.calendars) throw new Error("Calendar returned no calendar list.");
                          patch(id, { permissionBlocked: false, error: null, calendars: result.calendars });
                        })
                        .catch((cause) => {
                          if (permission === permissionSequence.current)
                            patch(id, { error: cause instanceof Error ? cause.message : String(cause) });
                        });
                    }}
                  >
                    Recheck access
                  </Button>
                )}
                {session?.unknown && session.attemptId && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setRecoveryOpen(true);
                      patch(session.id, { open: false });
                    }}
                  >
                    Review unfinished save
                  </Button>
                )}
                {session && (
                  <Button size="sm" variant="ghost" ref={cancelAction} onClick={close}>
                    {session.pending || session.unknown ? "Hide" : readOnly && !dirty ? "Close" : "Cancel"}
                  </Button>
                )}
                {session?.source && (knownReadOnly || (session.detail && readOnly)) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void invoke({ type: "open-calendar" }).catch((cause: Error) =>
                        patch(session.id, { error: cause.message }),
                      )
                    }
                  >
                    Open Apple Calendar
                  </Button>
                )}
                {preferences?.allowEditing &&
                  !knownReadOnly &&
                  (!session?.source || session.loading || session.detail?.canEdit) && (
                    <Button
                      size="sm"
                      aria-label={session?.pending ? "Saving…" : "Save event"}
                      disabled={
                        disabled ||
                        !dirty ||
                        showValidationError ||
                        session?.permissionBlocked ||
                        ((!session?.source || calendarChanged) && !selectedCalendar)
                      }
                      onClick={() => void save()}
                    >
                      {session?.pending ? "Saving…" : "Save"}
                    </Button>
                  )}
              </footer>
            )}
          </div>
          <PopoverArrow
            asChild
            width={12}
            height={6}
            data-calendar-event-arrow
            data-visible={editorOpen && visibleOrigin === session?.trigger ? "true" : "false"}
            aria-hidden="true"
          >
            <svg viewBox="0 0 12 6">
              <path d="M-1 -1 L6 6 L13 -1" />
            </svg>
          </PopoverArrow>
        </PopoverContent>
      </Popover>
      <Dialog open={calendarEnabled === true && recoveryOpen} onOpenChange={setRecoveryOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Unfinished event saves</DialogTitle>
            <DialogDescription>
              Review these events in Apple Calendar before marking them reviewed. This never creates or deletes an
              event.
            </DialogDescription>
          </DialogHeader>
          {!recovery.attempts.length && <p>No unfinished event saves.</p>}
          {recovery.attempts.map((attempt) => (
            <div key={attempt.attemptId} className="grid gap-2 border-b border-[var(--border-subtle)] pb-3">
              <p>{attempt.input.title}</p>
              <p className="text-ui-meta text-muted-foreground">
                {attempt.input.interval.allDay
                  ? attempt.input.interval.startDay
                  : new Date(attempt.input.interval.start).toLocaleString()}{" "}
                ·{" "}
                {attempt.state === "prepared"
                  ? "Prepared; not sent"
                  : attempt.state === "succeeded"
                    ? "Saved"
                    : "Outcome unknown"}
              </p>
              <Button
                variant="ghost"
                disabled={recovery.pending}
                onClick={() => {
                  setRecovery((current) => ({ ...current, pending: true, error: null }));
                  void window.api
                    .appleCalendar({ type: "resolve-create", attemptId: attempt.attemptId })
                    .then((result) => {
                      if (!isAppleCalendarResponse(result) || !result.success)
                        throw new Error(!result.success ? result.error : "Invalid recovery response.");
                      const current = store.get(editorAtom);
                      if (current?.attemptId === attempt.attemptId) finish(current);
                      return loadRecovery();
                    })
                    .catch((error) => setRecovery((current) => ({ ...current, pending: false, error: String(error) })));
                }}
              >
                I reviewed this save
              </Button>
            </div>
          ))}
          {recovery.error && <p role="alert">{recovery.error}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
};
