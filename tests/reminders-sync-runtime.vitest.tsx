import { act, cleanup, render, screen } from "@testing-library/react";
import { webcrypto } from "node:crypto";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type {
  AppleRemindersChangeEvent,
  AppleRemindersRequest,
  AppleRemindersResponse,
} from "../src/shared/apple-reminders";
import type { RemindersSyncState } from "../src/shared/reminders-sync";
import { emptyRemindersSyncState, prepareRemindersNotesSyncState } from "../src/shared/reminders-sync";
import { emptyRemindersSectionSyncState, type RemindersSectionSyncState } from "../src/shared/reminders-section-sync";
import { sectionCalendarId } from "../src/shared/reminders-sections";
import type { TaskBoardTask } from "../src/renderer/src/features/task-board/taskBoardModel";
import type { TaskBoardConfig } from "../src/renderer/src/shared/taskBoard";
import {
  createTaskMarkdown,
  parseTaskMarkdown,
  setTaskTitle,
} from "../src/renderer/src/features/task-board/taskBoardFiles";
import {
  readRemindersSyncId,
  setRemindersSyncId,
  taskReminderFields,
} from "../src/renderer/src/features/reminders/remindersSync";
import { remindersContentHash } from "../src/shared/reminders-sync";
import { readReminderNotes, setReminderNotes } from "../src/renderer/src/features/reminders/remindersNotes";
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
  projects: [{ name: "Research", colorId: "teal" }],
  loading: false,
  recovering: false,
  source: "",
  create: vi.fn(),
  mutate: vi.fn(),
  read: vi.fn(),
  refresh: vi.fn(async () => {}),
  publish: vi.fn(),
  projectCreate: vi.fn(async (input: { name: string }) => input),
  projectRename: vi.fn(async () => true),
  persistConfig: vi.fn<(transform: (config: TaskBoardConfig) => TaskBoardConfig) => Promise<boolean>>(async () => true),
  subscribe: vi.fn<(listener: () => void) => () => void>(() => () => {}),
}));
vi.mock("@renderer/config", () => ({
  getWorkspacePath: () => mocks.path,
  getTaskCreationDirectory: async () => "Tasks",
}));
vi.mock("@renderer/features/task-board/taskBoardWorkspace", () => ({
  useTaskBoardWorkspace: () => ({
    discoveredTasks: mocks.tasks,
    configuredProjects: mocks.projects,
    hasLoaded: true,
    isLoading: mocks.loading,
    error: null,
    configStatus: "valid",
    getSnapshot: () => ({
      discoveredTasks: mocks.tasks,
      configuredProjects: mocks.projects,
      hasLoaded: true,
      isLoading: mocks.loading,
      error: null,
      configStatus: "valid",
      projectRecovery: mocks.recovering
        ? { title: "Recover project", files: [], layoutPending: true, busy: false, retry: async () => true }
        : null,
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
  sectionSaved?: RemindersSectionSyncState,
  isDevelopment = false,
) => {
  const store = createStore();
  const changes = new Set<(event: AppleRemindersChangeEvent) => void>();
  const watch = vi.fn<(workspacePath: string, watching: boolean) => Promise<void>>(async () => {});
  let persisted = structuredClone(saved);
  let persistedSections = sectionSaved ? structuredClone(sectionSaved) : undefined;
  const writeSections = vi.fn<
    (path: string, next: RemindersSectionSyncState, expectedIntents?: string[]) => Promise<void>
  >(async (path, next) => {
    expect(path).toBe("/notes");
    persistedSections = {
      ...structuredClone(next),
      engine: prepareRemindersNotesSyncState(persistedSections!.engine, structuredClone(next.engine)),
    };
  });
  const write = vi.fn<(path: string, state: RemindersSyncState, expectedIntents?: string[]) => Promise<void>>(
    async (path, next) => {
      expect(path).toBe("/notes");
      persisted = prepareRemindersNotesSyncState(persisted, structuredClone(next));
    },
  );
  Object.assign(window, {
    config: { isMacOS: true, isDevelopment },
    api: {
      setAppleRemindersWatching: watch,
      onAppleRemindersChanged: (callback: (event: AppleRemindersChangeEvent) => void) => {
        changes.add(callback);
        return () => changes.delete(callback);
      },
      appleReminders: async (request: AppleRemindersRequest, workspace: string) => {
        const response = structuredClone(await apple(request, workspace));
        if (response.success) {
          const reminders = [
            ...(response.snapshot?.reminders ?? []),
            ...(response.sectionSnapshot?.reminders ?? []),
            ...(response.reminder ? [response.reminder] : []),
          ];
          // Current native snapshots include empty notes; explicit undefined tests missing support.
          for (const reminder of reminders) if (!("notes" in reminder)) reminder.notes = "";
        }
        return response;
      },
      getRemindersAccountOwnership: async () => ({ ownerWorkspacePath }),
      readRemindersSyncState: async () => structuredClone(persisted),
      writeRemindersSyncState: write,
      ...(sectionSaved
        ? {
            readRemindersSectionSyncState: async () => structuredClone(persistedSections),
            writeRemindersSectionSyncState: writeSections,
            getRemindersListOwnership: vi.fn(async () => ({ ownerWorkspacePath })),
          }
        : {}),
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
  return {
    store,
    apple,
    write,
    writeSections,
    watch,
    change: (event: AppleRemindersChangeEvent) => changes.forEach((callback) => callback(event)),
    sectionState: () => persistedSections,
    actions: () => store.get(appleRemindersActionsAtom)!,
  };
};

beforeEach(() => {
  Object.defineProperty(globalThis.crypto, "subtle", { configurable: true, value: webcrypto.subtle });
  vi.useFakeTimers();
  mocks.path = "/notes";
  mocks.tasks = [];
  mocks.projects = [{ name: "Research", colorId: "teal" }];
  mocks.loading = false;
  mocks.recovering = false;
  mocks.source = setRemindersSyncId(createTaskMarkdown({ taskName: "Read paper", project: "Research" }), ID);
  mocks.read.mockImplementation(async () => ({ success: true, content: mocks.source }));
  mocks.mutate.mockImplementation(async (_task: TaskBoardTask, transform: (source: string) => string) => {
    mocks.source = transform(mocks.source);
    return { success: true as const };
  });
  mocks.create.mockReset();
  mocks.persistConfig.mockImplementation(async () => true);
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
  expect(h.watch).not.toHaveBeenCalled();
});

test("enabled sync stays idle without polling and coalesces Apple change bursts", async () => {
  const h = await mount();
  expect(h.watch).toHaveBeenCalledExactlyOnceWith("/notes", true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.apple).toHaveBeenCalledTimes(3);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(h.apple).toHaveBeenCalledTimes(3);
  await act(async () => {
    h.change({ workspacePath: "/another-workspace", type: "changed" });
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.apple).toHaveBeenCalledTimes(3);
  await act(async () => {
    h.change({ workspacePath: "/notes", type: "ready" });
    for (let index = 0; index < 20; index += 1) h.change({ workspacePath: "/notes", type: "changed" });
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.apple).toHaveBeenCalledTimes(6);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(h.apple).toHaveBeenCalledTimes(6);
  expect(h.watch).toHaveBeenCalledTimes(1);
});

test("an Apple change arriving during a held sync is retained for a follow-up", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const saved = state();
  let native = { id: "r1", calendarId: "a", title: "Read paper", completed: false, notes: "", revision: "1" };
  saved.links[ID] = {
    path: file.relativePath,
    reminderId: native.id,
    revision: native.revision,
    base: taskReminderFields(mocks.tasks[0], "a", false, ""),
  };
  let release!: () => void;
  let hold = true;
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type !== "snapshot") throw new Error("Only incoming changes are expected.");
    const captured = structuredClone(native);
    if (request.calendarIds.length && hold) {
      hold = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return { success: true, snapshot: { lists, reminders: request.calendarIds.length ? [captured] : [] } };
  });
  const h = await mount(saved, apple);
  let operation!: Promise<void>;
  await act(async () => {
    operation = h.actions().syncNow();
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(h.store.get(appleRemindersSyncAtom).busy).toBe(true);
  await act(async () => {
    native = { ...native, title: "Changed on phone during sync", revision: "2" };
    h.change({ workspacePath: "/notes", type: "changed" });
    await vi.advanceTimersByTimeAsync(5000);
  });
  expect(apple).toHaveBeenCalledTimes(3);
  await act(async () => {
    release();
    await operation;
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(parseTaskMarkdown(mocks.source, file)?.title).toBe("Changed on phone during sync");
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  expect(apple).toHaveBeenCalledTimes(6);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(apple).toHaveBeenCalledTimes(6);
});

test("notifications caused by Obim's own write settle after one follow-up", async () => {
  mocks.tasks = [parseTaskMarkdown(setTaskTitle(mocks.source, "Local edit"), file)!];
  mocks.source = setTaskTitle(mocks.source, "Local edit");
  const saved = state();
  let native = { id: "r1", calendarId: "a", title: "Read paper", completed: false, notes: "", revision: "1" };
  saved.links[ID] = {
    path: file.relativePath,
    reminderId: native.id,
    revision: native.revision,
    base: { calendarId: "a", title: "Read paper", completed: false, notes: "" },
  };
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type === "upsert") {
      native = { ...native, ...request.reminder, revision: "2" };
      for (let index = 0; index < 3; index += 1) h.change({ workspacePath: "/notes", type: "changed" });
      return { success: true, reminder: { ...native } };
    }
    if (request.type !== "snapshot") throw new Error("Only a task edit is expected.");
    return { success: true, snapshot: { lists, reminders: request.calendarIds.length ? [{ ...native }] : [] } };
  });
  const h = await mount(saved, apple);
  await act(async () => {
    await h.actions().syncNow();
  });
  const followUpFinished = new Promise<void>((resolve) => {
    const unsubscribe = h.store.sub(appleRemindersSyncAtom, () => {
      if (h.store.get(appleRemindersSyncAtom).busy) return;
      unsubscribe();
      resolve();
    });
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    await followUpFinished;
  });
  expect(native.title).toBe("Local edit");
  expect(apple.mock.calls.filter(([request]) => request.type === "upsert")).toHaveLength(1);
  expect(apple).toHaveBeenCalledTimes(7);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(apple).toHaveBeenCalledTimes(7);
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
});

test("workspace signals ignore drafts, loading, layout and private notes but sync saved task changes", async () => {
  const original = setReminderNotes(mocks.source, "Obim private notes\n");
  mocks.source = original;
  mocks.tasks = [parseTaskMarkdown(original, file)!];
  const saved = { ...state(), syncNotes: false };
  let native = {
    id: "r1",
    calendarId: "a",
    title: "Read paper",
    completed: false,
    notes: "Apple private notes\n",
    revision: "1",
  };
  saved.links[ID] = {
    path: file.relativePath,
    reminderId: native.id,
    revision: native.revision,
    base: taskReminderFields(mocks.tasks[0], "a"),
  };
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type === "upsert") {
      expect(request.reminder.notes).toBeUndefined();
      native = { ...native, ...request.reminder, revision: String(Number(native.revision) + 1) };
      return { success: true, reminder: { ...native } };
    }
    if (request.type !== "snapshot") throw new Error("Only an existing task edit is expected.");
    return { success: true, snapshot: { lists, reminders: request.calendarIds.length ? [{ ...native }] : [] } };
  });
  const h = await mount(saved, apple);
  const workspaceChanged = mocks.subscribe.mock.calls.at(-1)![0];
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(apple).toHaveBeenCalledTimes(3);
  const draft = setTaskTitle(original, "Saved local title");
  await act(async () => {
    h.store.set(fileBuffersByPathAtom, { [file.path]: { savedText: original, editorText: draft } });
    mocks.tasks = [{ ...parseTaskMarkdown(draft, file)!, pinned: true }];
    mocks.projects = [{ name: "Research", colorId: "blue" }];
    workspaceChanged();
    mocks.loading = true;
    workspaceChanged();
    mocks.loading = false;
    workspaceChanged();
    await vi.advanceTimersByTimeAsync(10_000);
  });
  expect(apple).toHaveBeenCalledTimes(3);
  await act(async () => {
    mocks.source = draft;
    h.store.set(fileBuffersByPathAtom, { [file.path]: { savedText: draft, editorText: draft } });
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(native.title).toBe("Saved local title");
  expect(native.notes).toBe("Apple private notes\n");
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  const count = apple.mock.calls.length;
  const bodyEdit = setReminderNotes(draft, "More private Obim notes\n");
  await act(async () => {
    h.store.set(fileBuffersByPathAtom, { [file.path]: { savedText: draft, editorText: bodyEdit } });
    h.store.set(fileBuffersByPathAtom, { [file.path]: { savedText: bodyEdit, editorText: bodyEdit } });
    mocks.source = bodyEdit;
    workspaceChanged();
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(apple).toHaveBeenCalledTimes(count);
});

test.each(["loading", "project recovery"])(
  "a requested sync waits for %s and resumes from its ready signal",
  async (reason) => {
    mocks.loading = reason === "loading";
    mocks.recovering = reason === "project recovery";
    const h = await mount();
    const workspaceChanged = mocks.subscribe.mock.calls.at(-1)![0];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(h.apple).not.toHaveBeenCalled();
    await act(async () => {
      mocks.loading = false;
      mocks.recovering = false;
      workspaceChanged();
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(h.apple).toHaveBeenCalledTimes(3);
    await act(async () => {
      mocks.loading = true;
      workspaceChanged();
      mocks.loading = false;
      workspaceChanged();
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(h.apple).toHaveBeenCalledTimes(3);
  },
);

test.each([false, true])(
  "an Apple change waits for an unrelated workspace transition (background=%s) without polling",
  async (background) => {
    const h = await mount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const lease = beginWorkspaceTransition(h.store, "Export unrelated PDF", background)!;
    expect(lease).not.toBeNull();
    lease.gateEdits();
    lease.commit();
    await act(async () => {
      h.change({ workspacePath: "/notes", type: "changed" });
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(h.apple).toHaveBeenCalledTimes(3);
    await act(async () => {
      lease.release();
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(h.apple).toHaveBeenCalledTimes(6);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(h.apple).toHaveBeenCalledTimes(6);
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  },
);

test("a transition starting and ending during a native read retains one fresh sync", async () => {
  let hold = false;
  let release!: () => void;
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async () => {
    if (hold) {
      hold = false;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return { success: true, snapshot: { lists, reminders: [] } };
  });
  const h = await mount(state(), apple);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  hold = true;
  let operation!: Promise<void>;
  await act(async () => {
    operation = h.actions().syncNow();
    await vi.advanceTimersByTimeAsync(0);
  });
  const lease = beginWorkspaceTransition(h.store, "Export unrelated PDF")!;
  lease.release();
  await act(async () => {
    release();
    await operation;
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(apple).toHaveBeenCalledTimes(7);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(apple).toHaveBeenCalledTimes(7);
});

test("a sync blocked by a dirty task resumes when its draft is reverted without saving", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const original = mocks.source;
  const saved = state();
  saved.links[ID] = {
    path: file.relativePath,
    reminderId: "r1",
    revision: "1",
    base: taskReminderFields(mocks.tasks[0], "a", false, ""),
  };
  const native = {
    id: "r1",
    calendarId: "a",
    title: "Edited on phone",
    completed: false,
    notes: "",
    revision: "2",
  };
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type !== "snapshot") throw new Error("The Apple edit must be imported.");
    return { success: true, snapshot: { lists, reminders: request.calendarIds.length ? [native] : [] } };
  });
  const h = await mount(saved, apple);
  mocks.mutate.mockImplementation(async (_task: TaskBoardTask, transform: (source: string) => string) => {
    mocks.source = transform(mocks.source);
    h.store.set(fileBuffersByPathAtom, { [file.path]: { savedText: mocks.source, editorText: mocks.source } });
    return { success: true as const };
  });
  await act(async () => {
    h.store.set(fileBuffersByPathAtom, {
      [file.path]: { savedText: original, editorText: setReminderNotes(original, "Unsaved draft") },
    });
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(mocks.mutate).not.toHaveBeenCalled();
  await act(async () => {
    h.store.set(fileBuffersByPathAtom, { [file.path]: { savedText: original, editorText: original } });
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(parseTaskMarkdown(mocks.source, file)?.title).toBe("Edited on phone");
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(apple).toHaveBeenCalledTimes(9);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(apple).toHaveBeenCalledTimes(9);
});

test("watcher failure stays visible without retries until a healthy listener and sync return", async () => {
  const h = await mount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
    h.change({ workspacePath: "/notes", type: "error", error: "Reminders change notifications stopped." });
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(h.watch).toHaveBeenCalledTimes(1);
  expect(h.apple).toHaveBeenCalledTimes(3);
  expect(h.store.get(appleRemindersSyncAtom).error).toBe("Reminders change notifications stopped.");
  await act(async () => {
    await h.actions().syncNow();
  });
  expect(h.watch).toHaveBeenCalledTimes(2);
  expect(h.store.get(appleRemindersSyncAtom).error).toBe("Reminders change notifications stopped.");
  await act(async () => {
    h.change({ workspacePath: "/notes", type: "ready" });
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  await act(async () => {
    await h.actions().setEnabled(false);
  });
  expect(h.watch).toHaveBeenLastCalledWith("/notes", false);
  const count = h.apple.mock.calls.length;
  await act(async () => {
    h.change({ workspacePath: "/notes", type: "changed" });
    await vi.advanceTimersByTimeAsync(300_000);
  });
  expect(h.apple).toHaveBeenCalledTimes(count);
});

test("focus retries a failed watcher and leaving the workspace detaches its signals", async () => {
  const h = await mount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  h.watch.mockRejectedValueOnce(new Error("The notification listener could not start."));
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).error).toBe("The notification listener could not start.");
  const count = h.apple.mock.calls.length;
  await act(async () => {
    mocks.path = "/other-workspace";
    h.change({ workspacePath: "/notes", type: "changed" });
    await vi.advanceTimersByTimeAsync(1000);
    cleanup();
  });
  expect(h.watch).toHaveBeenLastCalledWith("/notes", false);
  expect(h.apple).toHaveBeenCalledTimes(count);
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
    h.change({ workspacePath: "/notes", type: "changed" });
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

const mountMissingList = async (mode: "normal" | "dirty" | "conflict" | "source-returned" = "normal") => {
  const secondId = "7d946bcd-a8f3-41d0-933f-af87d5bc9214";
  const files = new Map([
    [
      "moved.md",
      setRemindersSyncId(
        createTaskMarkdown({
          taskName: "Moved",
          project: "general",
          initialBody: "Keep this body.\n",
          tags: ["local"],
        }),
        ID,
      ),
    ],
    ["deleted.md", setRemindersSyncId(createTaskMarkdown({ taskName: "Deleted", project: "general" }), secondId)],
  ]);
  const tasks = () =>
    [...files].map(([relativePath, source]) =>
      parseTaskMarkdown(source, {
        ...file,
        path: `/notes/${relativePath}`,
        relativePath,
        filename: relativePath,
      })!,
    );
  mocks.projects = [
    { name: "general", colorId: "teal" },
    { name: "destination", colorId: "teal" },
  ];
  mocks.tasks = tasks();
  const saved = state();
  saved.mappings = [
    { project: "general", calendarId: "old-list", baseProject: "general", baseTitle: "general", detached: true },
    { project: "destination", calendarId: "new-list", baseProject: "destination", baseTitle: "destination" },
  ];
  saved.pendingContainerDeletion = {
    ...deletionPlan(),
    project: "general",
    calendarId: "old-list",
    expectedTitle: "general",
  };
  for (const task of mocks.tasks) {
    const taskId = readRemindersSyncId(files.get(task.relativePath)!)!;
    saved.links[taskId] = {
      path: task.relativePath,
      reminderId: taskId === ID ? "moved-native" : "deleted-native",
      revision: "10",
      sourceHash: await remindersContentHash(files.get(task.relativePath)!),
      base: taskReminderFields(task, "old-list"),
    };
  }
  if (mode === "conflict") {
    files.set("moved.md", setTaskTitle(files.get("moved.md")!, "Local title"));
    mocks.tasks = tasks();
  }
  mocks.read.mockImplementation(async (taskPath: string) => ({
    success: true,
    content: files.get(taskPath.replace("/notes/", ""))!,
  }));
  mocks.mutate.mockImplementation(async (task: TaskBoardTask, transform: (source: string) => string) => {
    files.set(task.relativePath, transform(files.get(task.relativePath)!));
    mocks.tasks = tasks();
    return { success: true };
  });
  mocks.persistConfig.mockImplementation(async (transform) => {
    const next = transform({ projects: mocks.projects, taskOrder: [...files.keys()] });
    mocks.projects = next.projects;
    return true;
  });
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type !== "snapshot") throw new Error("Confirmation must not delete surviving Apple reminders.");
    return {
      success: true,
      snapshot: {
        sources: [{ id: "icloud", title: "iCloud" }],
        lists: [
          { id: "new-list", title: "destination", sourceId: "icloud", sourceTitle: "iCloud", writable: true },
          ...(mode === "source-returned"
            ? [{ id: "old-list", title: "general", sourceId: "icloud", sourceTitle: "iCloud", writable: true }]
            : []),
        ],
        reminders: request.calendarIds.length
          ? [
              {
                id: "moved-native",
                calendarId: "new-list",
                revision: "11",
                title: mode === "conflict" ? "Phone title" : "Moved",
                notes: readReminderNotes(files.get("moved.md")!),
                completed: false,
              },
            ]
          : [],
      },
    };
  });
  const h = await mount(saved, apple);
  window.api.remindersTaskFileExists = async (_workspace, relativePath) => files.has(relativePath);
  const trashed: string[] = [];
  window.api.trashRemindersTaskFile = vi.fn(async (_workspace, relativePath, hash) => {
    expect(await remindersContentHash(files.get(relativePath)!)).toBe(hash);
    trashed.push(relativePath);
    files.delete(relativePath);
    mocks.tasks = tasks();
    return { success: true as const };
  });
  if (mode === "dirty")
    act(() =>
      h.store.set(fileBuffersByPathAtom, {
        "/notes/moved.md": { savedText: files.get("moved.md")!, editorText: files.get("moved.md")! + "Unsaved" },
      }),
    );
  return { ...h, files, trashed };
};

test("confirmation reconciles moved survivors before trashing only the deleted list's remaining notes", async () => {
  const h = await mountMissingList();
  await act(async () => {
    await h.actions().confirmRemoteDeletion!("general");
  });
  expect(h.trashed).toEqual(["deleted.md"]);
  expect(h.files.size).toBe(1);
  const survivor = parseTaskMarkdown(h.files.get("moved.md")!, {
    ...file,
    relativePath: "moved.md",
    path: "/notes/moved.md",
  })!;
  expect(survivor.project).toBe("destination");
  expect(survivor.title).toBe("Moved");
  expect(survivor.tags).toEqual(["local"]);
  expect(h.files.get("moved.md")).toContain("Keep this body.");
  const checkpoint = h.write.mock.calls.at(-1)![1];
  expect(checkpoint.pendingContainerDeletion).toBeUndefined();
  expect(checkpoint.mappings.find((entry) => entry.project === "general")?.deleted).toBe(true);
  expect(checkpoint.links[ID].base.calendarId).toBe("new-list");
  expect(checkpoint.links[ID].detached).not.toBe(true);
  expect(mocks.projects.some((project) => project.name === "general")).toBe(false);
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
});

test.each(["dirty", "conflict", "source-returned"] as const)(
  "confirmation keeps notes and pending recovery when a survivor is %s",
  async (mode) => {
    const h = await mountMissingList(mode);
    await act(async () => {
      await expect(h.actions().confirmRemoteDeletion!("general")).rejects.toThrow();
    });
    expect(h.trashed).toEqual([]);
    expect(h.files.size).toBe(2);
    expect(mocks.projects.some((project) => project.name === "general")).toBe(true);
    expect(h.store.get(appleRemindersSyncAtom).pendingContainerDeletion?.confirmed).toBe(false);
    expect(h.store.get(appleRemindersSyncAtom).error).not.toBeNull();
  },
);

test("confirmation waits for an active sync rather than silently doing nothing", async () => {
  const h = await mountMissingList();
  let release!: (response: AppleRemindersResponse) => void;
  const original = h.apple.getMockImplementation()!;
  h.apple.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  let syncing!: Promise<void>;
  let confirming!: Promise<void>;
  let finished = false;
  await act(async () => {
    syncing = h.actions().syncNow();
    await vi.advanceTimersByTimeAsync(0);
    confirming = h.actions().confirmRemoteDeletion!("general").then(() => {
      finished = true;
    });
  });
  expect(finished).toBe(false);
  expect(h.trashed).toEqual([]);
  await act(async () => {
    release(await original({ type: "snapshot", calendarIds: [] }));
    await syncing;
    await confirming;
  });
  expect(finished).toBe(true);
  expect(h.trashed).toEqual(["deleted.md"]);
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

test.each([true, false])(
  "incoming note bodies respect syncNotes=%s even when they begin with YAML fences",
  async (syncNotes) => {
    const notes = `---\ntype: private\nreminders-id: ${ID}\n---\n\n# Café\r\n- [ ] Keep this checklist  \r\n`;
    mocks.create.mockImplementation(async (directory: string, filename: string, source: string) => {
      mocks.source = source;
      const created = { ...file, path: `${directory}/${filename}`, relativePath: `Tasks/${filename}`, filename };
      mocks.tasks = [parseTaskMarkdown(source, created)!];
      return { success: true, file: created };
    });
    const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
      if (request.type !== "snapshot") throw new Error("Import must preserve the Apple reminder.");
      return {
        success: true,
        snapshot: {
          lists,
          reminders: request.calendarIds.length
            ? [{ id: "notes-native", calendarId: "a", title: "[Doing] Read paper", completed: false, notes }]
            : [],
        },
      };
    });
    const h = await mount({ ...state(), syncNotes }, apple);
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(readReminderNotes(mocks.source)).toBe(syncNotes ? notes : "");
    expect(parseTaskMarkdown(mocks.source, mocks.tasks[0])).toMatchObject({
      title: "Read paper",
      stage: "doing",
      metadataIssues: [],
    });
    expect(readRemindersSyncId(mocks.source)).not.toBe(ID);
  },
);

test.each(["legacy", "sections"] as const)(
  "%s notes can be disabled, kept private and safely re-enabled",
  async (mode) => {
    const sectionId = "section-research";
    const calendarId = mode === "sections" ? sectionCalendarId(sectionRoot.id, sectionId) : "a";
    if (mode === "sections") mocks.projects.push({ name: "Inbox", colorId: "teal" });
    mocks.source = setReminderNotes(mocks.source, "Originally shared\n");
    mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
    const saved = state();
    saved.mappings = [{ project: "Research", calendarId, baseProject: "Research", baseTitle: "Research" }];
    saved.links[ID] = {
      path: file.relativePath,
      reminderId: "notes-native",
      revision: "1",
      base: taskReminderFields(mocks.tasks[0], calendarId, mode === "sections", "Originally shared\n"),
    };
    let native = {
      id: "notes-native",
      calendarId: mode === "sections" ? sectionRoot.id : "a",
      sectionId: sectionId as string | null,
      title: "Read paper",
      completed: false,
      notes: "Originally shared\n",
      tags: [] as string[],
      revision: "1",
    };
    const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
      if (request.type === "upsert" || request.type === "section-upsert") {
        if (request.reminder.notes !== undefined) expect(request.notesSyncRevision).toBe(2);
        else expect(request.notesSyncRevision).toBeUndefined();
        native = { ...native, ...request.reminder, revision: String(Number(native.revision) + 1) };
        if (request.type === "upsert") return { success: true, reminder: { ...native, tags: undefined } };
        return {
          success: true,
          reminder: { ...native },
          sectionSnapshot: { ...sectionSnapshot(), reminders: [{ ...native }] },
        };
      }
      if (request.type === "section-snapshot")
        return { success: true, sectionSnapshot: { ...sectionSnapshot(), reminders: [{ ...native }] } };
      if (request.type === "snapshot")
        return {
          success: true,
          snapshot: { lists, reminders: request.calendarIds.length ? [{ ...native, tags: undefined }] : [] },
        };
      throw new Error("Only existing task fields may change.");
    });
    const wrapped = mode === "sections" ? { ...sectionState(true), engine: saved } : undefined;
    const h = await mount(mode === "sections" ? emptyRemindersSyncState() : saved, apple, "/notes", wrapped);
    await act(async () => {
      await h.actions().setSyncNotes(false);
    });
    expect(h.store.get(appleRemindersSyncAtom).syncNotes).toBe(false);
    expect(apple).not.toHaveBeenCalled();
    expect(readReminderNotes(mocks.source)).toBe("Originally shared\n");
    mocks.source = setTaskTitle(setReminderNotes(mocks.source, "Obim private\r\n"), "Local title");
    native = { ...native, notes: "Apple private\n", revision: "2" };
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
    expect(native.title).toBe("Local title");
    expect(native.notes).toBe("Apple private\n");
    expect(readReminderNotes(mocks.source)).toBe("Obim private\r\n");
    const readState = async () =>
      mode === "sections" ? h.sectionState()!.engine : await window.api.readRemindersSyncState("/notes");
    expect((await readState()).notesSyncRevision).toBe(1);
    expect((await readState()).links[ID].base.notes).toBeUndefined();
    await act(async () => {
      await h.actions().setSyncNotes(true);
    });
    expect(h.store.get(appleRemindersSyncAtom).syncNotes).toBe(true);
    expect((await readState()).notesSyncRevision).toBe(2);
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/conflicting notes/u);
    expect(readReminderNotes(mocks.source)).toBe("Obim private\r\n");
    expect(native.notes).toBe("Apple private\n");
    mocks.source = setReminderNotes(mocks.source, native.notes);
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
    mocks.source = setReminderNotes(mocks.source, "Shared again\n");
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
    expect(native.notes).toBe("Shared again\n");
    expect(apple.mock.calls).toContainEqual([
      expect.objectContaining({
        type: mode === "sections" ? "section-upsert" : "upsert",
        notesSyncRevision: 2,
        reminder: expect.objectContaining({ notes: "Shared again\n" }),
      }),
      "/notes",
    ]);
  },
);

test("saved task bodies sync both ways through the runtime and Apple clearing preserves frontmatter", async () => {
  mocks.source = setReminderNotes(mocks.source, "Starting notes\r\n");
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const saved = state();
  saved.links[ID] = {
    path: file.relativePath,
    reminderId: "notes-native",
    revision: "1",
    base: taskReminderFields(mocks.tasks[0], "a", false, "Starting notes\r\n"),
  };
  let native = {
    id: "notes-native",
    calendarId: "a",
    title: "Read paper",
    completed: false,
    notes: "Phone edit\n",
    revision: "2",
  };
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type === "snapshot")
      return { success: true, snapshot: { lists, reminders: request.calendarIds.length ? [{ ...native }] : [] } };
    if (request.type === "upsert") {
      expect(request.expected?.notes).toBe(native.notes);
      native = { ...native, ...request.reminder, revision: String(Number(native.revision) + 1) };
      return { success: true, reminder: { ...native } };
    }
    throw new Error("Only notes edits are expected.");
  });
  const h = await mount(saved, apple);
  await act(async () => {
    await h.actions().syncNow();
  });
  expect(readReminderNotes(mocks.source)).toBe("Phone edit\n");
  mocks.source = setReminderNotes(mocks.source, "Obim edit\n- [ ] Detail\n");
  await act(async () => {
    await h.actions().syncNow();
  });
  expect(native.notes).toBe("Obim edit\n- [ ] Detail\n");
  native = { ...native, notes: "", revision: String(Number(native.revision) + 1) };
  await act(async () => {
    await h.actions().syncNow();
  });
  expect(readReminderNotes(mocks.source)).toBe("");
  expect(readRemindersSyncId(mocks.source)).toBe(ID);
  expect(parseTaskMarkdown(mocks.source, file)?.title).toBe("Read paper");
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
});

test("missing native notes stop runtime task mutations instead of clearing a saved body", async () => {
  mocks.source = setReminderNotes(mocks.source, "Keep the full body.\n");
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const original = mocks.source;
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => ({
    success: true,
    snapshot: {
      lists,
      reminders:
        request.type === "snapshot" && request.calendarIds.length
          ? [{ id: "notes-native", calendarId: "a", title: "Read paper", completed: false, notes: undefined }]
          : [],
    },
  }));
  const h = await mount(state(), apple);
  await act(async () => {
    await h.actions().syncNow();
  });
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/notes.*unavailable/u);
  expect(mocks.source).toBe(original);
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(apple.mock.calls.every(([request]) => request.type === "snapshot")).toBe(true);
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
        snapshot: { lists, reminders: request.calendarIds.length ? [{ ...native, tags: undefined }] : [] },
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

const sectionRoot = { id: "test-root", title: "Obim Test", sourceId: "icloud", sourceTitle: "iCloud", writable: true };
const sectionSnapshot = () => ({
  list: sectionRoot,
  sections: [{ id: "section-research", title: "Research" }],
  reminders: [],
  metadataRevision: "1".repeat(64),
});
const sectionState = (enabled = false): RemindersSectionSyncState => ({
  version: 3,
  connection: { sourceId: "icloud", calendarId: sectionRoot.id },
  engine: { ...emptyRemindersSyncState(), enabled, sourceId: "icloud" },
});

test.each(["select", "create"])("the pre-sync notes choice survives %s list setup", async (method) => {
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type === "snapshot")
      return { success: true, snapshot: { lists: [sectionRoot], reminders: [], defaultSourceId: "icloud" } };
    if (request.type === "section-snapshot") return { success: true, sectionSnapshot: sectionSnapshot() };
    if (request.type === "create-section-list") return { success: true, list: sectionRoot };
    throw new Error("Setup must not synchronize task notes.");
  });
  const h = await mount(emptyRemindersSyncState(), apple, "/notes", emptyRemindersSectionSyncState());
  await act(async () => {
    await h.actions().connect();
    await h.actions().setSyncNotes(false);
  });
  expect(h.sectionState()?.engine).toMatchObject({ syncNotes: false, notesSyncRevision: 1, enabled: false });
  await act(async () => {
    if (method === "select") await h.actions().selectList!(sectionRoot.id);
    else await h.actions().createList!(sectionRoot.title);
  });
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  expect(h.sectionState()?.engine).toMatchObject({ syncNotes: false, notesSyncRevision: 1, enabled: false });
  expect(h.sectionState()?.connection?.calendarId).toBe(sectionRoot.id);
});

test("new section setup inherits an explicit legacy notes-off choice without changing its old record", async () => {
  const legacy = { ...state(false), syncNotes: false, notesSyncRevision: 4 };
  const h = await mount(legacy, undefined, "/notes", emptyRemindersSectionSyncState());
  await act(async () => {
    await h.actions().startSections!();
  });
  expect(h.store.get(appleRemindersSyncAtom)).toMatchObject({ mode: "sections", syncNotes: false });
  expect(h.sectionState()?.engine).toMatchObject({ syncNotes: false, notesSyncRevision: 1 });
  expect(await window.api.readRemindersSyncState("/notes")).toEqual(legacy);
  expect(h.write).not.toHaveBeenCalled();
  expect(h.apple).not.toHaveBeenCalled();
});

test("a saved notes choice is restored when the owning workspace is reopened", async () => {
  const saved = sectionState(true);
  saved.engine.syncNotes = false;
  saved.engine.notesSyncRevision = 5;
  const h = await mount(emptyRemindersSyncState(), undefined, "/notes", saved);
  expect(h.store.get(appleRemindersSyncAtom).syncNotes).toBe(false);
  expect(h.writeSections).not.toHaveBeenCalled();
  expect(h.apple).not.toHaveBeenCalled();
});

test("a configured personal legacy connection is never implicitly migrated to sections", async () => {
  const h = await mount(state(false), undefined, "/notes", emptyRemindersSectionSyncState());
  await act(async () => {
    await vi.advanceTimersByTimeAsync(31_000);
  });
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("legacy");
  expect(h.apple).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(h.writeSections).not.toHaveBeenCalled();
});

test("fresh setup requires explicit access, list choice and enable before section sync", async () => {
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) =>
    request.type === "snapshot"
      ? { success: true, snapshot: { lists: [sectionRoot], reminders: [], defaultSourceId: "icloud" } }
      : { success: true, sectionSnapshot: sectionSnapshot() },
  );
  const h = await mount(emptyRemindersSyncState(), apple, "/notes", emptyRemindersSectionSyncState());
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("sections");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(31_000);
  });
  expect(apple).not.toHaveBeenCalled();
  await act(async () => {
    await h.actions().connect();
  });
  expect(apple).toHaveBeenLastCalledWith({ type: "snapshot", calendarIds: [], requestAccess: true }, "/notes");
  expect(h.writeSections).not.toHaveBeenCalled();
  await act(async () => {
    await h.actions().selectList!(sectionRoot.id);
  });
  expect(h.sectionState()?.connection).toEqual({ sourceId: "icloud", calendarId: sectionRoot.id });
  expect(h.sectionState()?.engine.enabled).toBe(false);
  expect(h.write).not.toHaveBeenCalled();
  apple.mockClear();
  await act(async () => {
    await h.actions().setEnabled(true);
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(apple.mock.calls.length).toBeGreaterThan(0);
  expect(
    apple.mock.calls.every(
      ([request]) =>
        request.type === "section-snapshot" && request.calendarId === sectionRoot.id && request.sourceId === "icloud",
    ),
  ).toBe(true);
  expect(h.write).not.toHaveBeenCalled();
});

test("a bound section reconnect reads only its selected list and requests access explicitly", async () => {
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async () => ({
    success: true,
    sectionSnapshot: sectionSnapshot(),
  }));
  const h = await mount(state(false), apple, "/notes", sectionState());
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("sections");
  expect(apple).not.toHaveBeenCalled();
  await act(async () => {
    await h.actions().connect();
  });
  expect(apple).toHaveBeenCalledExactlyOnceWith(
    { type: "section-snapshot", sourceId: "icloud", calendarId: sectionRoot.id, requestAccess: true },
    "/notes",
  );
  expect(h.store.get(appleRemindersSyncAtom).rootList).toEqual(sectionRoot);
  expect(h.write).not.toHaveBeenCalled();
});

test("section runtime imports changed native tags without touching legacy state or sibling lists", async () => {
  mocks.source = setRemindersSyncId(
    createTaskMarkdown({ taskName: "Read paper", project: "Research", tags: ["old"] }),
    ID,
  );
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const calendarId = sectionCalendarId(sectionRoot.id, "section-research");
  const saved = sectionState(true);
  saved.engine.mappings = [{ project: "Research", calendarId, baseProject: "Research", baseTitle: "Research" }];
  saved.engine.links[ID] = {
    path: "read.md",
    reminderId: "native-id",
    revision: "1",
    base: { calendarId, title: "Read paper", completed: false, tags: ["old"] },
  };
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async () => ({
    success: true,
    sectionSnapshot: {
      ...sectionSnapshot(),
      reminders: [
        {
          id: "native-id",
          calendarId: sectionRoot.id,
          sectionId: "section-research",
          title: "Read paper",
          completed: false,
          revision: "1",
          tags: ["native"],
        },
      ],
    },
  }));
  const h = await mount(state(false), apple, "/notes", saved);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(parseTaskMarkdown(mocks.source, file)?.tags).toEqual(["native"]);
  expect(h.writeSections).toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(
    apple.mock.calls.every(([request]) => request.type === "section-snapshot" && request.calendarId === sectionRoot.id),
  ).toBe(true);
});

test("missing section metadata stops before project deletion or any local mutation", async () => {
  const saved = sectionState(true);
  saved.engine.mappings = [{ project: "Research", calendarId: sectionCalendarId(sectionRoot.id, "section-research") }];
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async () => ({
    success: true,
    snapshot: { lists: [], reminders: [] },
  }));
  const h = await mount(state(false), apple, "/notes", saved);
  mocks.mutate.mockClear();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/complete section and tag metadata/u);
  expect(h.sectionState()?.engine.pendingContainerDeletion).toBeUndefined();
  expect(h.writeSections).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(mocks.mutate).not.toHaveBeenCalled();
});

test("another workspace’s list ownership blocks section native access", async () => {
  const h = await mount(state(false), undefined, "/another-workspace", sectionState(true));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.apple).not.toHaveBeenCalled();
  expect(h.writeSections).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/not bound to this workspace/u);
});

test("section setup requires explicit legacy pause and clears the old account owner from the setup view", async () => {
  const h = await mount(state(), undefined, "/notes", emptyRemindersSectionSyncState());
  await act(async () => {
    await h.actions().startSections!();
  });
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("legacy");
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/Pause project-list sync/u);
  expect(h.write).not.toHaveBeenCalled();
  expect(h.writeSections).not.toHaveBeenCalled();
  await act(async () => {
    await h.actions().setEnabled(false);
    await h.actions().startSections!();
  });
  expect(h.write).toHaveBeenCalledOnce();
  expect(h.writeSections).not.toHaveBeenCalled();
  expect(h.apple).not.toHaveBeenCalled();
  const snapshot = h.store.get(appleRemindersSyncAtom);
  expect(snapshot.mode).toBe("sections");
  expect(snapshot.sourceId).toBeUndefined();
  expect(snapshot.ownerWorkspacePath).toBeUndefined();
  expect(snapshot.listId).toBeUndefined();
  expect(snapshot.mappings).toEqual([]);
});

test("an outstanding legacy task deletion cannot be stranded by starting section setup", async () => {
  const saved = state(false);
  saved.links[ID] = {
    path: "read.md",
    reminderId: "native-id",
    base: { calendarId: "a", title: "Read paper", completed: false },
  };
  saved.taskDeletionIntents = [ID];
  const h = await mount(saved, undefined, "/notes", emptyRemindersSectionSyncState());
  await act(async () => {
    await h.actions().startSections!();
  });
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("legacy");
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/Finish the pending Reminders operation/u);
  expect(h.write).not.toHaveBeenCalled();
  expect(h.writeSections).not.toHaveBeenCalled();
  expect(h.apple).not.toHaveBeenCalled();
});

test("recovering section creation keeps its journal baseline and imports later Apple tags", async () => {
  mocks.source = setRemindersSyncId(
    createTaskMarkdown({ taskName: "Read paper", project: "Research", tags: ["work"] }),
    ID,
  );
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const calendarId = sectionCalendarId(sectionRoot.id, "section-research");
  const saved = sectionState(false);
  saved.engine.mappings = [{ project: "Research", calendarId, baseProject: "Research", baseTitle: "Research" }];
  saved.engine.pendingCreate = {
    direction: "to-apple",
    taskId: ID,
    path: file.relativePath,
    fields: { calendarId, title: "Read paper", completed: false, tags: ["work"] },
  };
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
    if (request.type !== "section-snapshot") throw new Error("Later Apple tags must not be overwritten.");
    return {
      success: true,
      sectionSnapshot: {
        ...sectionSnapshot(),
        reminders: [
          {
            id: "native-id",
            calendarId: sectionRoot.id,
            sectionId: "section-research",
            title: "Read paper",
            completed: false,
            revision: "2",
            tags: ["work", "urgent"],
          },
        ],
      },
    };
  });
  const h = await mount(state(false), apple, "/notes", saved);
  await act(async () => {
    await h.actions().resolvePending("native-id");
  });
  expect(h.sectionState()?.engine.pendingCreate).toBeUndefined();
  expect(h.sectionState()?.engine.links[ID].base).toEqual(saved.engine.pendingCreate.fields);
  await act(async () => {
    await h.actions().setEnabled(true);
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(parseTaskMarkdown(mocks.source, file)?.tags?.sort()).toEqual(["urgent", "work"]);
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  expect(apple.mock.calls.every(([request]) => request.type === "section-snapshot")).toBe(true);
  expect(h.write).not.toHaveBeenCalled();
});

test.each(["move", "delete"] as const)(
  "permanent Inbox imports an unsectioned task and survives its last reminder %s",
  async (operation) => {
    mocks.projects = [
      { name: "Research", colorId: "teal" },
      { name: "Inbox", colorId: "teal" },
    ];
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
    let reminders: Array<{
      id: string;
      calendarId: string;
      sectionId: string | null;
      title: string;
      completed: boolean;
      revision: string;
      tags: string[];
    }> = [];
    const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) => {
      if (request.type !== "section-snapshot") throw new Error("This flow must only read its selected list.");
      return { success: true, sectionSnapshot: { ...sectionSnapshot(), reminders: structuredClone(reminders) } };
    });
    const h = await mount(state(false), apple, "/notes", sectionState(true));
    await act(async () => {
      await h.actions().syncNow();
    });
    const inboxId = sectionCalendarId(sectionRoot.id, null);
    expect(
      h
        .sectionState()
        ?.engine.mappings.some((mapping) => mapping.project === "Inbox" && mapping.calendarId === inboxId),
    ).toBe(true);
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    reminders = [
      {
        id: "unsectioned-native",
        calendarId: sectionRoot.id,
        sectionId: null,
        title: "[Doing] Inbox task",
        completed: false,
        revision: "1",
        tags: ["incoming"],
      },
    ];
    await act(async () => {
      await h.actions().syncNow();
    });
    expect(mocks.create).toHaveBeenCalledOnce();
    const imported = parseTaskMarkdown(mocks.source, mocks.tasks[0])!;
    expect(imported.title).toBe("Inbox task");
    expect(imported.project).toBe("Inbox");
    expect(imported.stage).toBe("doing");
    expect(imported.tags).toEqual(["incoming"]);
    reminders = operation === "move" ? [{ ...reminders[0], sectionId: "section-research", revision: "2" }] : [];
    await act(async () => {
      await h.actions().syncNow();
    });
    const changed = parseTaskMarkdown(mocks.source, mocks.tasks[0])!;
    if (operation === "move") expect(changed.project).toBe("Research");
    else expect(changed.status).toBe("cancelled");
    expect(h.sectionState()?.engine.pendingContainerDeletion).toBeUndefined();
    expect(h.sectionState()?.engine.mappings.find((mapping) => mapping.calendarId === inboxId)?.detached).not.toBe(
      true,
    );
    expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
    expect(
      apple.mock.calls.every(
        ([request]) => request.type === "section-snapshot" && request.calendarId === sectionRoot.id,
      ),
    ).toBe(true);
    expect(h.write).not.toHaveBeenCalled();
  },
);

test.each(["Inbox", "inbox"])(
  "setup refuses a real %s section before saving or enabling a selected list",
  async (title) => {
    const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async (request) =>
      request.type === "snapshot"
        ? { success: true, snapshot: { lists: [sectionRoot], reminders: [], defaultSourceId: "icloud" } }
        : { success: true, sectionSnapshot: { ...sectionSnapshot(), sections: [{ id: "real-inbox", title }] } },
    );
    const h = await mount(emptyRemindersSyncState(), apple, "/notes", emptyRemindersSectionSyncState());
    await act(async () => {
      await h.actions().connect();
      await h.actions().selectList!(sectionRoot.id);
    });
    expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/Inbox is reserved/u);
    expect(h.sectionState()?.connection).toBeUndefined();
    expect(h.sectionState()?.engine.enabled).toBe(false);
    expect(h.writeSections).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    expect(
      apple.mock.calls.every(([request]) => request.type === "snapshot" || request.type === "section-snapshot"),
    ).toBe(true);
  },
);

test("development keeps an enabled legacy personal connection paused without rewriting it", async () => {
  mocks.tasks = [parseTaskMarkdown(mocks.source, file)!];
  const saved = state(true);
  const h = await mount(saved, undefined, "/notes", emptyRemindersSectionSyncState(), true);
  expect(h.store.get(appleRemindersSyncAtom).legacyDevelopmentBlocked).toBe(true);
  expect(h.store.get(appleRemindersSyncAtom).enabled).toBe(false);
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(31_000);
    await h.actions().syncNow();
    await h.actions().setEnabled(true);
    await h.actions().setEnabled(false);
    await h.actions().renameProject!("Research", "Dev research");
  });
  expect(h.apple).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(h.writeSections).not.toHaveBeenCalled();
  expect(mocks.mutate).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
  expect(saved.enabled).toBe(true);
  await act(async () => {
    await h.actions().startSections!();
  });
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("sections");
  expect(h.store.get(appleRemindersSyncAtom).legacyDevelopmentBlocked).toBe(false);
  expect(h.store.get(appleRemindersSyncAtom).enabled).toBe(false);
  expect(h.write).not.toHaveBeenCalled();
  expect(h.writeSections).not.toHaveBeenCalled();
});

test("production continues to run its configured legacy connection", async () => {
  const h = await mount(state(true), undefined, "/notes", emptyRemindersSectionSyncState(), false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("legacy");
  expect(h.store.get(appleRemindersSyncAtom).legacyDevelopmentBlocked).toBe(false);
  expect(h.store.get(appleRemindersSyncAtom).enabled).toBe(true);
  expect(h.apple).toHaveBeenCalled();
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
});

test("development continues scoped section sync while leaving enabled legacy records unchanged", async () => {
  const apple = vi.fn<(request: AppleRemindersRequest) => Promise<AppleRemindersResponse>>(async () => ({
    success: true,
    sectionSnapshot: sectionSnapshot(),
  }));
  const h = await mount(state(true), apple, "/notes", sectionState(true), true);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("sections");
  expect(h.store.get(appleRemindersSyncAtom).legacyDevelopmentBlocked).toBe(false);
  expect(h.store.get(appleRemindersSyncAtom).enabled).toBe(true);
  expect(h.store.get(appleRemindersSyncAtom).error).toBeNull();
  expect(apple).toHaveBeenCalled();
  expect(
    apple.mock.calls.every(([request]) => request.type === "section-snapshot" && request.calendarId === sectionRoot.id),
  ).toBe(true);
  expect(h.write).not.toHaveBeenCalled();
  expect(h.writeSections).toHaveBeenCalled();
});

test("development preserves legacy recovery journals and requires the installed app to finish them", async () => {
  const saved = state(true);
  saved.pendingCreate = {
    direction: "to-apple",
    taskId: ID,
    path: file.relativePath,
    fields: { calendarId: "a", title: "Read paper", completed: false },
  };
  const h = await mount(saved, undefined, "/notes", emptyRemindersSectionSyncState(), true);
  const states: boolean[] = [];
  const unsubscribe = h.store.sub(appleRemindersSyncAtom, () => {
    states.push(h.store.get(appleRemindersSyncAtom).busy);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(31_000);
  });
  unsubscribe();
  expect(states).not.toContain(true);
  expect(h.store.get(appleRemindersSyncAtom).pendingCreate).toEqual(saved.pendingCreate);
  await act(async () => {
    await h.actions().resolvePending(null);
    await h.actions().startSections!();
  });
  expect(h.store.get(appleRemindersSyncAtom).mode).toBe("legacy");
  expect(h.store.get(appleRemindersSyncAtom).pendingCreate).toEqual(saved.pendingCreate);
  expect(h.store.get(appleRemindersSyncAtom).error).toMatch(/Finish the pending Reminders operation/u);
  expect(h.apple).not.toHaveBeenCalled();
  expect(h.write).not.toHaveBeenCalled();
  expect(h.writeSections).not.toHaveBeenCalled();
});
