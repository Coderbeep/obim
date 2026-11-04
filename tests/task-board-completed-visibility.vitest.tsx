import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsDialog } from "../src/renderer/src/app/SettingsDialog";
import { updateConfig } from "../src/renderer/src/config";
import { emptyTaskFilters, type TaskBoardTask } from "../src/renderer/src/features/task-board/taskBoardModel";
import { useTaskBoardView } from "../src/renderer/src/features/task-board/useTaskBoard";
import { useTaskBoardHideCompletedAfterDays } from "../src/renderer/src/features/task-board/useTaskBoardHideCompletedAfterDays";
import { DEFAULT_TASK_BOARD_PREFERENCES } from "../src/renderer/src/store/taskBoardPreferencesStore";

let savedDays: unknown;
const saveConfig = vi.fn();
beforeEach(() => {
  savedDays = undefined;
  saveConfig.mockReset();
  saveConfig.mockImplementation(async (_key: string, days: number) => {
    savedDays = days;
  });
  window.config = {
    isMacOS: false,
    getThemeSync: () => "light",
    getSidebarPlacementSync: () => "explorer-left",
    getConfigValue: async (key: string) => (key === "taskBoardHideCompletedAfterDays" ? savedDays : undefined),
    updateConfig: saveConfig,
  } as unknown as Window["config"];
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const openSettings = () => {
  render(
    <Provider store={createStore()}>
      <SettingsDialog />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
  fireEvent.click(screen.getByRole("button", { name: "Task Board" }));
  return within(screen.getByRole("radiogroup", { name: "Hide completed tasks after" }));
};

it("defaults to Never, saves a keyboard choice, and restores it after remount", async () => {
  const choices = openSettings();
  const never = choices.getByRole("radio", { name: "Never" });
  expect(never.getAttribute("aria-checked")).toBe("true");
  fireEvent.keyDown(never, { key: "ArrowRight" });
  await waitFor(() => expect(choices.getByRole("radio", { name: "1 day" }).getAttribute("aria-checked")).toBe("true"));
  fireEvent.click(choices.getByRole("radio", { name: "1 week" }));
  await waitFor(() => expect(choices.getByRole("radio", { name: "1 week" }).getAttribute("aria-checked")).toBe("true"));
  expect(saveConfig).toHaveBeenLastCalledWith("taskBoardHideCompletedAfterDays", 7);
  cleanup();
  const restored = openSettings();
  await waitFor(() =>
    expect(restored.getByRole("radio", { name: "1 week" }).getAttribute("aria-checked")).toBe("true"),
  );
});

it("retains the saved choice on failure and allows retry", async () => {
  savedDays = 7;
  const choices = openSettings();
  await waitFor(() => expect(choices.getByRole("radio", { name: "1 week" }).getAttribute("aria-checked")).toBe("true"));
  saveConfig.mockRejectedValueOnce(new Error("Disk full"));
  fireEvent.click(choices.getByRole("radio", { name: "30 days" }));
  expect((await screen.findByRole("alert")).textContent).toContain("previous choice is still selected");
  expect(choices.getByRole("radio", { name: "1 week" }).getAttribute("aria-checked")).toBe("true");
  expect(savedDays).toBe(7);
  fireEvent.click(choices.getByRole("radio", { name: "30 days" }));
  await waitFor(() =>
    expect(choices.getByRole("radio", { name: "30 days" }).getAttribute("aria-checked")).toBe("true"),
  );
  expect(screen.queryByRole("alert")).toBeNull();
});

it("disables choices while saving and publishes only a successful save", async () => {
  let finishSave!: () => void;
  saveConfig.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finishSave = () => {
          savedDays = 7;
          resolve();
        };
      }),
  );
  const choices = openSettings();
  fireEvent.click(choices.getByRole("radio", { name: "1 week" }));
  for (const choice of choices.getAllByRole("radio")) expect((choice as HTMLButtonElement).disabled).toBe(true);
  expect(choices.getByRole("radio", { name: "Never" }).getAttribute("aria-checked")).toBe("true");
  expect(saveConfig).toHaveBeenCalledTimes(1);
  await act(async () => finishSave());
  expect(choices.getByRole("radio", { name: "1 week" }).getAttribute("aria-checked")).toBe("true");
  for (const choice of choices.getAllByRole("radio")) expect((choice as HTMLButtonElement).disabled).toBe(false);
});

it.each([undefined, null, "7", 14, -1])("safely defaults invalid saved duration %s to Never", async (value) => {
  savedDays = value;
  const { result } = renderHook(useTaskBoardHideCompletedAfterDays);
  await act(async () => {});
  expect(result.current).toBe(0);
});

it("applies settings to an open board, recomputes on day changes, and restores hidden cards with Never", async () => {
  const tasks: TaskBoardTask[] = ["2026-10-27", "2026-10-28"].map((closedDate) => ({
    id: closedDate,
    path: `/notes/${closedDate}.md`,
    relativePath: `${closedDate}.md`,
    filename: `${closedDate}.md`,
    isDirectory: false,
    mimeType: "text/markdown",
    title: closedDate,
    status: "done",
    closedDate,
    metadataIssues: [],
  }));
  const { result, rerender } = renderHook(
    ({ today }) => {
      const [preferences, setPreferences] = useState(DEFAULT_TASK_BOARD_PREFERENCES);
      return useTaskBoardView({
        preferences,
        setPreferences,
        tasks,
        projects: [{ name: "Inbox", colorId: "teal" }],
        hasLoaded: true,
        filters: emptyTaskFilters(),
        sortRules: [],
        today,
      });
    },
    { initialProps: { today: new Date(2026, 10, 3) } },
  );
  await waitFor(() => expect(result.current.columns[3].tasks).toHaveLength(2));
  const choices = openSettings();
  fireEvent.click(choices.getByRole("radio", { name: "1 week" }));
  await waitFor(() => expect(result.current.columns[3].tasks.map(({ id }) => id)).toEqual(["2026-10-28"]));
  rerender({ today: new Date(2026, 10, 4) });
  expect(result.current.columns[3].tasks).toEqual([]);
  fireEvent.click(choices.getByRole("radio", { name: "Never" }));
  await waitFor(() => expect(result.current.columns[3].tasks).toHaveLength(2));
});

it("does not let a stale initial read overwrite a newer setting", async () => {
  const readConfig = vi.spyOn(window.config, "getConfigValue");
  let finishRead!: (value: 0) => void;
  readConfig.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRead = resolve;
      }),
  );
  const { result } = renderHook(useTaskBoardHideCompletedAfterDays);
  await act(async () => {
    await updateConfig("taskBoardHideCompletedAfterDays", 7);
  });
  expect(result.current).toBe(7);
  await act(async () => finishRead(0));
  expect(result.current).toBe(7);
});
