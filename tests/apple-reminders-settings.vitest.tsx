import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider, type ExtractAtomValue } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppleRemindersSettings } from "../src/renderer/src/app/AppleRemindersSettings";
import {
  appleRemindersActionsAtom,
  appleRemindersSyncAtom,
} from "../src/renderer/src/features/reminders/useAppleRemindersSync";

afterEach(cleanup);

const setup = (overrides: Partial<ExtractAtomValue<typeof appleRemindersSyncAtom>> = {}) => {
  const store = createStore();
  store.set(appleRemindersSyncAtom, {
    ...store.get(appleRemindersSyncAtom),
    loaded: true,
    workspacePath: "/notes",
    projects: [{ name: "Research" }, { name: "Writing" }],
    lists: [
      { id: "research", title: "Research", sourceId: "cloud", sourceTitle: "iCloud" },
      { id: "writing", title: "Articles", sourceId: "cloud", sourceTitle: "iCloud" },
    ],
    mappings: [{ project: "Research", calendarId: "research" }],
    sourceId: "cloud",
    ...overrides,
  });
  const actions = {
    connect: vi.fn(async () => {}),
    setEnabled: vi.fn<(enabled: boolean) => Promise<void>>(async () => {}),
    setSyncNotes: vi.fn<(enabled: boolean) => Promise<void>>(async () => {}),
    setMapping: vi.fn<(project: string, calendarId: string | null) => Promise<void>>(async () => {}),
    syncNow: vi.fn(async () => {}),
    setSource: vi.fn<(sourceId: string) => Promise<void>>(async () => {}),
    resolvePending: vi.fn<(reminderId: string | null) => Promise<void>>(async () => {}),
    confirmRemoteDeletion: vi.fn<(project: string) => Promise<void>>(async () => {}),
    startSections: vi.fn(async () => {}),
    selectList: vi.fn<(calendarId: string) => Promise<void>>(async () => {}),
    createList: vi.fn<(title: string) => Promise<void>>(async () => {}),
  };
  store.set(appleRemindersActionsAtom, actions);
  render(
    <Provider store={store}>
      <AppleRemindersSettings />
    </Provider>,
  );
  return { store, actions, user: userEvent.setup() };
};

describe("Apple Reminders settings", () => {
  it("lets users keep notes separate while ordinary sync stays enabled", async () => {
    const { store, actions, user } = setup({ enabled: true });
    const notes = screen.getByRole("switch", { name: "Sync notes" });
    expect(notes.getAttribute("aria-checked")).toBe("true");
    await user.click(notes);
    expect(actions.setSyncNotes).toHaveBeenCalledWith(false);
    expect(actions.setEnabled).not.toHaveBeenCalled();
    act(() => store.set(appleRemindersSyncAtom, (value) => ({ ...value, syncNotes: false })));
    expect(notes.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText(/Existing text is kept in both apps/u)).toBeTruthy();
    await user.click(notes);
    expect(actions.setSyncNotes).toHaveBeenLastCalledWith(true);
  });

  it("reveals notes only while sync is enabled and preserves the preference when paused", () => {
    const { store, actions } = setup({ enabled: false, syncNotes: false });
    expect(screen.queryByRole("switch", { name: "Sync notes" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Apple Reminders sync" })).toBeTruthy();
    act(() => store.set(appleRemindersSyncAtom, (value) => ({ ...value, enabled: true })));
    expect(screen.getByRole("switch", { name: "Sync notes" }).getAttribute("aria-checked")).toBe("false");
    act(() => store.set(appleRemindersSyncAtom, (value) => ({ ...value, enabled: false })));
    expect(screen.queryByRole("switch", { name: "Sync notes" })).toBeNull();
    act(() => store.set(appleRemindersSyncAtom, (value) => ({ ...value, enabled: true })));
    expect(screen.getByRole("switch", { name: "Sync notes" }).getAttribute("aria-checked")).toBe("false");
    expect(actions.setSyncNotes).not.toHaveBeenCalled();
  });

  it("shows a failed preference save without changing the displayed choice", async () => {
    const { actions, user } = setup({ enabled: true });
    actions.setSyncNotes.mockRejectedValueOnce(new Error("Finish the pending Reminders operation first."));
    await user.click(screen.getByRole("switch", { name: "Sync notes" }));
    await waitFor(() => expect(screen.getByText("Finish the pending Reminders operation first.")).toBeTruthy());
    expect(screen.getByRole("switch", { name: "Sync notes" }).getAttribute("aria-checked")).toBe("true");
  });

  it("shows development legacy sync as paused and offers separate-list setup without personal controls", async () => {
    const { actions, user } = setup({
      mode: "legacy",
      enabled: false,
      legacyDevelopmentBlocked: true,
      ownerWorkspacePath: "/notes",
    });
    expect(screen.getByRole("status").textContent).toBe("Paused in development");
    const toggle = screen.getByRole("switch", { name: "Apple Reminders sync" }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText("The installed app’s connection is unchanged. Use a separate development list."),
    ).toBeTruthy();
    expect(screen.queryByText("Connection settings")).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Sync notes" })).toBeNull();
    const details = screen.getByText("Connection details").closest("details")!;
    expect(details.open).toBe(false);
    await user.click(screen.getByText("Connection details"));
    await user.click(screen.getByRole("button", { name: "Use one list with sections…" }));
    await user.click(screen.getByRole("button", { name: "Set up sections" }));
    await waitFor(() => expect(actions.startSections).toHaveBeenCalledOnce());
    expect(actions.setEnabled).not.toHaveBeenCalled();
    expect(actions.connect).not.toHaveBeenCalled();
  });
  it("keeps blocked deletion recovery visible while hiding unavailable migration and deletion actions", async () => {
    const { user, actions } = setup({
      mode: "legacy",
      enabled: false,
      legacyDevelopmentBlocked: true,
      lists: [],
      pendingContainerDeletion: {
        project: "Research",
        calendarId: "research",
        sourceId: "cloud",
        expectedTitle: "Research",
        direction: "to-obim",
        confirmed: false,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      },
    });
    expect(screen.getByRole("group", { name: "Project deletion recovery" }).textContent).toContain(
      "temporarily unavailable",
    );
    expect(screen.getByText("Review this saved deletion in the installed app.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm list deletion…" })).toBeNull();
    expect(screen.queryByLabelText("Reminders account: Reminders account")).toBeNull();
    expect(screen.getByText("Connection details").closest("details")!.open).toBe(false);
    await user.click(screen.getByText("Connection details"));
    expect(screen.queryByRole("button", { name: "Use one list with sections…" })).toBeNull();
    expect(actions.startSections).not.toHaveBeenCalled();
    expect(actions.confirmRemoteDeletion).not.toHaveBeenCalled();
  });
  it("requires an explicit single-list choice before section sync can be enabled", async () => {
    const { actions, user } = setup({
      mode: "sections",
      lists: [],
      mappings: [],
      availableLists: [
        { id: "personal", title: "Personal", sourceId: "cloud", sourceTitle: "iCloud" },
        { id: "test-root", title: "Obim Development", sourceId: "cloud", sourceTitle: "iCloud" },
        { id: "read-only", title: "Shared", sourceId: "cloud", sourceTitle: "iCloud", writable: false },
      ],
    });
    expect((screen.getByRole("switch", { name: "Apple Reminders sync" }) as HTMLButtonElement).disabled).toBe(true);
    expect(actions.selectList).not.toHaveBeenCalled();
    expect(screen.getByText(/Projects pair with sections in this list/u)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reminders list" }));
    expect(
      screen.getByRole("menuitemradio", { name: "Shared · iCloud (read-only)" }).getAttribute("aria-disabled"),
    ).toBe("true");
    await user.click(screen.getByRole("menuitemradio", { name: "Obim Development · iCloud" }));
    await waitFor(() => expect(actions.selectList).toHaveBeenCalledWith("test-root"));
    expect(actions.setEnabled).not.toHaveBeenCalled();
    expect(actions.setMapping).not.toHaveBeenCalled();
  });

  it("shows only the selected list in the running section connection summary", () => {
    setup({
      mode: "sections",
      enabled: true,
      listId: "test-root",
      rootList: { id: "test-root", title: "Obim", sourceId: "cloud", sourceTitle: "iCloud" },
      availableLists: [{ id: "test-root", title: "Obim", sourceId: "cloud", sourceTitle: "iCloud" }],
      mappings: [],
      lists: [],
      lastSyncedAt: Date.now(),
      ownerWorkspacePath: "/notes",
    });
    expect(screen.getByLabelText("Reminders list: Obim")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reminders list" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Create.*list/u })).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/^Synced at/u);
  });

  it("creates a section root list only after an explicit named setup action", async () => {
    const { actions, user } = setup({
      mode: "sections",
      lists: [],
      mappings: [],
      availableLists: [{ id: "existing", title: "Existing", sourceId: "cloud", sourceTitle: "iCloud" }],
    });
    expect(actions.createList).not.toHaveBeenCalled();
    const newList = screen.getByRole("button", { name: "Create a new list…" });
    await user.click(newList);
    const dialog = screen.getByRole("dialog", { name: "Create a Reminders list" });
    const descriptionId = dialog.getAttribute("aria-describedby");
    expect(document.getElementById(descriptionId ?? "")?.textContent).toContain("The list will be created in iCloud");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.activeElement).toBe(newList));
    await user.click(newList);
    const name = screen.getByRole("textbox", { name: "List name" });
    await user.clear(name);
    await user.type(name, "Temporary Obim Test");
    await user.click(screen.getByRole("button", { name: "Create list" }));
    await waitFor(() => expect(actions.createList).toHaveBeenCalledWith("Temporary Obim Test"));
    expect(actions.setEnabled).not.toHaveBeenCalled();
  });

  it("keeps an active legacy connection until the user pauses and explicitly chooses section setup", async () => {
    const { actions, store, user } = setup({ mode: "legacy", enabled: true });
    await user.click(screen.getByText("Project-list connection"));
    const setupButton = screen.getByRole("button", { name: "Use one list with sections…" }) as HTMLButtonElement;
    expect(setupButton.disabled).toBe(true);
    expect(actions.startSections).not.toHaveBeenCalled();
    await act(async () => store.set(appleRemindersSyncAtom, (snapshot) => ({ ...snapshot, enabled: false })));
    await user.click(setupButton);
    expect(screen.getByRole("dialog", { name: "Set up project sections?" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Set up sections" }));
    await waitFor(() => expect(actions.startSections).toHaveBeenCalledOnce());
    expect(actions.setEnabled).not.toHaveBeenCalled();
  });

  it("waits for an explicit connection and shows permission errors", async () => {
    const { actions, user } = setup({ lists: [], mappings: [], sourceId: undefined });
    expect(actions.connect).not.toHaveBeenCalled();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByLabelText(/Owning workspace|Workspace to connect|Reminders account/)).toBeNull();
    expect(screen.queryByText("Connection settings")).toBeNull();
    actions.connect.mockRejectedValueOnce(new Error("Allow Reminders access in System Settings."));
    await user.click(screen.getByRole("button", { name: "Connect Reminders" }));
    expect(actions.connect).toHaveBeenCalledOnce();
    expect((await screen.findByRole("alert")).textContent).toBe("Allow Reminders access in System Settings.");
    expect(actions.setEnabled).not.toHaveBeenCalled();
  });

  it("reveals the connected panel without automatically enabling sync", async () => {
    const { actions, store, user } = setup({ lists: [], mappings: [], sourceId: undefined });
    actions.connect.mockImplementationOnce(async () => {
      store.set(appleRemindersSyncAtom, {
        ...store.get(appleRemindersSyncAtom),
        sourceId: "cloud",
        lists: [{ id: "research", title: "Research", sourceId: "cloud", sourceTitle: "iCloud" }],
      });
    });
    await user.click(screen.getByRole("button", { name: "Connect Reminders" }));
    expect(screen.getByRole("switch", { name: "Apple Reminders sync" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect Reminders" })).toBeNull();
    expect(actions.setEnabled).not.toHaveBeenCalled();
  });

  it("shows a compact account and workspace summary without unnecessary controls", async () => {
    const { actions, store, user } = setup();
    expect(screen.queryByLabelText("Reminders account: iCloud")).toBeNull();
    expect(screen.queryByLabelText("Workspace to connect: notes")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reminders account" })).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText("Research")).toBeNull();
    expect(screen.queryByText("Writing")).toBeNull();
    expect(screen.queryByRole("button", { name: /Create.*list|Sync now|Refresh lists/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Project connection recovery" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reconnect / })).toBeNull();
    expect(actions.setMapping).not.toHaveBeenCalled();
    await user.click(screen.getByRole("switch", { name: "Apple Reminders sync" }));
    await waitFor(() => expect(actions.setEnabled).toHaveBeenCalledWith(true));
    act(() => store.set(appleRemindersSyncAtom, (value) => ({ ...value, enabled: true })));
    expect(screen.getByLabelText("Reminders account: iCloud")).toBeTruthy();
    expect(screen.getByLabelText("Workspace to connect: notes")).toBeTruthy();
    expect(actions.setMapping).not.toHaveBeenCalled();
  });

  it("keeps active settings quiet and retains the full sync date in a tooltip", () => {
    const lastSyncedAt = new Date("2026-11-03T12:19:04Z").getTime();
    setup({ enabled: true, ownerWorkspacePath: "/notes", lastSyncedAt });
    const status = screen.getByRole("status");
    expect(status.textContent).toBe(
      `Synced at ${new Date(lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
    );
    expect(status.title).toBe(`Last synced ${new Date(lastSyncedAt).toLocaleString()}.`);
    expect(screen.queryByText("Connection settings")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reminders account" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect workspace" })).toBeNull();
  });

  it("can reconnect a remembered paused account after its catalog has been cleared", async () => {
    const { actions, user } = setup({ lists: [], ownerWorkspacePath: "/notes" });
    expect(screen.getByLabelText("Owning workspace: notes")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Reconnect to check this account");
    const toggle = screen.getByRole("switch", { name: "Apple Reminders sync" }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Reconnect" }));
    await waitFor(() => expect(actions.connect).toHaveBeenCalledOnce());
    expect(actions.setEnabled).not.toHaveBeenCalled();
  });

  it("still allows pausing when an enabled account is unavailable", async () => {
    const { actions, user } = setup({ lists: [], enabled: true, error: "Reminders access was denied." });
    const toggle = screen.getByRole("switch", { name: "Apple Reminders sync" }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);
    expect(screen.getByRole("alert").textContent).toBe("Reminders access was denied.");
    await user.click(toggle);
    await waitFor(() => expect(actions.setEnabled).toHaveBeenCalledWith(false));
  });

  it("shows manual pairing only for a connection that needs repair and protects occupied lists", async () => {
    const { actions, user } = setup({
      mappings: [
        { project: "Research", calendarId: "research" },
        { project: "Writing", calendarId: "writing", detached: true },
      ],
    });
    expect(screen.getByRole("status").textContent).toBe("Needs attention");
    expect(screen.queryByRole("button", { name: "Reconnect Research" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Create.*list/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Reconnect Writing" }));
    const inUse = screen.getByRole("menuitemradio", { name: "Research · iCloud (linked to Research)" });
    expect(inUse.getAttribute("aria-disabled")).toBe("true");
    await user.click(screen.getByRole("menuitemradio", { name: "Articles · iCloud" }));
    await waitFor(() => expect(actions.setMapping).toHaveBeenCalledWith("Writing", "writing"));
    expect(actions.setEnabled).not.toHaveBeenCalled();
  });

  it("offers a paused pair's existing list without creating another list", async () => {
    const { actions, user } = setup({ mappings: [{ project: "Research", calendarId: "research", detached: true }] });
    await user.click(screen.getByRole("button", { name: "Resume pair" }));
    await waitFor(() => expect(actions.setMapping).toHaveBeenCalledWith("Research", "research"));
    expect(screen.queryByRole("button", { name: /Create.*list/ })).toBeNull();
  });

  it("keeps read-only and other-account lists out of repair choices", async () => {
    const { user, actions } = setup({
      mappings: [{ project: "Research", calendarId: "gone" }],
      lists: [
        { id: "research", title: "Research", sourceId: "cloud", sourceTitle: "iCloud" },
        { id: "readonly", title: "Shared", sourceId: "cloud", sourceTitle: "iCloud", writable: false },
        { id: "foreign", title: "Work", sourceId: "other", sourceTitle: "Other account" },
      ],
    });
    await user.click(screen.getByRole("button", { name: "Reconnect Research" }));
    const readonly = screen.getByRole("menuitemradio", { name: "Shared · iCloud (read-only)" });
    expect(readonly.getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByRole("menuitemradio", { name: "Work · Other account" })).toBeNull();
    await user.click(readonly);
    expect(actions.setMapping).not.toHaveBeenCalled();
  });

  it("does not turn a confirmed deletion into a pairing repair", () => {
    setup({
      enabled: true,
      mappings: [{ project: "Research", calendarId: "research", detached: true }],
      pendingContainerDeletion: {
        project: "Research",
        calendarId: "research",
        sourceId: "cloud",
        expectedTitle: "Research",
        direction: "to-apple",
        confirmed: true,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      },
    });
    expect(screen.queryByRole("group", { name: "Project connection recovery" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Reconnect / })).toBeNull();
    expect(screen.getByRole("button", { name: "Resume deletion" })).toBeTruthy();
  });

  it("treats retired pairs as completed rather than repairs", () => {
    setup({ mappings: [{ project: "Retired project", calendarId: "gone", detached: true, deleted: true }] });
    expect(screen.queryByText("Retired project")).toBeNull();
    expect(screen.queryByRole("group", { name: "Project connection recovery" })).toBeNull();
  });

  it("retains the saved connection and blocks repeated repair while a save is pending", async () => {
    const { actions, user } = setup({ mappings: [{ project: "Research", calendarId: "gone" }] });
    let fail!: (cause: Error) => void;
    actions.setMapping.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject;
        }),
    );
    await user.click(screen.getByRole("button", { name: "Reconnect Research" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Research · iCloud" }));
    const picker = screen.getByRole("button", { name: "Reconnect Research" }) as HTMLButtonElement;
    expect(picker.disabled).toBe(true);
    expect(picker.textContent).toContain("Choose existing list");
    await user.click(picker);
    expect(actions.setMapping).toHaveBeenCalledOnce();
    fail(new Error("Could not save the connection."));
    expect((await screen.findByRole("alert")).textContent).toBe("Could not save the connection.");
    expect(picker.textContent).toContain("Choose existing list");
    expect(picker.disabled).toBe(false);
  });

  it("exposes retry only when sync reports a problem", async () => {
    const { actions, user } = setup({ enabled: true, error: "Reminders is temporarily unavailable." });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(actions.syncNow).toHaveBeenCalledOnce());
    expect(screen.queryByRole("button", { name: /Reconnect / })).toBeNull();
  });

  it("keeps workspace handoff out of the normal connected view", async () => {
    const { store, user } = setup({ ownerWorkspacePath: "/notes" });
    const details = screen.getByText("Connection settings").closest("details")!;
    expect(details.open).toBe(false);
    await user.click(screen.getByText("Connection settings"));
    expect(details.open).toBe(true);
    expect(screen.getByRole("button", { name: "Disconnect workspace" })).toBeTruthy();
    act(() => store.set(appleRemindersSyncAtom, { ...store.get(appleRemindersSyncAtom), enabled: true }));
    await waitFor(() => expect(screen.queryByText("Connection settings")).toBeNull());
  });

  it("selects the account whose projects and lists will synchronize", async () => {
    const { actions, user } = setup({
      lists: [
        { id: "research", title: "Research", sourceId: "cloud", sourceTitle: "iCloud" },
        { id: "work", title: "Work", sourceId: "exchange", sourceTitle: "Work account" },
      ],
    });
    await user.click(screen.getByText("Connection settings"));
    await user.click(screen.getByRole("button", { name: "Reminders account" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Work account" }));
    await waitFor(() => expect(actions.setSource).toHaveBeenCalledWith("exchange"));
    expect(screen.queryByRole("switch", { name: "Sync notes" })).toBeNull();
  });

  it("offers the only available account when the saved account no longer exists", async () => {
    const { actions, user } = setup({ sourceId: "removed-account", mappings: [] });
    const toggle = screen.getByRole("switch", { name: "Apple Reminders sync" }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Needs attention");
    expect(screen.getByText("Connection settings").closest("details")!.open).toBe(true);
    await user.click(screen.getByRole("button", { name: "Reminders account" }));
    await user.click(screen.getByRole("menuitemradio", { name: "iCloud" }));
    await waitFor(() => expect(actions.setSource).toHaveBeenCalledWith("cloud"));
    expect(actions.setEnabled).not.toHaveBeenCalled();
  });

  it("requires confirmation before retrying an uncertain reminder creation", async () => {
    const { actions, user } = setup({
      pendingCreate: {
        direction: "to-apple",
        taskId: "12345678-1234-4123-8123-123456789abc",
        path: "Task.md",
        fields: { calendarId: "research", title: "Read a paper", completed: false },
      },
      pendingReminders: [{ id: "new-apple-id", calendarId: "research", title: "Read a paper", completed: false }],
    });
    await user.click(screen.getByRole("button", { name: "Retry creation…" }));
    expect(actions.resolvePending).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Retry reminder creation?" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry creation" }));
    await waitFor(() => expect(actions.resolvePending).toHaveBeenCalledWith(null));
  });

  it("lets the user link the existing reminder after an interrupted creation", async () => {
    const { actions, user } = setup({
      pendingCreate: {
        direction: "to-apple",
        taskId: "12345678-1234-4123-8123-123456789abc",
        path: "Task.md",
        fields: { calendarId: "research", title: "Read a paper", completed: false },
      },
      pendingReminders: [{ id: "new-apple-id", calendarId: "research", title: "Read a paper", completed: false }],
    });
    await user.click(screen.getByRole("button", { name: "Link reminder from interrupted creation" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Read a paper" }));
    await waitFor(() => expect(actions.resolvePending).toHaveBeenCalledWith("new-apple-id"));
  });

  it("prevents enabling an account which belongs to another workspace", async () => {
    const previous = window.api;
    window.api = { ...previous, getRemindersAccountOwnership: vi.fn(async () => ({ ownerWorkspacePath: "/other" })) };
    try {
      const { actions, user } = setup();
      await waitFor(() => expect(screen.getByText("other")).toBeTruthy());
      const toggle = screen.getByRole("switch", { name: "Apple Reminders sync" }) as HTMLButtonElement;
      expect(toggle.disabled).toBe(true);
      await user.click(toggle);
      expect(actions.setEnabled).not.toHaveBeenCalled();
    } finally {
      window.api = previous;
    }
  });

  it("requires explicit confirmation before removing a project for a missing Apple list", async () => {
    const { actions, user } = setup({
      enabled: true,
      pendingContainerDeletion: {
        project: "Research",
        calendarId: "research",
        sourceId: "cloud",
        expectedTitle: "Research",
        direction: "to-obim",
        confirmed: false,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      },
    });
    expect(actions.confirmRemoteDeletion).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm list deletion…" }));
    expect(screen.getByRole("dialog", { name: "Remove the matching Obim project?" })).toBeTruthy();
    expect(actions.confirmRemoteDeletion).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove Obim project" }));
    await waitFor(() => expect(actions.confirmRemoteDeletion).toHaveBeenCalledWith("Research"));
  });

  it("names the Apple data being removed when an Obim project is missing", async () => {
    const { actions, user } = setup({
      enabled: true,
      projects: [{ name: "Writing" }],
      mappings: [{ project: "Research", calendarId: "research", detached: true }],
      pendingContainerDeletion: {
        project: "Research",
        calendarId: "research",
        sourceId: "cloud",
        expectedTitle: "Research",
        direction: "to-apple",
        confirmed: false,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      },
    });
    expect(screen.queryByRole("button", { name: "Confirm list deletion…" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect Research" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Confirm project deletion…" }));
    const dialog = screen.getByRole("dialog", { name: "Remove the matching Apple list?" });
    expect(dialog.textContent).toContain("Its Apple list and its reminders will be removed.");
    expect(actions.confirmRemoteDeletion).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Delete Apple list" }));
    await waitFor(() => expect(actions.confirmRemoteDeletion).toHaveBeenCalledWith("Research"));
  });

  it("keeps deletion confirmation open when safe recovery rejects the action", async () => {
    const { actions, user } = setup({
      enabled: true,
      pendingContainerDeletion: {
        project: "Research",
        calendarId: "research",
        sourceId: "cloud",
        expectedTitle: "Research",
        direction: "to-obim",
        confirmed: false,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      },
    });
    actions.confirmRemoteDeletion.mockRejectedValueOnce(new Error("A moved task still needs review."));
    await user.click(screen.getByRole("button", { name: "Confirm list deletion…" }));
    await user.click(screen.getByRole("button", { name: "Remove Obim project" }));
    expect((await screen.findByRole("alert")).textContent).toBe("A moved task still needs review.");
    expect(screen.getByRole("dialog", { name: "Remove the matching Obim project?" })).toBeTruthy();
    expect(actions.confirmRemoteDeletion).toHaveBeenCalledOnce();
  });

  it("keeps a saved deletion visible with no catalog but requires sync before review", () => {
    setup({
      lists: [],
      pendingContainerDeletion: {
        project: "Research",
        calendarId: "research",
        sourceId: "cloud",
        expectedTitle: "Research",
        direction: "to-obim",
        confirmed: false,
        tasks: [],
        expectedReminders: [],
        trashedPaths: [],
      },
    });
    expect(screen.getByRole("group", { name: "Project deletion recovery" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeTruthy();
    const review = screen.getByRole("button", { name: "Confirm list deletion…" }) as HTMLButtonElement;
    expect(review.disabled).toBe(true);
    expect(screen.getByText("Turn on sync to review or resume this deletion.")).toBeTruthy();
  });
});
