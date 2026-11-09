import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
  return screen.getByRole("button", { name: "Hide completed tasks after" }) as HTMLButtonElement;
};

const chooseDuration = async (name: string) => {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Hide completed tasks after" }));
  await user.click(screen.getByRole("menuitemradio", { name }));
};

it("defaults to Never, saves a keyboard choice, and restores it after remount", async () => {
  const control = openSettings();
  expect(control.textContent).toBe("Never");
  const user = userEvent.setup();
  control.focus();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("menuitemradio", { name: "Never" }).getAttribute("aria-checked")).toBe("true");
  await user.keyboard("{ArrowDown}{Enter}");
  await waitFor(() => expect(control.textContent).toBe("1 day"));
  await chooseDuration("1 week");
  await waitFor(() => expect(control.textContent).toBe("1 week"));
  expect(saveConfig).toHaveBeenLastCalledWith("taskBoardHideCompletedAfterDays", 7);
  cleanup();
  const restored = openSettings();
  await waitFor(() => expect(restored.textContent).toBe("1 week"));
});

it("retains the saved choice on failure and allows retry", async () => {
  savedDays = 7;
  const control = openSettings();
  await waitFor(() => expect(control.textContent).toBe("1 week"));
  saveConfig.mockRejectedValueOnce(new Error("Disk full"));
  await chooseDuration("30 days");
  expect((await screen.findByRole("alert")).textContent).toContain("previous choice is still selected");
  expect(control.textContent).toBe("1 week");
  expect(savedDays).toBe(7);
  await chooseDuration("30 days");
  await waitFor(() => expect(control.textContent).toBe("30 days"));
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
  const control = openSettings();
  await chooseDuration("1 week");
  expect(control.disabled).toBe(true);
  expect(control.textContent).toBe("Never");
  expect(saveConfig).toHaveBeenCalledTimes(1);
  await act(async () => finishSave());
  expect(control.textContent).toBe("1 week");
  expect(control.disabled).toBe(false);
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
  openSettings();
  await chooseDuration("1 week");
  await waitFor(() => expect(result.current.columns[3].tasks.map(({ id }) => id)).toEqual(["2026-10-28"]));
  rerender({ today: new Date(2026, 10, 4) });
  expect(result.current.columns[3].tasks).toEqual([]);
  await chooseDuration("Never");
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
