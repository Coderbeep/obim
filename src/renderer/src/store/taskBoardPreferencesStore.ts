import { atom } from "jotai";

import { MAX_TASK_BOARD_EXPANDED_SUBTASK_PATHS } from "@shared/workspace-session";
import type { WorkspaceSessionTaskBoardPreferences } from "@shared/workspace-session";

export type TaskBoardPreferences = WorkspaceSessionTaskBoardPreferences;

export const DEFAULT_TASK_BOARD_PREFERENCES: TaskBoardPreferences = {
  selectedProject: "",
  activeSavedFilterId: null,
  expandedSubtaskPaths: [],
  dueDateEndFilter: "",
  dueDateFilter: "",
  dueFilter: "all",
  lifecycleView: "active",
  priorityFilters: [],
  savedFilters: [],
  searchQuery: "",
  sortRules: [],
  tagFilters: [],
};

export const taskBoardPreferencesAtom = atom<TaskBoardPreferences>(DEFAULT_TASK_BOARD_PREFERENCES);

export const setTaskBoardSubtasksExpandedAtom = atom(null, (get, set, path: string, expanded: boolean) => {
  const preferences = get(taskBoardPreferencesAtom);
  const paths = preferences.expandedSubtaskPaths;
  if (paths.includes(path) === expanded) return;
  set(taskBoardPreferencesAtom, {
    ...preferences,
    expandedSubtaskPaths: expanded
      ? [...paths.slice(-(MAX_TASK_BOARD_EXPANDED_SUBTASK_PATHS - 1)), path]
      : paths.filter((entry) => entry !== path),
  });
});
