import { IconEllipsisSm } from "@pierre/icons";
import { addDays } from "date-fns";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import { useAtomValue, useStore } from "jotai";
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import {
  calendarTaskActionsAtom,
  calendarTaskDraftAtom,
  calendarTaskPendingAtom,
  type CalendarTaskScope,
  type CalendarTaskDraft,
  type CalendarTaskActions,
} from "@renderer/store/calendarTaskActionsStore";

import { getWorkspacePath } from "@renderer/config";
import { TaskBoardCompletionCircle } from "@renderer/features/task-board/TaskBoardTask";
import { TaskBoardTaskEditor } from "@renderer/features/task-board/TaskBoardTaskEditor";
import { TaskNoteHoverWindow } from "@renderer/features/task-board/TaskNoteHoverWindow";
import { createTaskMarkdown } from "@renderer/features/task-board/taskBoardFiles";
import {
  createDraftTaskState,
  type CreateTaskInput,
  type TaskBoardTask,
} from "@renderer/features/task-board/taskBoardModel";
import { useTaskBoard } from "@renderer/features/task-board/useTaskBoard";
import { parseDueDate, toDateInputValue } from "@renderer/shared/date";
import { getTaskProject, type DraftTaskState, type TaskMetadataSnapshot } from "@renderer/shared/taskBoard";
import { Button } from "@renderer/shared/ui/button";
import { Calendar } from "@renderer/shared/ui/calendar";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@renderer/shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { DateInput } from "@renderer/shared/ui/date-input";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
  runWorkspaceMutation,
  workspaceTransitionAtom,
} from "@renderer/store/workspaceTransitionStore";

export const useCalendarTaskActions = () => useAtomValue(calendarTaskActionsAtom);
const scopeIsCurrent = ({ workspacePath, generation }: CalendarTaskScope) =>
  workspacePath === getWorkspacePath() &&
  generation === getWorkspaceTransitionGeneration() &&
  !isWorkspaceTransitionActive();
const snapshot = (task: TaskBoardTask): TaskMetadataSnapshot => ({
  taskName: task.title,
  dueDate: task.dueDate,
  priority: task.priority,
  project: task.project,
  stage: task.stage,
  tags: [...(task.tags ?? [])],
});
const draftFingerprint = (draft: DraftTaskState) =>
  JSON.stringify({ ...draft, project: getTaskProject(draft.project) });

/** One application host keeps drafts and preferred task windows independent of inspector remounts. */
export function CalendarTaskActionsHost() {
  const store = useStore();
  const board = useTaskBoard();
  const latest = useRef(board);
  latest.current = board;
  useAtomValue(workspaceTransitionAtom);
  const workspacePath = getWorkspacePath();
  const generation = getWorkspaceTransitionGeneration();
  const request = useAtomValue(calendarTaskDraftAtom);
  const [confirmClose, setConfirmClose] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const hoverScope = useRef<CalendarTaskScope | null>(null);

  useEffect(() => {
    const scope = { workspacePath, generation };
    const begin = (mode: CalendarTaskDraft["mode"], task?: TaskBoardTask, date?: Date) => {
      if (!scopeIsCurrent(scope) || store.get(calendarTaskDraftAtom)) return;
      const draft = task
        ? {
            original: snapshot(task),
            taskName: task.title,
            initialBody: "",
            dueDate: task.dueDate ?? "",
            priority: task.priority,
            project: task.project,
            stage: task.stage,
            tags: [...(task.tags ?? [])],
          }
        : { ...createDraftTaskState(), dueDate: date ? toDateInputValue(date) : "" };
      store.set(calendarTaskDraftAtom, {
        token: Symbol(),
        scope,
        mode,
        task,
        draft,
        initial: draftFingerprint(draft),
        saving: false,
        error: null,
      });
    };
    const run = async (task: TaskBoardTask, operation: () => Promise<boolean>) => {
      if (!scopeIsCurrent(scope) || store.get(calendarTaskPendingAtom).has(task.path)) return false;
      store.set(calendarTaskPendingAtom, (current) => new Set([...current, task.path]));
      try {
        return await runWorkspaceMutation(async () => (scopeIsCurrent(scope) ? operation() : false));
      } catch {
        return false;
      } finally {
        store.set(calendarTaskPendingAtom, (current) => new Set([...current].filter((path) => path !== task.path)));
      }
    };
    const actions: CalendarTaskActions = {
      newTask: (date) => begin("create", undefined, date),
      editTask: (task) => begin("edit", task),
      rescheduleTask: (task) => begin("reschedule", task),
      deferTask: (task) =>
        run(task, async () => {
          const from = parseDueDate(task.dueDate);
          if (!from) return false;
          const next = addDays(from, 1);
          const dueDate = toDateInputValue(next);
          const original = snapshot(task);
          const moved = await latest.current.taskActions.updateTask(task, { dueDate, original });
          if (moved && scopeIsCurrent(scope))
            store.set(addNotificationAtom, {
              id: crypto.randomUUID(),
              timestamp: Date.now(),
              timeout: 8000,
              level: NotificationLevel.INFO,
              title: "Task rescheduled",
              message: `${task.title} · Due ${next.toLocaleDateString(undefined, { dateStyle: "medium" })}`,
              action: {
                label: "Undo",
                onClick: async () => {
                  await run(task, () =>
                    latest.current.taskActions.updateTask(task, {
                      dueDate: task.dueDate,
                      original: { ...original, dueDate },
                    }),
                  );
                },
              },
            });
          return moved;
        }),
      completeTask: (task) => run(task, () => latest.current.taskActions.completeTask(task)),
      openTask: (task) =>
        run(task, async () => {
          hoverScope.current = scope;
          await latest.current.taskActions.openTask(task);
          if (!scopeIsCurrent(scope)) {
            latest.current.closeHoverTask();
            return false;
          }
          return true;
        }),
    };
    store.set(calendarTaskActionsAtom, actions);
    return () => {
      if (store.get(calendarTaskActionsAtom) === actions) store.set(calendarTaskActionsAtom, null);
    };
  }, [generation, store, workspacePath]);

  useEffect(() => {
    setConfirmClose(false);
    setCopyStatus(null);
  }, [request?.token]);
  const close = () => {
    const current = store.get(calendarTaskDraftAtom);
    if (!current || current.saving) return;
    if (draftFingerprint(current.draft) !== current.initial) setConfirmClose(true);
    else store.set(calendarTaskDraftAtom, null);
  };
  const setDraft: Dispatch<SetStateAction<DraftTaskState | null>> = (update) => {
    const current = store.get(calendarTaskDraftAtom);
    if (!current || current.saving) return;
    const draft = typeof update === "function" ? update(current.draft) : update;
    if (!draft) close();
    else store.set(calendarTaskDraftAtom, { ...current, draft, error: null });
  };
  const submit = async (input?: CreateTaskInput) => {
    const current = store.get(calendarTaskDraftAtom);
    if (!current || current.saving) return false;
    if (!scopeIsCurrent(current.scope)) {
      store.set(calendarTaskDraftAtom, {
        ...current,
        error: "The workspace changed. Saving is blocked. Copy this draft before discarding it.",
      });
      return false;
    }
    store.set(calendarTaskDraftAtom, { ...current, saving: true, error: null });
    let success = false;
    let error = "Could not save the task. Your changes are kept.";
    try {
      success = await runWorkspaceMutation(async () => {
        if (!scopeIsCurrent(current.scope)) return false;
        if (current.mode === "reschedule" && current.task) {
          return latest.current.taskActions.updateTask(current.task, {
            dueDate: current.draft.dueDate,
            original: current.draft.original,
          });
        }
        if (!input) return false;
        if (current.mode === "create") return latest.current.taskActions.createTask(input);
        return current.task
          ? latest.current.taskActions.updateTask(current.task, {
              original: input.original,
              taskName: input.taskName,
              dueDate: input.dueDate,
              priority: input.priority,
              project: input.project,
              tags: input.tags,
            })
          : false;
      });
    } catch (cause) {
      if (cause instanceof Error) error = cause.message;
    }
    if (store.get(calendarTaskDraftAtom)?.token === current.token)
      store.set(calendarTaskDraftAtom, success ? null : { ...current, saving: false, error });
    return success;
  };
  const stale = request ? !scopeIsCurrent(request.scope) : false;
  return (
    <>
      {board.hoverTask && hoverScope.current && scopeIsCurrent(hoverScope.current) && (
        <TaskNoteHoverWindow key={board.hoverTask.task.path} request={board.hoverTask} onClose={board.closeHoverTask} />
      )}
      {request && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close();
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {request.mode === "create" ? "New task" : request.mode === "edit" ? "Edit task" : "Reschedule task"}
              </DialogTitle>
              <DialogDescription>
                {request.mode === "create" ? "Create a workspace task for the selected day." : request.task?.title}
              </DialogDescription>
            </DialogHeader>
            {stale && (
              <>
                <p role="alert">The workspace changed. Saving is blocked. Copy this draft before discarding it.</p>
                <Button
                  variant="ghost"
                  onClick={() => {
                    const current = store.get(calendarTaskDraftAtom);
                    if (!current) return;
                    void (async () => {
                      try {
                        if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
                        await navigator.clipboard.writeText(createTaskMarkdown(current.draft));
                        if (store.get(calendarTaskDraftAtom)?.token === current.token) setCopyStatus("Draft copied.");
                      } catch {
                        if (store.get(calendarTaskDraftAtom)?.token === current.token)
                          setCopyStatus("Could not copy the draft. Your fields are still retained.");
                      }
                    })();
                  }}
                >
                  Copy draft
                </Button>
                {copyStatus && <p role="status">{copyStatus}</p>}
              </>
            )}
            {request.error && <p role="alert">{request.error}</p>}
            <fieldset disabled={request.saving || stale} className="m-0 min-w-0 border-0 p-0">
              {request.mode === "reschedule" ? (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!request.draft.dueDate || parseDueDate(request.draft.dueDate)) void submit();
                  }}
                >
                  <label className="text-ui-control">
                    Due date
                    <DateInput
                      label="Due date"
                      showPicker={false}
                      disabled={request.saving || stale}
                      value={request.draft.dueDate}
                      onChange={(dueDate) => setDraft((draft) => (draft ? { ...draft, dueDate } : null))}
                    />
                  </label>
                  <Calendar
                    mode="single"
                    selected={parseDueDate(request.draft.dueDate)}
                    defaultMonth={parseDueDate(request.draft.dueDate)}
                    disabled={request.saving || stale}
                    onSelect={(date) =>
                      setDraft((draft) => (draft ? { ...draft, dueDate: date ? toDateInputValue(date) : "" } : null))
                    }
                  />
                  <div className="mt-3 flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setDraft((draft) => (draft ? { ...draft, dueDate: "" } : null))}
                    >
                      Clear date
                    </Button>
                    <Button type="button" variant="ghost" onClick={close}>
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={Boolean(request.draft.dueDate && !parseDueDate(request.draft.dueDate))}
                    >
                      Save date
                    </Button>
                  </div>
                </form>
              ) : (
                <TaskBoardTaskEditor
                  draft={request.draft}
                  setDraft={setDraft}
                  mode={request.mode}
                  showProjectChooser
                  projects={board.projects}
                  loadTags={board.taskActions.loadTags}
                  onSubmit={submit}
                />
              )}
            </fieldset>
            {confirmClose && (
              <div role="alert" className="flex flex-wrap items-center justify-end gap-2 text-ui-control">
                <span>Discard unsaved task changes?</span>
                <Button variant="ghost" onClick={() => setConfirmClose(false)}>
                  Keep editing
                </Button>
                <Button
                  variant="destructive"
                  disabled={request.saving}
                  onClick={() => store.set(calendarTaskDraftAtom, null)}
                >
                  Discard changes
                </Button>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

export function CalendarTaskRow({ task }: { task: TaskBoardTask }) {
  const actions = useCalendarTaskActions();
  const pending = useAtomValue(calendarTaskPendingAtom).has(task.path);
  return (
    <li className="calendar-task-row flex min-w-0 flex-wrap items-center gap-1">
      <TaskBoardCompletionCircle
        checked={task.status === "done"}
        ariaHidden={false}
        ariaLabel={`Complete task ${task.title}`}
        tabIndex={0}
        disabled={!actions || pending}
        onClick={() => {
          if (!actions) return;
          void actions.completeTask(task);
        }}
      />
      <Button
        variant="ghost"
        className="calendar-task-title !h-auto min-h-7 !w-auto min-w-0 flex-1 justify-start !whitespace-normal !px-1 !py-1 text-left text-[13px] !font-normal text-foreground"
        disabled={!actions || pending}
        onClick={() => {
          if (actions) void actions.openTask(task);
        }}
        aria-label={`Open task ${task.title}`}
      >
        {task.title}
      </Button>
      <Button
        variant="ghost"
        className="calendar-task-action !h-6 !w-auto shrink-0 !px-1 text-ui-meta"
        disabled={!actions || pending || !task.dueDate}
        aria-label={`Move ${task.title} to next day`}
        title="Move to next day"
        onClick={() => void actions?.deferTask(task)}
      >
        Next day
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="calendar-task-action !w-6 shrink-0 !p-0"
            aria-label={`Task actions for ${task.title}`}
            disabled={!actions || pending}
          >
            <IconEllipsisSm />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => actions?.editTask(task)}>Edit task</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => actions?.rescheduleTask(task)}>Reschedule</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
