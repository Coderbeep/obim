import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, expect, it } from "vitest";
import { RemindersSyncStatus } from "../src/renderer/src/app/RemindersSyncStatus";
import {
  appleRemindersSyncAtom,
  initialAppleRemindersSnapshot,
  type AppleRemindersSyncSnapshot,
} from "../src/renderer/src/store/appleRemindersStore";
import { integrationsSettingsOpenRequestAtom } from "../src/renderer/src/store/appSessionStore";

const previousConfig = window.config;
afterEach(() => {
  cleanup();
  window.config = previousConfig;
});
const setup = (patch: Partial<AppleRemindersSyncSnapshot> = {}) => {
  const store = createStore();
  window.config = { ...previousConfig, isMacOS: true };
  store.set(appleRemindersSyncAtom, { ...initialAppleRemindersSnapshot(), ...patch });
  render(
    <Provider store={store}>
      <RemindersSyncStatus />
    </Provider>,
  );
  return store;
};

it("adds no status clutter before Reminders is configured", () => {
  const store = setup({ loaded: true });
  expect(screen.queryByRole("status")).toBeNull();
  act(() =>
    store.set(appleRemindersSyncAtom, (sync) => ({ ...sync, loaded: false, enabled: true, lastSyncedAt: Date.now() })),
  );
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows configured sync states and requests Integrations settings", () => {
  const store = setup({ loaded: true, sourceId: "icloud" });
  expect(screen.getByRole("button", { name: "Reminders paused Open Reminders settings" })).toBeTruthy();
  act(() => store.set(appleRemindersSyncAtom, (sync) => ({ ...sync, enabled: true })));
  expect(screen.getByRole("status").textContent).toBe("Reminders waiting");
  act(() => store.set(appleRemindersSyncAtom, (sync) => ({ ...sync, busy: true })));
  const working = screen.getByRole("button", { name: "Syncing reminders… Open Reminders settings" });
  expect(working.dataset.syncing).toBe("true");
  expect(working.title).toContain("Syncing reminders");
  expect(screen.getByRole("status").getAttribute("aria-live")).toBe("polite");
  act(() => store.set(appleRemindersSyncAtom, (sync) => ({ ...sync, busy: false, lastSyncedAt: 1_794_165_600_000 })));
  const synced = screen.getByRole("button", { name: "Reminders synced Open Reminders settings" });
  expect(synced.title).toContain("Last synced");
  expect(synced.title).toContain("Settings → Integrations → Apple Reminders");
  fireEvent.click(synced);
  expect(store.get(integrationsSettingsOpenRequestAtom)).toBe(1);
});

it("keeps the visible label and button stable while the accessible status changes", () => {
  const store = setup({ loaded: true, enabled: true, sourceId: "icloud" });
  const button = screen.getByRole("button", { name: "Reminders waiting Open Reminders settings" });
  for (const patch of [
    { busy: true },
    { busy: false, lastSyncedAt: 1_794_165_600_000 },
    { error: "Reminders is unavailable." },
    { error: null, enabled: false },
  ]) {
    act(() => store.set(appleRemindersSyncAtom, (sync) => ({ ...sync, ...patch })));
    expect(screen.getByRole("button", { name: /Open Reminders settings/ })).toBe(button);
    expect(button.querySelector(".app-status-reminders-label")?.textContent).toBe("Reminders");
    expect(button.title).toContain(screen.getByRole("status").textContent);
  }
});

it("keeps errors and uncertain creations visible as attention states", () => {
  const store = setup({ loaded: true, enabled: true, error: "Changes were preserved because the reminder changed." });
  const attention = screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" });
  expect(attention.dataset.attention).toBe("true");
  expect(attention.title).toContain("Changes were preserved");
  act(() =>
    store.set(appleRemindersSyncAtom, (sync) => ({
      ...sync,
      error: null,
      pendingCreate: {
        direction: "to-apple",
        taskId: "12345678-1234-4123-8123-123456789abc",
        path: "Task.md",
        fields: { calendarId: "list", title: "Task", completed: false },
      },
    })),
  );
  expect(screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" }).title).toContain(
    "interrupted",
  );
  act(() => store.set(appleRemindersSyncAtom, (sync) => ({ ...sync, busy: true })));
  expect(attention.dataset.attention).toBe("true");
  expect(attention.dataset.syncing).toBeUndefined();
  expect(screen.getByRole("status").textContent).toBe("Reminders need attention");
});

it("hides the previous workspace status while the next workspace is loading", () => {
  const store = setup({ loaded: true, enabled: true, lastSyncedAt: Date.now() });
  expect(screen.getByRole("button", { name: "Reminders synced Open Reminders settings" })).toBeTruthy();
  act(() => store.set(appleRemindersSyncAtom, { ...initialAppleRemindersSnapshot(), loaded: false }));
  expect(screen.queryByRole("status")).toBeNull();
});

it("does not display Reminders state on unsupported platforms", () => {
  const store = setup({ loaded: true, enabled: true });
  window.config = { ...previousConfig, isMacOS: false };
  act(() => store.set(appleRemindersSyncAtom, (sync) => ({ ...sync })));
  expect(screen.queryByRole("status")).toBeNull();
});

it("cannot show a previous workspace's success before the runtime resets its snapshot", () => {
  const store = setup({ loaded: true, enabled: true, lastSyncedAt: Date.now(), workspacePath: "/first" });
  window.config = { ...window.config, getMainDirectoryPathSync: () => "/second" };
  act(() => store.set(appleRemindersSyncAtom, (sync) => ({ ...sync })));
  expect(screen.queryByRole("status")).toBeNull();
});

it("shows interrupted container deletion as attention instead of a successful sync", () => {
  setup({
    loaded: true,
    enabled: true,
    lastSyncedAt: Date.now(),
    pendingContainerDeletion: {
      project: "Work",
      calendarId: "work",
      sourceId: "icloud",
      expectedTitle: "Work",
      direction: "to-obim",
      confirmed: false,
      tasks: [],
      expectedReminders: [],
      trashedPaths: [],
    },
  });
  const status = screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" });
  expect(status.title).toContain("deletion");
});
