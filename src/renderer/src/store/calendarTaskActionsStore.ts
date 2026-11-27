import { atom } from "jotai";
import type { DraftTaskState, TaskBoardTaskSummary } from "@renderer/shared/taskBoard";

export type CalendarTaskScope = { workspacePath: string; generation: number };
export type CalendarTaskDraft = {
  token: symbol;
  scope: CalendarTaskScope;
  mode: "create" | "edit" | "reschedule";
  task?: TaskBoardTaskSummary;
  draft: DraftTaskState;
  initial: string;
  saving: boolean;
  error: string | null;
};
export const calendarTaskDraftAtom = atom<CalendarTaskDraft | null>(null);
export const calendarTaskPendingAtom = atom<ReadonlySet<string>>(new Set<string>());
export type CalendarTaskActions = {
  newTask(date: Date): void;
  editTask(task: TaskBoardTaskSummary): void;
  rescheduleTask(task: TaskBoardTaskSummary): void;
  deferTask(task: TaskBoardTaskSummary): Promise<boolean>;
  openTask(task: TaskBoardTaskSummary): Promise<boolean>;
  completeTask(task: TaskBoardTaskSummary): Promise<boolean>;
};
export const calendarTaskActionsAtom = atom<CalendarTaskActions | null>(null);
