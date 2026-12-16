import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_APPLE_CALENDAR_PREFERENCES, type AppleCalendarPreferences } from "../src/shared/config";
import userEvent from "@testing-library/user-event";
import { SettingsDialog } from "../src/renderer/src/app/SettingsDialog";
import { subscribeAppleCalendarPermission } from "../src/renderer/src/features/daily-notes/useAppleCalendarEvents";

let persisted: boolean | undefined;
let preferences: AppleCalendarPreferences | undefined;
const calendars = [
  { id: "work", title: "Work", sourceId: "cloud", sourceTitle: "iCloud", color: "#123456", readOnly: false },
  { id: "home", title: "Home", sourceId: "cloud", sourceTitle: "iCloud", color: "#654321", readOnly: false },
  { id: "holidays", title: "Holidays", sourceId: "local", sourceTitle: "Subscribed", color: "#234567", readOnly: true },
];
const save = vi.fn();
const calendar = vi.fn();

beforeEach(() => {
  persisted = undefined;
  preferences = undefined;
  save.mockReset().mockImplementation(async (key: string, value: boolean | AppleCalendarPreferences) => {
    if (key === "appleCalendarEnabled") persisted = value as boolean;
    else preferences = value as AppleCalendarPreferences;
  });
  calendar.mockReset().mockImplementation(async ({ type }) => ({
    success: true,
    status: "authorized",
    ...(type === "calendars" ? { calendars, defaultCalendarId: "work" } : {}),
  }));
  window.config = {
    isMacOS: true,
    getFocusModeLayoutSync: () => "all-panes",
    getThemeSync: () => "light",
    getSidebarPlacementSync: () => "explorer-left",
    getShowWindowControlsSync: () => true,
    getMainDirectoryPathSync: () => "/notes",
    getConfigValue: async (key: string) =>
      key === "appleCalendarEnabled" ? persisted : key === "appleCalendarPreferences" ? preferences : undefined,
    updateConfig: save,
  } as unknown as Window["config"];
  window.api = { appleCalendar: calendar } as unknown as Window["api"];
});
afterEach(cleanup);

const openSettings = () => {
  render(
    <Provider store={createStore()}>
      <SettingsDialog />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open settings" }));
};

const openIntegration = async () => {
  openSettings();
  fireEvent.click(screen.getByRole("button", { name: "Integrations" }));
  const toggle = screen.getByRole<HTMLButtonElement>("switch", { name: "Apple Calendar" });
  await waitFor(() => expect(toggle.disabled).toBe(false));
  return toggle;
};

it("finds both Apple services under Integrations in Preferences and keeps Task Board focused on tasks", async () => {
  openSettings();
  const search = screen.getByRole("searchbox", { name: "Search settings" });
  for (const value of ["Apple Calendar", "Apple Reminders"]) {
    fireEvent.change(search, { target: { value } });
    expect(
      within(screen.getByRole("region", { name: "Preferences" })).getByRole("button", { name: "Integrations" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Task Board" })).toBeNull();
  }

  fireEvent.click(screen.getByRole("button", { name: "Integrations" }));
  const integrations = within(screen.getByRole("region", { name: "Integrations" }));
  const toggle = integrations.getByRole<HTMLButtonElement>("switch", { name: "Apple Calendar" });
  await waitFor(() => expect(toggle.disabled).toBe(false));
  expect(
    within(integrations.getByRole("region", { name: "Apple Reminders" })).getByRole("button", {
      name: /Connect Reminders|Checking connection/u,
    }),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: "Task Board" }));
  const tasks = within(screen.getByRole("region", { name: "Task Board" }));
  expect(tasks.getByRole("button", { name: "Open tasks in" })).toBeTruthy();
  expect(tasks.queryByRole("region", { name: "Apple Reminders" })).toBeNull();
  expect(tasks.queryByRole("switch", { name: "Apple Calendar" })).toBeNull();
});

it("shows the Integrations page only on macOS", () => {
  window.config = { ...window.config, isMacOS: false };
  openSettings();
  expect(screen.queryByRole("button", { name: "Integrations" })).toBeNull();
});

it("persists the visibility preference and only checks status when enabled", async () => {
  const toggle = await openIntegration();
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
  expect(save).toHaveBeenLastCalledWith("appleCalendarEnabled", false);
  cleanup();

  const reopened = await openIntegration();
  expect(reopened.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(reopened);
  await waitFor(() => expect(reopened.getAttribute("aria-checked")).toBe("true"));
  expect(save).toHaveBeenLastCalledWith("appleCalendarEnabled", true);
  expect(calendar.mock.calls.map(([request]) => request.type)).toEqual(["status", "calendars", "status", "calendars"]);
});

it("keeps the prior setting if saving fails", async () => {
  save.mockRejectedValueOnce(new Error("Disk unavailable"));
  const toggle = await openIntegration();
  fireEvent.click(toggle);
  expect((await screen.findByRole("alert")).textContent).toContain("Could not save the Apple Calendar setting");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(persisted).toBeUndefined();
});

it("persists calendar choices, display and editing independently through disconnect and reopen", async () => {
  const user = userEvent.setup();
  const master = await openIntegration();
  const display = within(await screen.findByRole("group", { name: "Display" }));
  const editing = within(screen.getByRole("group", { name: "Editing" }));
  const shown = await display.findByRole("button", { name: "Visible calendars" });
  expect(document.getElementById(master.getAttribute("aria-describedby")!)?.textContent).toBe("Connected");
  await user.click(shown);
  await user.click(screen.getByRole("menuitemcheckbox", { name: /^Work · iCloud/ }));
  expect(preferences?.visibleCalendarIds).toEqual(["home", "holidays"]);
  await user.keyboard("{Escape}");
  expect(display.getByText("Home, Holidays")).toBeTruthy();
  const destination = editing.getByRole("button", { name: "Save new events to" });
  await user.click(destination);
  expect(screen.queryByRole("menuitemradio", { name: /Work|Holidays/ })).toBeNull();
  await user.click(screen.getByRole("menuitemradio", { name: "Home · iCloud" }));
  await user.click(display.getByRole("switch", { name: "Show event dots in month view" }));
  await user.click(editing.getByRole("switch", { name: "Allow event editing" }));
  expect(preferences).toEqual({
    ...DEFAULT_APPLE_CALENDAR_PREFERENCES,
    visibleCalendarIds: ["home", "holidays"],
    showMonthDots: false,
    allowEditing: false,
    defaultCalendarId: "home",
  });
  expect(editing.queryByRole("button", { name: "Save new events to" })).toBeNull();
  expect(editing.getByText("Events open in view-only mode.")).toBeTruthy();
  await user.click(master);
  expect(screen.queryByRole("group", { name: "Display" })).toBeNull();
  expect(screen.queryByRole("group", { name: "Editing" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Visible calendars" })).toBeNull();
  cleanup();
  await user.click(await openIntegration());
  expect((await screen.findByRole("button", { name: "Visible calendars" })).textContent).toContain("2 selected");
  expect(screen.getByRole("switch", { name: "Show event dots in month view" }).getAttribute("aria-checked")).toBe(
    "false",
  );
  expect(calendar.mock.calls.some(([r]) => r.type === "connect")).toBe(false);
});

it.each(["notDetermined", "writeOnly"])(
  "shows recovery steps if Connect leaves access %s and allows another attempt",
  async (status) => {
    calendar.mockImplementation(async ({ type }) => ({
      success: true,
      status,
      ...(type === "calendars" ? { calendars } : {}),
    }));
    await openIntegration();
    const connect = await screen.findByRole("button", { name: "Connect Apple Calendar" });
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(connect);
    expect((await screen.findByRole("alert")).textContent).toContain("Privacy & Security");
    expect(calendar.mock.calls.filter(([r]) => r.type === "connect")).toHaveLength(1);
    status = "authorized";
    fireEvent.click(screen.getByRole("button", { name: "Connect Apple Calendar" }));
    expect(await screen.findByText("Connected")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Visible calendars" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  },
);

it("keeps Connect available when gaining focus and preserves the user's pending request", async () => {
  calendar.mockResolvedValue({ success: true, status: "notDetermined" });
  await openIntegration();
  const connect = await screen.findByRole<HTMLButtonElement>("button", { name: "Connect Apple Calendar" });
  const passive = Promise.withResolvers<unknown>();
  const action = Promise.withResolvers<unknown>();
  calendar.mockReturnValueOnce(passive.promise).mockReturnValueOnce(action.promise);
  fireEvent.focus(window);
  expect(connect.disabled).toBe(false);
  fireEvent.click(connect);
  expect(connect.disabled).toBe(true);
  fireEvent.focus(window);
  passive.resolve({ success: true, status: "notDetermined" });
  action.resolve({ success: true, status: "denied" });
  expect(await screen.findByRole("button", { name: "Open privacy settings" })).toBeTruthy();
  expect(calendar.mock.calls.map(([r]) => r.type)).toEqual(["status", "status", "connect"]);
});

it("connects explicitly and rechecks denied access after returning from privacy settings", async () => {
  let status = "notDetermined";
  calendar.mockImplementation(async ({ type }) => {
    if (type === "connect") status = "denied";
    return { success: true, status, ...(type === "calendars" ? { calendars } : {}) };
  });
  await openIntegration();
  const connect = await screen.findByRole("button", { name: "Connect Apple Calendar" });
  const revoked = vi.fn();
  const unsubscribe = subscribeAppleCalendarPermission(revoked);
  try {
    fireEvent.click(connect);
    fireEvent.click(await screen.findByRole("button", { name: "Open privacy settings" }));
    expect(revoked).toHaveBeenCalledWith("denied");
  } finally {
    unsubscribe();
  }
  await waitFor(() => expect(calendar).toHaveBeenCalledWith({ type: "open-settings" }));
  status = "authorized";
  fireEvent.focus(window);
  expect(await screen.findByText("Connected")).toBeTruthy();
  expect(calendar.mock.calls.filter(([r]) => r.type === "connect")).toHaveLength(1);
});
