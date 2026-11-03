import { act, cleanup, render, screen } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { AppleRemindersRequest, AppleRemindersResponse } from "../src/shared/apple-reminders";
import type { RemindersSyncState } from "../src/shared/reminders-sync";
import type { TaskBoardTask } from "../src/renderer/src/features/task-board/taskBoardModel";
import { createTaskMarkdown, parseTaskMarkdown } from "../src/renderer/src/features/task-board/taskBoardFiles";
import {
  readRemindersSyncId,
  setRemindersSyncId,
  taskReminderFields,
} from "../src/renderer/src/features/reminders/remindersSync";
import { remindersContentHash } from "../src/shared/reminders-sync";
import { RemindersSyncStatus } from "../src/renderer/src/app/RemindersSyncStatus";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { taskBoardProjectMutationCountAtom } from "../src/renderer/src/store/taskBoardProjectMutationStore";
import {
  beginWorkspaceTransition,
  waitForWorkspaceActivity,
  isWorkspaceTransitionActive,
  pdfLinkEditGateAtom,
} from "../src/renderer/src/store/workspaceTransitionStore";

const mocks = vi.hoisted(() => ({
  path: "/notes",
  tasks: [] as TaskBoardTask[],
  loading: false,
  source: "",
  create: vi.fn(),
  mutate: vi.fn(),
  read: vi.fn(),
  refresh: vi.fn(async () => {}),
  publish: vi.fn(),
  projectCreate: vi.fn(async (input: { name: string }) => input),
  projectRename: vi.fn(async () => true),
  persistConfig: vi.fn(async () => true),
  subscribe: vi.fn<(listener: () => void) => () => void>(() => () => {}),
}));
vi.mock("@renderer/config", () => ({
  getWorkspacePath: () => mocks.path,
  getTaskCreationDirectory: async () => "Tasks",
}));
vi.mock("@renderer/features/task-board/taskBoardWorkspace", () => ({
  useTaskBoardWorkspace: () => ({
    discoveredTasks: mocks.tasks,
    configuredProjects: [{ name: "Research", colorId: "teal" }],
    hasLoaded: true,
    isLoading: mocks.loading,
    error: null,
    configStatus: "valid",
    getSnapshot: () => ({
      discoveredTasks: mocks.tasks,
      configuredProjects: [{ name: "Research", colorId: "teal" }],
      hasLoaded: true,
      isLoading: mocks.loading,
      error: null,
      configStatus: "valid",
      projectRecovery: null,
    }),
    subscribe: mocks.subscribe,
    publishTaskSource: mocks.publish,
    refresh: mocks.refresh,
    persistConfig: mocks.persistConfig,
  }),
}));
vi.mock("@renderer/features/task-board/useTaskActions", () => ({
  useTaskFileMutation: () => ({ mutateTaskFile: mocks.mutate }),
}));
vi.mock("@renderer/features/task-board/useTaskBoardProjects", () => ({
  useTaskBoardProjects: () => ({ createProject: mocks.projectCreate, updateProject: mocks.projectRename }),
}));
vi.mock("@renderer/features/files/workspaceFileService", () => ({
  readTextFile: mocks.read,
  createFile: mocks.create,
}));

import {
  appleRemindersActionsAtom,
  appleRemindersSyncAtom,
  useAppleRemindersSync,
} from "../src/renderer/src/features/reminders/useAppleRemindersSync";

const ID = "7d946bcd-a8f3-41d0-933f-af87d5bc9213";
const lists = [{ id: "a", title: "Research", sourceId: "icloud", sourceTitle: "iCloud" }];
const state = (enabled = true): RemindersSyncState => ({
  version: 2,
  enabled,
  sourceId: "icloud",
  mappings: [{ project: "Research", calendarId: "a", baseProject: "Research", baseTitle: "Research" }],
  links: {},
});
const deletionPlan = (): NonNullable<RemindersSyncState["pendingContainerDeletion"]> => ({
  project: "Research",
  calendarId: "a",
  sourceId: "icloud",
  expectedTitle: "Research",
  direction: "to-obim",
  confirmed: false,
  tasks: [],
  expectedReminders: [],
  trashedPaths: [],
});
const file = {
  id: "paper",
  path: "/notes/paper.md",
  relativePath: "paper.md",
  filename: "paper",
  isDirectory: false as const,
  mimeType: "text/markdown",
};
const Hook = () => {
  useAppleRemindersSync();
  return <RemindersSyncStatus />;
};
const mount = async (
  saved = state(),
  apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    async () => ({
      success: true,
      snapshot: { lists, reminders: [] },
    }),
  ),
  ownerWorkspacePath = "/notes",
) => {
  const store = createStore();
  let persisted = structuredClone(saved);
  const write = vi.fn<(path: string, state: RemindersSyncState, expectedIntents?: string[]) => Promise<void>>(
    async (path, next) => {
      expect(path).toBe("/notes");
      persisted = structuredClone(next);
    },
  );
  Object.assign(window, {
    config: { isMacOS: true },
    api: {
      appleReminders: apple,
      getRemindersAccountOwnership: async () => ({ ownerWorkspacePath }),
      readRemindersSyncState: async () => structuredClone(persisted),
      writeRemindersSyncState: write,
      remindersTaskFileExists: async () => true,
    },
  });
  await act(async () => {
    render(
      <Provider store={store}>
        <Hook />
      </Provider>,
    );
  });
  return { store, apple, write, actions: () => store.get(appleRemindersActionsAtom)! };
};

beforeEach(() => {
  Object.defineProperty(globalThis.crypto, "subtle", { configurable: true, value: webcrypto.subtle });
  vi.useFakeTimers();
  mocks.path = "/notes";
  mocks.tasks = [];
  mocks.loading = false;
  mocks.source = setRemindersSyncId(createTaskMarkdown({ taskName: "Read paper", project: "Research" }), ID);
  mocks.read.mockImplementation(async () => ({ success: true, content: mocks.source }));
  mocks.mutate.mockImplementation(async (_task: TaskBoardTask, transform: (source: string) => string) => {
    mocks.source = transform(mocks.source);
    return { success: true };
  });
  mocks.create.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("disabled sync never requests permission until Connect is explicitly invoked", async () => {
  const h = await mount(state(false));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(31_000);
  });
  expect(h.apple).not.toHaveBeenCalled();
  await act(async () => {
    await h.actions().connect();
  });
  expect(h.apple).toHaveBeenCalledWith({ type: "snapshot", calendarIds: [], requestAccess: true }, "/notes");
  expect(h.store.get(appleRemindersSyncAtom).lists).toEqual(lists);
  expect(h.write).not.toHaveBeenCalled();
});

test("an account owned by another workspace cannot trigger automatic native reads or writes", async () => {
  const h = await mount(state(), undefined, "/another-workspace");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.apple).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(h.store.get(appleRemindersSyncAtom).ownerWorkspacePath).toBe("/another-workspace");
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/not bound to this workspace/u);
});

test.each([0, 5000])(
  "new task creation with %ims native latency never publishes a recovery warning",
  async (latency) => {
    mocks.source = createTaskMarkdown({ taskName: "Read paper", project: "Research" });
    mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
    const native = { id: "created-native", calendarId: "a", title: "Read paper", completed: false };
    const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
      if (request.type === "upsert") {
        const taskId = readRemindersSyncId(mocks.source);
        expect(taskId).toBeTruthy();
        expect(h.write.mock.calls.at(-1)![1].pendingCreate?.taskId).toBe(taskId);
        if (latency) await new Promise((resolve) => setTimeout(resolve, latency));
        return { success: true, reminder: native };
      }
      return { success: true, snapshot: { lists, reminders: [] } };
    });
    const h = await mount(state(), apple);
    const warnings: boolean[] = [];
    const unsubscribe = h.store.sub(appleRemindersSyncAtom, () => {
      const snapshot = h.store.get(appleRemindersSyncAtom);
      warnings.push(Boolean(snapshot.error || snapshot.pendingCreate || snapshot.pendingContainerDeletion));
    });
    let operation!: Promise<void>;
    await act(async () => {
      operation = h.actions().syncNow();
      await vi.advanceTimersByTimeAsync(0);
    });
    if (latency) {
      expect(h.store.get(appleRemindersSyncAtom).busy).toBe(true);
      expect(screen.getByRole("button", { name: "Syncing reminders… Open Reminders settings" }).dataset.syncing).toBe(
        "true",
      );
      expect(screen.queryByRole("button", { name: "Reminders need attention Open Reminders settings" })).toBeNull();
    }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(latency);
      await operation;
    });
    unsubscribe();
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings).not.toContain(true);
    expect(
      screen.getByRole("button", { name: "Reminders synced Open Reminders settings" }).dataset.attention,
    ).toBeUndefined();
    const taskId = readRemindersSyncId(mocks.source)!;
    expect(mocks.mutate).toHaveBeenCalledOnce();
    expect(h.write.mock.calls.at(-1)![1].links[taskId].reminderId).toBe(native.id);
    expect(h.write.mock.calls.at(-1)![1].pendingCreate).toBeUndefined();
  },
);

test("a failed native creation exposes its durable recovery journal and real error", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  let release!: (response: AppleRemindersResponse) => void;
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type === "upsert") {
      expect(h.write.mock.calls.at(-1)![1].pendingCreate?.taskId).toBe(ID);
      return new Promise((resolve) => {
        release = resolve;
      });
    }
    return { success: true, snapshot: { lists, reminders: [] } };
  });
  const h = await mount(state(), apple);
  let operation!: Promise<void>;
  await act(async () => {
    operation = h.actions().syncNow();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(h.store.get(appleRemindersSyncAtom).pendingCreate).toBeUndefined();
  expect(screen.getByRole("button", { name: "Syncing reminders… Open Reminders settings" })).toBeTruthy();
  await act(async () => {
    release({ success: false, error: "Reminders is unavailable." });
    await operation;
  });
  const snapshot = h.store.get(appleRemindersSyncAtom);
  expect(snapshot.busy).toBe(false);
  expect(snapshot.error).toBe("Reminders is unavailable.");
  expect(snapshot.pendingCreate?.taskId).toBe(ID);
  expect(h.write.mock.calls.at(-1)![1].pendingCreate).toEqual(snapshot.pendingCreate);
  const attention = screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" });
  expect(attention.dataset.attention).toBe("true");
  expect(attention.title).toContain("Reminders is unavailable.");
});

test("an existing interrupted creation stays visible throughout automatic retry", async () => {
  const saved = state();
  saved.pendingCreate = {
    direction: "to-apple",
    taskId: ID,
    path: file.relativePath,
    fields: { calendarId: "a", title: "Read paper", completed: false },
  };
  let release!: (response: AppleRemindersResponse) => void;
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>();
  apple.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  apple.mockImplementation(async () => ({ success: true, snapshot: { lists, reminders: [] } }));
  const h = await mount(saved, apple);
  const attention = () => screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" });
  expect(attention().dataset.attention).toBe("true");
  const unresolved: boolean[] = [];
  const unsubscribe = h.store.sub(appleRemindersSyncAtom, () => {
    unresolved.push(Boolean(h.store.get(appleRemindersSyncAtom).pendingCreate));
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).busy).toBe(true);
  expect(attention().dataset.attention).toBe("true");
  expect(attention().dataset.syncing).toBeUndefined();
  await act(async () => {
    release({ success: true, snapshot: { lists, reminders: [] } });
  });
  unsubscribe();
  expect(unresolved).not.toContain(false);
  expect(h.store.get(appleRemindersSyncAtom).busy).toBe(false);
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/creation.*interrupted/u);
  expect(attention().dataset.attention).toBe("true");
  expect(apple.mock.calls.every(([request]) => request.type === "snapshot")).toBe(true);
});

test("a real catalog error stays visible through automatic retry and clears only after clean sync", async () => {
  const message = "Apple Reminders account is temporarily unavailable.";
  let response: "failure" | "deferred" | "success" = "failure";
  let release!: (result: AppleRemindersResponse) => void;
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async () => {
    if (response === "deferred")
      return new Promise((resolve) => {
        release = resolve;
      });
    return response === "failure"
      ? { success: false, error: message }
      : { success: true, snapshot: { lists, reminders: [] } };
  });
  const h = await mount(state(), apple);
  await act(async () => {
    await h.actions().syncNow();
  });
  expect(h.store.get(appleRemindersSyncAtom).pendingCreate).toBeUndefined();
  expect(h.store.get(appleRemindersSyncAtom).error).toBe(message);
  const attention = () => screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" });
  expect(attention().title).toContain(message);
  const errors: Array<string | null> = [];
  const unsubscribe = h.store.sub(appleRemindersSyncAtom, () => {
    errors.push(h.store.get(appleRemindersSyncAtom).error);
  });
  response = "deferred";
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).busy).toBe(true);
  expect(attention().dataset.attention).toBe("true");
  expect(attention().title).toContain(message);
  await act(async () => {
    release({ success: false, error: message });
  });
  unsubscribe();
  expect(h.store.get(appleRemindersSyncAtom).busy).toBe(false);
  expect(errors.length).toBeGreaterThan(0);
  expect(errors.every((error) => error === message)).toBe(true);
  expect(attention().title).toContain(message);
  response = "success";
  await act(async () => {
    await h.actions().syncNow();
  });
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  expect(
    screen.getByRole("button", { name: "Reminders synced Open Reminders settings" }).dataset.attention,
  ).toBeUndefined();
});

test("project reconciliation warnings survive a completed native task sync", async () => {
  const saved = state();
  saved.mappings[0].calendarId = "missing-list";
  const h = await mount(saved);
  await act(async () => {
    await h.actions().syncNow();
  });
  const snapshot = h.store.get(appleRemindersSyncAtom);
  expect(snapshot.lastSyncedAt).not.toBeNull();
  expect(snapshot.error).toMatch(/missing on one side/u);
  expect(snapshot.pendingContainerDeletion?.calendarId).toBe("missing-list");
  expect(screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" }).title).toContain(
    snapshot.error,
  );
  expect(h.apple.mock.calls.every(([request]) => request.type === "snapshot")).toBe(true);
});

test.each(["paused", "loading", "project-operation"])(
  "a %s sync skip preserves its unresolved error",
  async (reason) => {
    const h = await mount(state(reason !== "paused"));
    const message = "Reminders changes still need review.";
    act(() => {
      h.store.set(appleRemindersSyncAtom, (snapshot) => ({ ...snapshot, error: message }));
      if (reason === "loading") mocks.loading = true;
      if (reason === "project-operation") h.store.set(taskBoardProjectMutationCountAtom, 1);
    });
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toBe(message);
    expect(screen.getByRole("button", { name: "Reminders need attention Open Reminders settings" }).title).toContain(
      message,
    );
    expect(h.apple).not.toHaveBeenCalled();
  },
);

test("whole linked project deletion removes its Apple list and guards editor input while notes move to Trash", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const native = { id: "r1", revision: "123", calendarId: "a", title: "Read paper", completed: false };
  const saved = state();
  saved.links[ID] = {
    path: file.relativePath,
    reminderId: "r1",
    revision: "123",
    sourceHash: await remindersContentHash(mocks.source),
    base: taskReminderFields(mocks.tasks[0], "a"),
  };
  const events: string[] = [];
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    async (request) => {
      if (request.type === "delete-list") {
        expect(h.write.mock.calls.at(-1)![1].pendingContainerDeletion?.confirmed).toBe(true);
        expect(h.store.get(appleRemindersSyncAtom).pendingContainerDeletion).toBeUndefined();
        expect(screen.queryByRole("button", { name: "Reminders need attention Open Reminders settings" })).toBeNull();
        events.push("delete-list");
        return { success: true };
      }
      return { success: true, snapshot: { lists, sources: [{ id: "icloud", title: "iCloud" }], reminders: [native] } };
    },
  );
  const h = await mount(saved, apple);
  const trash = vi.fn(async (_workspacePath: string, path: string, hash: string) => {
    expect(_workspacePath).toBe("/notes");
    expect(path).toBe(file.relativePath);
    expect(hash).toBe(saved.links[ID].sourceHash);
    expect(isWorkspaceTransitionActive()).toBe(true);
    expect(h.store.get(pdfLinkEditGateAtom)).toBe(true);
    events.push("trash");
    mocks.tasks = [];
    return { success: true as const };
  });
  window.api.trashRemindersTaskFile = trash;
  await act(async () => expect(await h.actions().deleteProject!("Research")).toBe(true));
  expect(events).toEqual(["delete-list", "trash"]);
  expect(mocks.persistConfig).toHaveBeenCalledOnce();
  expect(h.store.get(appleRemindersSyncAtom).pendingContainerDeletion).toBeUndefined();
  expect(h.store.get(appleRemindersSyncAtom).mappings[0].deleted).toBe(true);
  expect(isWorkspaceTransitionActive()).toBe(false);
  expect(apple.mock.calls.some(([request]) => request.type === "upsert")).toBe(false);
});

test("a started native mutation is drained before workspace handoff and cannot continue in the next workspace", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  let release!: (response: AppleRemindersResponse) => void;
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    async (request) => {
      if (request.type === "upsert")
        return new Promise((resolve) => {
          release = resolve;
        });
      return { success: true, snapshot: { lists, reminders: [] } };
    },
  );
  const h = await mount(state(), apple);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(apple.mock.calls.some(([request]) => request.type === "upsert")).toBe(true);
  let drained = false;
  const waiting = waitForWorkspaceActivity().then(() => {
    drained = true;
  });
  await Promise.resolve();
  expect(drained).toBe(false);
  const lease = beginWorkspaceTransition(h.store, "Switching workspace");
  expect(lease).not.toBeNull();
  try {
    const writesBefore = h.write.mock.calls.length;
    await act(async () => {
      release({
        success: true,
        reminder: { id: "created-native", calendarId: "a", title: "Read paper", completed: false },
      });
      await waiting;
    });
    expect(drained).toBe(true);
    expect(h.write.mock.calls.length).toBe(writesBefore);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(apple.mock.calls.every(([, workspacePath]) => workspacePath === "/notes")).toBe(true);
  } finally {
    lease?.release();
  }
});

test("automatic sync never asks for permission and skips a note that became dirty during the native read", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  let release!: (response: AppleRemindersResponse) => void;
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>();
  apple.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  apple.mockImplementation(async () => ({ success: true, snapshot: { lists, reminders: [] } }));
  const h = await mount(state(), apple);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(apple.mock.calls[0][0]).toEqual({ type: "snapshot", calendarIds: [], includeReadOnlyLists: true });
  act(() =>
    h.store.set(fileBuffersByPathAtom, {
      [file.path]: { savedText: mocks.source, editorText: `${mocks.source}\nDraft` },
    }),
  );
  await act(async () => {
    release({ success: true, snapshot: { lists, reminders: [] } });
  });
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(apple.mock.calls.every(([request]) => request.type === "snapshot")).toBe(true);
  expect(h.write).not.toHaveBeenCalled();
});

test("project mapping changes wait for a running sync and remain allowed during the project transaction", async () => {
  let release!: (response: AppleRemindersResponse) => void;
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const h = await mount(state(), apple);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).busy).toBe(true);
  act(() => h.store.set(taskBoardProjectMutationCountAtom, 1));
  let renamed!: Promise<void>;
  act(() => {
    renamed = h.actions().renameProject!("Research", "Writing");
  });
  expect(h.write).not.toHaveBeenCalled();
  await act(async () => {
    release({ success: true, snapshot: { lists, reminders: [] } });
    await renamed;
  });
  expect(h.write).toHaveBeenCalledWith(
    "/notes",
    expect.objectContaining({
      mappings: [expect.objectContaining({ project: "Writing", calendarId: "a", baseProject: "Research" })],
    }),
    [],
  );
  expect(h.store.get(appleRemindersSyncAtom).busy).toBe(false);
});

test("a workspace switch during the native read prevents task and settings writes", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  let release!: (response: AppleRemindersResponse) => void;
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const h = await mount(state(), apple);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  mocks.path = "/other";
  await act(async () => {
    release({ success: true, snapshot: { lists, reminders: [] } });
  });
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
});

test("phone imports plan a distinct filename without saving the open note", async () => {
  mocks.create.mockImplementationOnce(async (directory: string, filename: string) => {
    expect(h.write.mock.calls.at(-1)![1].pendingCreate?.direction).toBe("to-obim");
    expect(h.store.get(appleRemindersSyncAtom).pendingCreate).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Reminders need attention Open Reminders settings" })).toBeNull();
    return {
      success: true,
      file: {
        ...file,
        path: `${directory}/${filename}`,
        relativePath: `Tasks/${filename}`,
        filename,
      },
    };
  });
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    async (request) => {
      if (request.type === "snapshot")
        return {
          success: true,
          snapshot: {
            lists,
            reminders: request.calendarIds.length
              ? [{ id: "r1", externalId: "server-r1", calendarId: "a", title: "Read paper", completed: false }]
              : [],
          },
        };
      throw new Error("Imported reminder already has an identity.");
    },
  );
  const h = await mount(state(), apple);
  act(() =>
    h.store.set(fileBuffersByPathAtom, { "/notes/unrelated.md": { savedText: "Saved", editorText: "Unsaved draft" } }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(mocks.create.mock.calls[0][1]).toMatch(/^Read paper [0-9a-f-]{36}\.md$/u);
  expect(JSON.stringify(apple.mock.calls)).not.toContain("reminders-id");
  expect(h.store.get(fileBuffersByPathAtom)["/notes/unrelated.md"].editorText).toBe("Unsaved draft");
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(h.write).toHaveBeenCalledTimes(2);
});

test.each(["doing", "review"] as const)(
  "imports a completed %s reminder with a clean title/path and restores its stage on reopening",
  async (stage) => {
    const native = {
      id: "prefixed-native",
      calendarId: "a",
      title: `[${stage === "doing" ? "Doing" : "Review"}] Read paper`,
      completed: true,
    };
    mocks.create.mockImplementation(async (directory: string, filename: string, source: string) => {
      mocks.source = source;
      const created = {
        ...file,
        path: `${directory}/${filename}`,
        relativePath: `Tasks/${filename}`,
        filename,
      };
      mocks.tasks = [parseTaskMarkdown(source, created)!];
      return { success: true, file: created };
    });
    const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
      if (request.type !== "snapshot") throw new Error("Import/reopen must preserve the native reminder.");
      return {
        success: true,
        snapshot: { lists, reminders: request.calendarIds.length ? [{ ...native }] : [] },
      };
    });
    const h = await mount(state(), apple);
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create.mock.calls[0][1]).toMatch(/^Read paper [0-9a-f-]{36}\.md$/u);
    const imported = parseTaskMarkdown(mocks.source, mocks.tasks[0])!;
    expect(imported.title).toBe("Read paper");
    expect(imported.stage).toBe(stage);
    expect(imported.status).toBe("done");
    const savedLink = h.write.mock.calls.at(-1)![1].links[readRemindersSyncId(mocks.source)!];
    expect(savedLink.base.title).toBe(native.title);
    expect(savedLink.base.completed).toBe(true);
    native.completed = false;
    await act(async () => {
      await h.actions().syncNow();
    });
    const reopened = parseTaskMarkdown(mocks.source, mocks.tasks[0])!;
    expect(reopened.title).toBe("Read paper");
    expect(reopened.stage).toBe(stage);
    expect(reopened.status).toBe("open");
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  },
);

test("resolving an uncertain outgoing creation links the explicitly selected native reminder", async () => {
  const saved = state(false);
  saved.pendingCreate = {
    direction: "to-apple",
    taskId: ID,
    path: "paper.md",
    fields: { calendarId: "a", title: "Read paper", completed: false },
  };
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    async (request) => ({
      success: true,
      snapshot: {
        lists,
        reminders:
          request.type === "snapshot" && request.calendarIds.length
            ? [{ id: "native-123", externalId: "server-123", calendarId: "a", title: "Read paper", completed: false }]
            : [],
      },
    }),
  );
  const h = await mount(saved, apple);
  await act(async () => {
    await h.actions().resolvePending("native-123");
  });
  const checkpoint = h.write.mock.calls.at(-1)![1];
  expect(checkpoint.pendingCreate).toBeUndefined();
  expect(checkpoint.links[ID].reminderId).toBe("native-123");
  expect(apple.mock.calls.every(([request]) => request.type === "snapshot")).toBe(true);
  expect(JSON.stringify(apple.mock.calls)).not.toContain(ID);
});

test("switching the selected account pauses sync and retains its existing mappings", async () => {
  const h = await mount(state());
  await act(async () => {
    await h.actions().setSource("another-account");
  });
  expect(h.apple).not.toHaveBeenCalled();
  const saved = h.write.mock.calls.at(-1)![1];
  expect(saved.enabled).toBe(false);
  expect(saved.sourceId).toBe("another-account");
  expect(saved.mappings).toEqual(state().mappings);
});

test("explicitly reconnecting a restored list cancels only its unconfirmed deletion prompt", async () => {
  const saved = state(false);
  saved.mappings[0].detached = true;
  saved.pendingContainerDeletion = deletionPlan();
  const h = await mount(saved);
  await act(async () => {
    await h.actions().connect();
    await h.actions().setMapping("Research", "a");
  });
  const checkpoint = h.write.mock.calls.at(-1)![1];
  expect(checkpoint.pendingContainerDeletion).toBeUndefined();
  expect(checkpoint.mappings).toEqual(state(false).mappings);
  expect(h.store.get(appleRemindersSyncAtom).pendingContainerDeletion).toBeUndefined();
  expect(h.apple.mock.calls.every(([request]) => request.type === "snapshot")).toBe(true);
});

test("repairing another pair preserves its unrelated unconfirmed deletion plan", async () => {
  const saved = state(false);
  saved.pendingContainerDeletion = { ...deletionPlan(), project: "Writing", calendarId: "writing" };
  const h = await mount(saved);
  await act(async () => {
    await h.actions().connect();
    await h.actions().setMapping("Research", "a");
  });
  expect(h.write.mock.calls.at(-1)![1].pendingContainerDeletion).toEqual(saved.pendingContainerDeletion);
});

test.each(["replacement", null])(
  "a stale pairing action cannot replace or abandon a confirmed deletion (%s)",
  async (calendarId) => {
    const saved = state(false);
    saved.pendingContainerDeletion = deletionPlan();
    const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
      async () => ({
        success: true,
        snapshot: { lists: [...lists, { ...lists[0], id: "replacement", title: "Replacement" }], reminders: [] },
      }),
    );
    const h = await mount(saved, apple);
    await act(async () => {
      await h.actions().connect();
      await window.api.writeRemindersSyncState(
        "/notes",
        {
          ...saved,
          pendingContainerDeletion: { ...deletionPlan(), confirmed: true },
        },
        [],
      );
    });
    h.write.mockClear();
    apple.mockClear();
    await act(async () => {
      await h.actions().setMapping("Research", calendarId);
    });
    expect(h.write).not.toHaveBeenCalled();
    expect(apple).not.toHaveBeenCalled();
    expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/Finish the pending project deletion/u);
    expect(h.store.get(appleRemindersSyncAtom).mappings).toEqual(saved.mappings);
    expect(h.store.get(appleRemindersSyncAtom).pendingContainerDeletion).toEqual({
      ...deletionPlan(),
      confirmed: true,
    });
  },
);

test("pending recovery cannot assign a reminder already owned by another task", async () => {
  const saved = state(false);
  const otherTask = "7d946bcd-a8f3-41d0-933f-af87d5bc9214";
  saved.links[otherTask] = {
    path: "other.md",
    reminderId: "native-123",
    externalId: "server-123",
    base: { calendarId: "a", title: "Read paper", completed: false },
  };
  saved.pendingCreate = {
    direction: "to-apple",
    taskId: ID,
    path: "paper.md",
    fields: { calendarId: "a", title: "Read paper", completed: false },
  };
  const apple = vi.fn<(request: AppleRemindersRequest, workspacePath?: string) => Promise<AppleRemindersResponse>>(
    async () => ({
      success: true,
      snapshot: {
        lists,
        reminders: [
          { id: "native-123", externalId: "server-123", calendarId: "a", title: "Read paper", completed: false },
        ],
      },
    }),
  );
  const h = await mount(saved, apple);
  await act(async () => {
    await h.actions().resolvePending("native-123");
  });
  expect(h.write).not.toHaveBeenCalled();
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/already paired/u);
  expect(h.store.get(appleRemindersSyncAtom).pendingCreate?.taskId).toBe(ID);
});
