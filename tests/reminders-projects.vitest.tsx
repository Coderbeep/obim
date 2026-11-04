import {
  note,
  taskSource,
  renderBoard,
  fixtures,
  resetTaskBoardFixtures,
  cleanupTaskBoardFixtures,
} from "./task-board/fixtures";
import { act, waitFor } from "@testing-library/react";
import { createStore } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { appleRemindersActionsAtom, appleRemindersSyncAtom } from "../src/renderer/src/store/appleRemindersStore";
import { taskBoardProjectMutationCountAtom } from "../src/renderer/src/store/taskBoardProjectMutationStore";

beforeEach(resetTaskBoardFixtures);
afterEach(cleanupTaskBoardFixtures);

const setup = () => {
  const file = note("/notes/Research.md");
  fixtures.sources[file.path] = taskSource("Research task", "Research");
  fixtures.configExists = true;
  fixtures.configSource = JSON.stringify({ projects: [{ name: "Research", colorId: "blue" }], taskOrder: [] });
  const store = createStore();
  const renameProject = vi.fn<(from: string, to: string | null) => Promise<void>>(async () => {
    expect(store.get(taskBoardProjectMutationCountAtom)).toBe(1);
  });
  store.set(appleRemindersActionsAtom, {
    connect: async () => {},
    setEnabled: async () => {},
    setSyncNotes: async () => {},
    setMapping: async () => {},
    syncNow: async () => {},
    setSource: async () => {},
    resolvePending: async () => {},
    renameProject,
  });
  return { ...renderBoard(store), store, renameProject };
};

it("preserves the selected list when renaming a project and unlinks when deleting it", async () => {
  const { result, renameProject } = setup();
  await waitFor(() => expect(result.current.hasLoaded).toBe(true));
  await act(async () => expect(await result.current.updateProject("Research", { name: "Writing" })).toBe(true));
  expect(renameProject).toHaveBeenLastCalledWith("Research", "Writing");
  await act(async () => expect(await result.current.deleteProject("Writing")).toBe(true));
  expect(renameProject).toHaveBeenLastCalledWith("Writing", null);
});

it("retains recovery when the project saved but the list mapping could not be saved", async () => {
  const { result, renameProject, store } = setup();
  await waitFor(() => expect(result.current.hasLoaded).toBe(true));
  renameProject.mockRejectedValueOnce(new Error("Could not save Reminders mapping."));
  await act(async () => expect(await result.current.updateProject("Research", { name: "Writing" })).toBe(false));
  expect(JSON.parse(fixtures.configSource).projects[0].name).toBe("Writing");
  expect(result.current.projectRecovery?.layoutPending).toBe(true);
  expect(store.get(taskBoardProjectMutationCountAtom)).toBe(0);
  await act(async () => expect(await result.current.projectRecovery?.retry()).toBe(true));
  expect(renameProject).toHaveBeenCalledTimes(2);
  expect(result.current.projectRecovery).toBeNull();
});

it("a linked project delegates whole deletion before any task is reassigned to Inbox", async () => {
  const { result, store, renameProject } = setup();
  const deleteProject = vi.fn(async () => true);
  store.set(appleRemindersSyncAtom, {
    ...store.get(appleRemindersSyncAtom),
    loaded: true,
    mappings: [{ project: "Research", calendarId: "icloud-research" }],
  });
  store.set(appleRemindersActionsAtom, { ...store.get(appleRemindersActionsAtom)!, deleteProject });
  await waitFor(() => expect(result.current.hasLoaded).toBe(true));
  await act(async () => expect(await result.current.deleteProject("Research")).toBe(true));
  expect(deleteProject).toHaveBeenCalledWith("Research");
  expect(fixtures.sources["/notes/Research.md"]).toContain("Research");
  expect(renameProject).not.toHaveBeenCalled();
});
