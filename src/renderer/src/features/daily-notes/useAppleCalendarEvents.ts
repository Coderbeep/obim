import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getWorkspacePath } from "@renderer/config";
import {
  isAppleCalendarChangeEvent,
  isAppleCalendarResponse,
  type AppleCalendarEvent,
  type AppleCalendarPermission,
  type AppleCalendarRequest,
  type AppleCalendarResponse,
} from "@shared/apple-calendar";
import { calendarEventRanges, calendarEventsByDate } from "./calendarEvents";

type RefreshListener = (error?: string) => Promise<void>;
const listeners = new Set<RefreshListener>();
const pending = new Map<string, Promise<AppleCalendarResponse>>();
let watchers = 0;
let unwatch: (() => void) | undefined;
let changeTimer: ReturnType<typeof setTimeout> | undefined;

const request = (input: AppleCalendarRequest): Promise<AppleCalendarResponse> => {
  const key = JSON.stringify(input);
  const existing = pending.get(key);
  if (existing) return existing;
  const result = window.api.appleCalendar(input).then((response: unknown) => {
    if (!isAppleCalendarResponse(response)) throw new Error("Apple Calendar returned an invalid response.");
    return response;
  });
  pending.set(key, result);
  const clear = () => {
    if (pending.get(key) === result) pending.delete(key);
  };
  void result.then(clear, clear);
  return result;
};

const refreshAll = async () => {
  pending.clear();
  await Promise.all([...listeners].map((listener) => listener()));
};

export const calendarCatalog = async () => {
  const result = await request({ type: "calendars" });
  if (!result.success) throw new Error(result.error);
  if (result.status === "authorized" && !result.calendars) throw new Error("Could not load the calendar list.");
  return result;
};

export const calendarAccess = async (type: "status" | "connect" | "open-settings") => {
  if (!window.api?.appleCalendar) return "unsupported";
  const result = await request({ type });
  if (!result.success) throw new Error(result.error);
  // EventKit can decline to show a prompt and leave the permission unchanged.
  // Report that before a refresh replaces the action with another passive status check.
  if (type === "connect" && (result.status === "notDetermined" || result.status === "writeOnly")) {
    throw new Error(
      "macOS didn't grant full access. Check System Settings → Privacy & Security → Calendars. If Obim isn't listed, quit and reopen it, then try connecting again.",
    );
  }
  if (type !== "status") await refreshAll();
  return result.status;
};
const onFocus = () => {
  if (watchers) void window.api.setAppleCalendarWatching(true).catch(reportWatchError);
  void refreshAll();
};
const reportWatchError = (cause: unknown) => {
  const error = cause instanceof Error ? cause.message : String(cause);
  for (const listener of listeners) void listener(error);
};

const subscribe = (listener: RefreshListener) => {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener("focus", onFocus);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener("focus", onFocus);
      pending.clear();
    }
  };
};

const watch = () => {
  watchers += 1;
  if (watchers === 1) {
    unwatch = window.api.onAppleCalendarChanged((event: unknown) => {
      if (!isAppleCalendarChangeEvent(event)) {
        reportWatchError(new Error("Apple Calendar returned an invalid change notification."));
      } else if (event.type === "error") reportWatchError(new Error(event.error));
      else if (event.type === "changed" || event.type === "ready") {
        clearTimeout(changeTimer);
        changeTimer = setTimeout(() => void refreshAll(), 250);
      }
    });
    void window.api.setAppleCalendarWatching(true).catch(reportWatchError);
  }
  return () => {
    watchers -= 1;
    if (!watchers) {
      clearTimeout(changeTimer);
      unwatch?.();
      unwatch = undefined;
      void window.api.setAppleCalendarWatching(false).catch(() => {});
    }
  };
};

interface CalendarState {
  key: string;
  workspace: string;
  ranges: ReturnType<typeof calendarEventRanges>;
  status: AppleCalendarPermission | "loading" | "error";
  eventsByDate: ReadonlyMap<string, AppleCalendarEvent[]>;
  isRefreshing: boolean;
  error: string | null;
}

const emptyEvents: ReadonlyMap<string, AppleCalendarEvent[]> = new Map();
// Retain one successful view while inspector hosts change; EventKit remains authoritative.
let lastSnapshot: CalendarState | undefined;
type MutationListener = (workspace: string, removedId?: string, event?: AppleCalendarEvent) => void;
const mutationListeners = new Set<MutationListener>();
const patchSnapshot = (state: CalendarState, workspace: string, removedId?: string, event?: AppleCalendarEvent) => {
  if (state.workspace !== workspace || state.status !== "authorized") return state;
  const events = [...new Map([...state.eventsByDate.values()].flat().map((item) => [item.id, item])).values()].filter(
    (item) => item.id !== removedId && item.id !== event?.id,
  );
  if (event) events.push(event);
  return { ...state, eventsByDate: calendarEventsByDate(events, state.ranges), isRefreshing: false, error: null };
};
export const publishAppleCalendarMutation: MutationListener = (workspace, removedId, event) => {
  if (lastSnapshot) lastSnapshot = patchSnapshot(lastSnapshot, workspace, removedId, event);
  for (const listener of mutationListeners) listener(workspace, removedId, event);
  void refreshAll();
};
const permissionListeners = new Set<(permission: AppleCalendarPermission) => void>();
export const subscribeAppleCalendarPermission = (listener: (permission: AppleCalendarPermission) => void) => {
  permissionListeners.add(listener);
  return () => {
    permissionListeners.delete(listener);
  };
};
export const clearAppleCalendarEventCache = () => {
  lastSnapshot = undefined;
  pending.clear();
};
export const clearAppleCalendarSnapshots = (permission: AppleCalendarPermission) => {
  clearAppleCalendarEventCache();
  for (const listener of permissionListeners) listener(permission);
};
const emptyState = (
  key: string,
  workspace: string,
  ranges: ReturnType<typeof calendarEventRanges>,
  status: CalendarState["status"] = "loading",
): CalendarState => ({ key, workspace, ranges, status, eventsByDate: emptyEvents, isRefreshing: false, error: null });
const initialState = (key: string, workspace: string, ranges: ReturnType<typeof calendarEventRanges>): CalendarState =>
  lastSnapshot?.key === key ? lastSnapshot : emptyState(key, workspace, ranges);

export const useAppleCalendarEvents = ({
  enabled,
  integrationEnabled = true,
  calendarIds,
  month,
  selectedDate,
}: {
  enabled: boolean;
  integrationEnabled?: boolean;
  calendarIds?: string[] | null;
  month: Date;
  selectedDate: Date;
}) => {
  const [documentVisible, setDocumentVisible] = useState(() => document.visibilityState !== "hidden");
  useEffect(() => {
    const update = () => setDocumentVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const available = typeof window.api?.appleCalendar === "function";
  const active = integrationEnabled && enabled && documentVisible && available;
  const workspace = getWorkspacePath();
  const rangesKey = JSON.stringify(calendarEventRanges(month, selectedDate, calendarIds));
  const ranges = useMemo(() => JSON.parse(rangesKey) as ReturnType<typeof calendarEventRanges>, [rangesKey]);
  const key = `${workspace}\n${rangesKey}`;
  const sequence = useRef(0);
  const [state, setState] = useState<CalendarState>(() => initialState(key, workspace, ranges));

  useEffect(() => {
    if (!integrationEnabled) return;
    const listener: MutationListener = (origin, removedId, event) => {
      if (origin !== workspace) return;
      sequence.current += 1;
      setState((previous) => patchSnapshot(previous, origin, removedId, event));
    };
    mutationListeners.add(listener);
    return () => {
      mutationListeners.delete(listener);
    };
  }, [integrationEnabled, workspace]);

  useEffect(() => {
    if (!integrationEnabled) return;
    const listener = (permission: AppleCalendarPermission) => {
      sequence.current += 1;
      setState({
        key,
        workspace,
        ranges,
        status: permission,
        eventsByDate: emptyEvents,
        isRefreshing: false,
        error: null,
      });
    };
    return subscribeAppleCalendarPermission(listener);
  }, [integrationEnabled, key, ranges, workspace]);

  const load = useCallback(
    async (watchError?: string) => {
      if (!active) return;
      if (watchError) {
        setState((previous) => ({ ...previous, error: watchError }));
        return;
      }
      const current = ++sequence.current;
      const isCurrent = () => current === sequence.current && workspace === getWorkspacePath();
      setState((previous) => ({ ...previous, isRefreshing: true, error: null }));
      try {
        const status = await request({ type: "status" });
        if (!isCurrent()) return;
        if (!status.success) throw new Error(status.error);
        const events: AppleCalendarEvent[] = [];
        let permission = status.status;
        if (permission === "authorized") {
          const responses = await Promise.allSettled(ranges.map((range) => request({ type: "events", ...range })));
          // A denied range takes precedence over a transport failure in another range.
          for (const response of responses) {
            if (response.status === "fulfilled" && response.value.success && response.value.status !== "authorized")
              permission = response.value.status;
          }
          if (permission === "authorized")
            for (const response of responses) {
              if (response.status === "rejected") throw response.reason;
              if (!response.value.success) throw new Error(response.value.error);
              if (!response.value.events) throw new Error("Apple Calendar returned no event list.");
              events.push(...response.value.events);
            }
        }
        if (isCurrent()) {
          if (permission !== "authorized") {
            clearAppleCalendarSnapshots(permission);
            return;
          }
          const next: CalendarState = {
            key,
            workspace,
            ranges,
            status: permission,
            eventsByDate: calendarEventsByDate(events, ranges),
            isRefreshing: false,
            error: null,
          };
          lastSnapshot = next;
          setState(next);
        }
      } catch (cause) {
        if (isCurrent())
          setState((previous) => ({
            ...previous,
            key,
            status: previous.key === key && previous.status === "authorized" ? "authorized" : "error",
            eventsByDate: previous.key === key ? previous.eventsByDate : emptyEvents,
            isRefreshing: false,
            error: cause instanceof Error ? cause.message : String(cause),
          }));
      }
    },
    [active, key, ranges, workspace],
  );

  useEffect(() => {
    if (!integrationEnabled) {
      clearAppleCalendarEventCache();
      setState(emptyState(key, workspace, ranges));
      return;
    }
    if (!available) {
      lastSnapshot = undefined;
      setState(emptyState(key, workspace, ranges, "unsupported"));
      return;
    }
    if (!active) return;
    setState((previous) => (previous.key === key ? previous : initialState(key, workspace, ranges)));
    const unsubscribe = subscribe(load);
    void load();
    return () => {
      sequence.current += 1;
      unsubscribe();
    };
  }, [active, available, integrationEnabled, key, load, ranges, workspace]);

  useEffect(() => {
    if (active && state.key === key && state.status === "authorized") return watch();
    return;
  }, [active, key, state.key, state.status]);

  const act = useCallback(
    async (type: "connect" | "open-settings") => {
      if (!active) return;
      const current = sequence.current;
      setState((previous) => ({ ...previous, isRefreshing: true, error: null }));
      try {
        await calendarAccess(type);
      } catch (cause) {
        if (current === sequence.current)
          setState((previous) => ({
            ...previous,
            isRefreshing: false,
            error: cause instanceof Error ? cause.message : String(cause),
          }));
      }
    },
    [active],
  );
  const connect = useCallback(() => act("connect"), [act]);
  const openSettings = useCallback(() => act("open-settings"), [act]);
  const refresh = useCallback(async () => {
    if (active) {
      if (watchers) void window.api.setAppleCalendarWatching(true).catch(reportWatchError);
      await refreshAll();
    }
  }, [active]);
  const current = !integrationEnabled
    ? emptyState(key, workspace, ranges)
    : !available
      ? emptyState(key, workspace, ranges, "unsupported")
      : state.key === key
        ? state
        : initialState(key, workspace, ranges);
  return { ...current, connect, refresh, openSettings };
};
