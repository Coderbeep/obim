import * as Tooltip from "@radix-ui/react-tooltip";
import { useAtomValue, useStore } from "jotai";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactElement } from "react";

import { addMonths, differenceInCalendarMonths, format, isSameDay } from "date-fns";
import { MonthCaption, useDayPicker, type DayButtonProps, type MonthCaptionProps } from "react-day-picker";
import { parseDueDate, toDateInputValue } from "@renderer/shared/date";
import { useTaskBoardWorkspace } from "@renderer/features/task-board/taskBoardWorkspace";
import { type TaskBoardTask } from "@renderer/features/task-board/taskBoardModel";

import { getWorkspacePath } from "@renderer/config";
import { Calendar, CalendarDayButton } from "@renderer/shared/ui/calendar";
import { Button } from "@renderer/shared/ui/button";
import { Empty, EmptyDescription } from "@renderer/shared/ui/empty";
import { popoverContentVariants } from "@renderer/shared/ui/popover";
import { cn } from "@renderer/shared/classNames";
import { useWidgetVisibility } from "@renderer/features/workspace/WidgetVisibility";
import { IconChevronSm, IconPlus, IconTrash } from "@pierre/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { CalendarTaskRow, useCalendarTaskActions } from "./CalendarTaskActions";
import { useCalendarEventEditor } from "./CalendarEventEditor";
import { useLocalDay } from "@renderer/shared/useLocalDay";
import {
  appleCalendarEnabledAtom,
  appleCalendarPreferencesAtom,
  inspectorCalendarViewAtom,
} from "@renderer/store/calendarStore";
import { IconCalendar } from "@renderer/shared/icons/IconCalendar";
import { openContextMenuAtom } from "@renderer/store/contextMenuStore";
import { getWorkspaceTransitionGeneration } from "@renderer/store/workspaceTransitionStore";
import { integrationsSettingsOpenRequestAtom } from "@renderer/store/appSessionStore";
import { workspaceFilesAtom } from "@renderer/store/fileExplorerStore";
import { currentWorkspaceItemAtom } from "@renderer/store/workspaceResourceStore";
import type { AppleCalendarEvent } from "@shared/apple-calendar";
import { isDailyNoteDayWorkspaceItem, isFileWorkspaceItem } from "@shared/workspace";

import { dailyNoteDateFromPath, dailyNoteFilename } from "./dailyNotes";
import { useDailyNoteOpen } from "./useDailyNoteOpen";
import { dailyNoteDirectoryAtom } from "@renderer/store/dailyNoteDirectoryStore";
import { eventTimeLabel } from "./calendarEvents";
import { useAppleCalendarEvents } from "./useAppleCalendarEvents";

const CalendarTasksContext = createContext<ReadonlyMap<string, TaskBoardTask[]>>(new Map());
const emptyEventsByDate: ReadonlyMap<string, AppleCalendarEvent[]> = new Map();
const CalendarEventsContext = createContext<{
  eventsByDate: ReadonlyMap<string, AppleCalendarEvent[]>;
  openNote?: (date: Date) => void;
  goToToday?: () => void;
}>({ eventsByDate: emptyEventsByDate });

function EventLocationTooltip({ location, children }: { location: string; children: ReactElement }) {
  const text = location.trim();
  if (!text) return children;

  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          aria-label={`Location: ${text}`}
          side="top"
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            popoverContentVariants({ size: "auto", padding: "none" }),
            "max-w-[min(20rem,calc(100vw-1rem))] px-2 py-1 text-ui-meta whitespace-pre-line [overflow-wrap:anywhere]",
          )}
        >
          {text}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function AgendaMonthCaption({ children, ...props }: MonthCaptionProps) {
  const { previousMonth, nextMonth, goToMonth } = useDayPicker();
  const { goToToday } = useContext(CalendarEventsContext);
  return (
    <MonthCaption {...props}>
      {children}
      <nav className="daily-note-month-nav" aria-label="Browse calendar">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Previous month"
          disabled={!previousMonth}
          onClick={() => previousMonth && goToMonth(previousMonth)}
        >
          <IconChevronSm aria-hidden="true" className="rotate-90" />
        </Button>
        <Button type="button" variant="ghost" size="xs" disabled={!goToToday} onClick={goToToday}>
          Today
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Next month"
          disabled={!nextMonth}
          onClick={() => nextMonth && goToMonth(nextMonth)}
        >
          <IconChevronSm aria-hidden="true" className="-rotate-90" />
        </Button>
      </nav>
    </MonthCaption>
  );
}

function TaskDayButton(props: DayButtonProps) {
  const tasks = useContext(CalendarTasksContext).get(toDateInputValue(props.day.date)) ?? [];
  const { eventsByDate, openNote } = useContext(CalendarEventsContext);
  const events = eventsByDate.get(toDateInputValue(props.day.date)) ?? [];
  const calendars = [...new Map(events.map((event) => [event.calendarId, event])).values()];
  const eventSummary = events.length
    ? `${events.length} ${events.length === 1 ? "event" : "events"}, ${calendars.map((event) => event.calendarName).join(", ")}`
    : "";
  const summary = tasks.length ? `${tasks.length} open ${tasks.length === 1 ? "task" : "tasks"} due` : "";
  const note = props.modifiers.hasDailyNote ? "Daily note exists" : "";
  return (
    <CalendarDayButton
      {...props}
      className={cn("daily-note-day-button", props.className)}
      aria-label={[props["aria-label"], note, summary, eventSummary].filter(Boolean).join(", ")}
      aria-keyshortcuts={openNote ? "Alt+Enter" : undefined}
      title={[
        note,
        summary,
        ...tasks.map((task) => task.title),
        eventSummary,
        openNote ? "Double-click or Option/Alt+Enter to open daily note." : "",
      ]
        .filter(Boolean)
        .join("\n")}
      onDoubleClick={(event) => {
        props.onDoubleClick?.(event);
        if (!event.defaultPrevented && !props.disabled) openNote?.(props.day.date);
      }}
      onKeyDown={(event) => {
        props.onKeyDown?.(event);
        if (openNote && event.altKey && event.key === "Enter" && !props.disabled) {
          event.preventDefault();
          event.stopPropagation();
          openNote(props.day.date);
        }
      }}
    >
      {props.children}
      <span className="daily-note-day-indicators" aria-hidden="true">
        {props.modifiers.hasDailyNote && <span className="daily-note-dot" />}
        {calendars.slice(0, props.modifiers.hasDailyNote && tasks.length > 9 ? 1 : 2).map((event) => (
          <span
            key={event.calendarId}
            className="daily-note-dot daily-note-event-dot"
            style={{ backgroundColor: event.color }}
          />
        ))}
        {tasks.length > 0 && <span className="daily-note-task-count">{tasks.length > 9 ? "9+" : tasks.length}</span>}
      </span>
    </CalendarDayButton>
  );
}

export const DailyNotesCalendar = ({
  initialMonth,
  selectedDate: initialSelection,
}: {
  initialMonth?: Date;
  selectedDate?: Date;
}) => {
  const store = useStore();
  const visible = useWidgetVisibility();
  const taskActions = useCalendarTaskActions();
  const eventEditor = useCalendarEventEditor();
  const workspacePath = getWorkspacePath();
  const today = useLocalDay();
  const { discoveredTasks, error: taskError, isLoading: tasksLoading } = useTaskBoardWorkspace();
  const view = useAtomValue(inspectorCalendarViewAtom);
  const chosenDay = view?.workspacePath === workspacePath ? view.selectedDate : null;
  const tasksByDate = useMemo(() => {
    const grouped = new Map<string, TaskBoardTask[]>();
    for (const task of discoveredTasks) {
      if (task.status !== "open" || !parseDueDate(task.dueDate)) continue;
      const key = task.dueDate!;
      grouped.set(key, [...(grouped.get(key) ?? []), task]);
    }
    for (const tasks of grouped.values()) tasks.sort((a, b) => a.title.localeCompare(b.title));
    return grouped;
  }, [discoveredTasks]);
  const files = useAtomValue(workspaceFilesAtom);
  const currentItem = useAtomValue(currentWorkspaceItemAtom);
  const openDailyNote = useDailyNoteOpen();
  const directory = useAtomValue(dailyNoteDirectoryAtom);
  const [openingDateKey, setOpeningDateKey] = useState<string | null>(null);
  const pendingDateKeyRef = useRef<string | null>(null);

  const markedDates = useMemo(
    () =>
      directory === null
        ? []
        : files.flatMap((file) => {
            const date = dailyNoteDateFromPath(file.relativePath, directory);
            return date ? [date] : [];
          }),
    [directory, files],
  );
  const noteDate = useMemo(() => {
    if (isDailyNoteDayWorkspaceItem(currentItem)) return new Date(`${currentItem.date}T12:00:00`);
    if (directory === null || !currentItem || !isFileWorkspaceItem(currentItem)) return undefined;
    return dailyNoteDateFromPath(currentItem.file.relativePath, directory) ?? undefined;
  }, [currentItem, directory]);

  const selectedDate = chosenDay ?? initialSelection ?? noteDate ?? initialMonth ?? today;
  useEffect(() => {
    if (!chosenDay && directory !== null)
      store.set(inspectorCalendarViewAtom, { workspacePath, selectedDate });
  }, [chosenDay, directory, store, selectedDate, workspacePath]);

  const openDate = async (date: Date, createIfMissing = false) => {
    const dateKey = dailyNoteFilename(date);
    if (pendingDateKeyRef.current !== null) return;
    pendingDateKeyRef.current = dateKey;
    setOpeningDateKey(dateKey);
    try {
      await openDailyNote(date, directory ?? undefined, createIfMissing ? { createIfMissing: true } : undefined);
    } finally {
      pendingDateKeyRef.current = null;
      setOpeningDateKey(null);
    }
  };

  const selectDay = (date: Date) => store.set(inspectorCalendarViewAtom, { workspacePath, selectedDate: date });
  const hasNote = markedDates.some((date) => isSameDay(date, selectedDate));
  const dateLabel = selectedDate.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const agendaDate = format(selectedDate, "EEE d MMM");
  const calendarEnabled = useAtomValue(appleCalendarEnabledAtom);
  const preferences = useAtomValue(appleCalendarPreferencesAtom);
  const showCalendarEvents = calendarEnabled === true && !!preferences;
  const visibleIds = preferences?.visibleCalendarIds;
  const noCalendars = visibleIds?.length === 0;
  const canAddEvent = showCalendarEvents && preferences.allowEditing && !noCalendars;
  const apple = useAppleCalendarEvents({
    calendarIds: visibleIds,
    enabled: showCalendarEvents && visible && !noCalendars,
    integrationEnabled: calendarEnabled !== false,
    month: selectedDate,
    selectedDate,
  });
  const visibleEvents = useMemo(() => {
    if (!showCalendarEvents || noCalendars) return emptyEventsByDate;
    if (!visibleIds) return apple.eventsByDate;
    const ids = new Set(visibleIds);
    return new Map(
      [...apple.eventsByDate].map(([day, events]) => [day, events.filter((event) => ids.has(event.calendarId))]),
    );
  }, [showCalendarEvents, noCalendars, visibleIds, apple.eventsByDate]);
  const dayEvents = visibleEvents.get(toDateInputValue(selectedDate)) ?? [];
  const currentEvents = useRef({ events: dayEvents, status: apple.status });
  currentEvents.current = { events: dayEvents, status: apple.status };
  const openEventMenu = (mouse: React.MouseEvent<HTMLButtonElement>, event: AppleCalendarEvent) => {
    mouse.preventDefault();
    mouse.stopPropagation();
    const anchor = mouse.currentTarget;
    const generation = getWorkspaceTransitionGeneration();
    const current = () => {
      const prefs = store.get(appleCalendarPreferencesAtom);
      if (
        !anchor.isConnected ||
        getWorkspacePath() !== workspacePath ||
        getWorkspaceTransitionGeneration() !== generation ||
        store.get(appleCalendarEnabledAtom) === false ||
        (prefs?.visibleCalendarIds && !prefs.visibleCalendarIds.includes(event.calendarId))
      )
        return undefined;
      return currentEvents.current.events.find(
        (candidate) =>
          candidate.id === event.id && candidate.start === event.start && candidate.calendarId === event.calendarId,
      );
    };
    const conflict = eventEditor.hasConflictingDraft(event);
    store.set(openContextMenuAtom, {
      key: `calendar-event:${workspacePath}:${event.id}:${event.start}`,
      anchor,
      position: { x: mouse.clientX, y: mouse.clientY },
      entries: [
        {
          kind: "action",
          id: "open-event",
          label: "Open event",
          icon: (props) => <IconCalendar {...props} day={selectedDate.getDate()} />,
          disabled: conflict,
          onSelect: () => {
            const source = current();
            if (source) eventEditor.openEvent(selectedDate, source, anchor);
          },
        },
        { kind: "separator" },
        {
          kind: "action",
          id: "delete-event",
          label: "Delete event…",
          icon: IconTrash,
          danger: true,
          disabled: !eventEditor.canDeleteEvent(event) || apple.status !== "authorized",
          onSelect: () => {
            const source = current();
            if (
              source &&
              !source.readOnly &&
              store.get(appleCalendarPreferencesAtom)?.allowEditing &&
              currentEvents.current.status === "authorized"
            )
              eventEditor.requestDeleteEvent(selectedDate, source, anchor);
          },
        },
        ...(conflict
          ? [
              {
                kind: "message" as const,
                id: "retained-event",
                text: "Finish or cancel the current event before switching.",
              },
            ]
          : []),
      ],
    });
  };
  const openIntegrationSettings = () => store.set(integrationsSettingsOpenRequestAtom, (count) => count + 1);
  const dayTasks = tasksByDate.get(toDateInputValue(selectedDate)) ?? [];
  const agendaLabel = showCalendarEvents ? "Events and tasks" : "Tasks due";
  const taskContent =
    taskError && !discoveredTasks.length ? (
      <p role="status">Tasks could not be loaded.</p>
    ) : tasksLoading && !discoveredTasks.length ? (
      <p role="status">Loading tasks…</p>
    ) : dayTasks.length ? (
      <ul>
        {dayTasks.map((task) => (
          <CalendarTaskRow key={task.path} task={task} />
        ))}
      </ul>
    ) : (
      <Empty className="px-0 py-4">
        <EmptyDescription>No open tasks due.</EmptyDescription>
      </Empty>
    );

  return (
    <section className="daily-notes-widget daily-notes-widget-inspector" aria-label="Calendar">
      <div className="daily-notes-calendar-shell" aria-busy={openingDateKey !== null}>
        <CalendarTasksContext.Provider value={tasksByDate}>
          <CalendarEventsContext.Provider
            value={{
              eventsByDate: preferences?.showMonthDots ? visibleEvents : emptyEventsByDate,
              goToToday: () => selectDay(today),
              openNote: (date) => void openDate(date),
            }}
          >
            <Calendar
              components={{ DayButton: TaskDayButton, MonthCaption: AgendaMonthCaption }}
              hideNavigation
              fixedWeeks
              className="daily-notes-calendar"
              mode="single"
              required
              month={selectedDate}
              selected={selectedDate}
              onMonthChange={(month) =>
                selectDay(addMonths(selectedDate, differenceInCalendarMonths(month, selectedDate)))
              }
              onSelect={selectDay}
              modifiers={{
                hasDailyNote: markedDates,
                opening: openingDateKey ? [new Date(`${openingDateKey.slice(0, 10)}T00:00:00`)] : [],
              }}
              modifiersClassNames={{ hasDailyNote: "daily-note-exists", opening: "daily-note-opening" }}
            />
          </CalendarEventsContext.Provider>
        </CalendarTasksContext.Provider>
      </div>
      <section
        className="daily-note-agenda"
        aria-label={`${agendaLabel} on ${selectedDate.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" })}`}
      >
        <div className="daily-note-agenda-heading">
          <DropdownMenu modal={false}>
            <h3 aria-label={agendaDate}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label={`${agendaDate}, day actions`}
                  title={`Actions for ${dateLabel}`}
                >
                  {agendaDate} <IconChevronSm data-icon="inline-end" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
            </h3>
            <DropdownMenuContent align="start">
              <div className="px-2 py-1 text-ui-meta text-muted-foreground">{dateLabel}</div>
              <DropdownMenuItem
                disabled={directory === null || openingDateKey !== null}
                onSelect={() => void openDate(selectedDate, !hasNote)}
              >
                {directory === null || hasNote ? "Open daily note" : "Create daily note"}
              </DropdownMenuItem>
              {canAddEvent && (
                <DropdownMenuItem disabled={!taskActions} onSelect={() => taskActions?.newTask(selectedDate)}>
                  New task
                </DropdownMenuItem>
              )}
              {showCalendarEvents && (
                <DropdownMenuItem onSelect={eventEditor.recoverEvents}>
                  Review unfinished event saves…
                </DropdownMenuItem>
              )}
              {window.config?.isMacOS && (
                <DropdownMenuItem onSelect={openIntegrationSettings}>Calendar settings…</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            aria-label={`Add ${canAddEvent ? "event" : "task"} for ${dateLabel}`}
            aria-haspopup="dialog"
            disabled={canAddEvent ? apple.status !== "authorized" : !taskActions}
            onClick={(click) => {
              if (canAddEvent) eventEditor.openEvent(selectedDate, undefined, click.currentTarget);
              else taskActions?.newTask(selectedDate);
            }}
          >
            <IconPlus data-icon="inline-start" aria-hidden="true" /> {canAddEvent ? "Event" : "Task"}
          </Button>
        </div>
        <div className="daily-note-day-agenda">
          {showCalendarEvents && noCalendars ? (
            <section aria-label="Events on selected day">
              <p>No calendars selected.</p>
              <Button variant="ghost" onClick={openIntegrationSettings}>
                Choose calendars
              </Button>
            </section>
          ) : showCalendarEvents ? (
            <section aria-label="Events on selected day" aria-busy={apple.status === "loading" || apple.isRefreshing}>
              {apple.status === "loading" ? <p role="status">Loading events…</p> : null}
              {apple.status === "unsupported" ? <p>Apple Calendar is available on macOS.</p> : null}
              {apple.status === "notDetermined" || apple.status === "writeOnly" ? (
                <>
                  <p>Connect Apple Calendar to show events.</p>
                  <Button variant="ghost" onClick={() => void apple.connect()}>
                    Connect Apple Calendar
                  </Button>
                </>
              ) : null}
              {apple.status === "denied" || apple.status === "restricted" ? (
                <>
                  <p role="status">Calendar access is {apple.status}.</p>
                  <Button variant="ghost" onClick={() => void apple.openSettings()}>
                    Calendar privacy settings
                  </Button>
                  <Button variant="ghost" onClick={() => void apple.refresh()}>
                    Recheck access
                  </Button>
                </>
              ) : null}
              {apple.error || apple.status === "error" ? (
                <>
                  <p role="alert">
                    {apple.error ?? "Events could not be loaded."}
                    {dayEvents.length ? " Events may be out of date." : ""}
                  </p>
                  <Button variant="ghost" onClick={() => void apple.refresh()}>
                    Retry loading events
                  </Button>
                </>
              ) : null}
              {dayEvents.length ? (
                <Tooltip.Provider delayDuration={200}>
                  <ul>
                    {dayEvents.map((event) => (
                      <li key={event.id} className="daily-note-event-row">
                        <EventLocationTooltip location={event.location}>
                          <Button
                            type="button"
                            variant="ghost"
                            aria-haspopup="dialog"
                            onClick={(click) => eventEditor.openEvent(selectedDate, event, click.currentTarget)}
                            onContextMenu={(mouse) => openEventMenu(mouse, event)}
                            aria-label={`${event.title || "Untitled event"}, ${eventTimeLabel(event, selectedDate)}, ${event.calendarName}${event.readOnly || !preferences.allowEditing ? ", read-only" : ""}`}
                          >
                            <span
                              className="daily-note-event-bar"
                              style={{ backgroundColor: event.color }}
                              aria-hidden="true"
                            />
                            <span className="daily-note-event-copy">
                              <span>{event.title || "Untitled event"}</span>
                              <small>{event.calendarName}</small>
                            </span>
                            <span className="daily-note-event-time">{eventTimeLabel(event, selectedDate)}</span>
                          </Button>
                        </EventLocationTooltip>
                      </li>
                    ))}
                  </ul>
                </Tooltip.Provider>
              ) : apple.status === "authorized" && !apple.error ? (
                <p>No events on this date.</p>
              ) : null}
            </section>
          ) : null}
          <section className="daily-note-agenda-tasks" aria-label="Tasks due on selected day">
            <h4>Tasks</h4>
            {taskError && discoveredTasks.length > 0 && <p role="status">{taskError}</p>}
            {taskContent}
          </section>
        </div>
      </section>
    </section>
  );
};
