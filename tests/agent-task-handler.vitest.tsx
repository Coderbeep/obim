import { webcrypto } from "node:crypto";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readWorkspaceTextFile } from "../src/main/workspace-files";
import { overwriteWorkspaceFileIfVersion } from "../src/main/workspace-mutations";
import { act, renderHook, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  boundaryMocks,
  fixtures,
  note,
  openedVersion,
  resetTaskBoardFixtures,
  cleanupTaskBoardFixtures,
} from "./task-board/fixtures";
import { useAgentTaskAccess } from "../src/renderer/src/features/task-board/useAgentTaskAccess";
import { createTaskMarkdown } from "../src/renderer/src/features/task-board/taskBoardFiles";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import type { AgentTaskEnvelope, AgentTaskRequest, AgentTaskResult } from "../src/shared/agent-tasks";

let command: (envelope: AgentTaskEnvelope) => void | Promise<void>;
const respond = vi.fn();
const register = vi.fn(async () => {});
const unsubscribe = vi.fn();
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  window.localStorage.clear();
  resetTaskBoardFixtures();
  respond.mockReset();
  register.mockClear();
  unsubscribe.mockClear();
  window.api.onAgentTaskCommand = (callback) => {
    command = callback;
    return unsubscribe;
  };
  window.api.respondToAgentTaskCommand = respond;
  window.api.setAgentTaskHandler = register;
});
afterEach(cleanupTaskBoardFixtures);

const mount = () => {
  const store = createStore();
  const wrapper = ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>;
  return { store, ...renderHook(useAgentTaskAccess, { wrapper }) };
};
const call = async (request: AgentTaskRequest) => {
  await act(async () => {
    await command({ id: "request", workspace: "/notes", request });
  });
  return respond.mock.calls.at(-1)![1] as AgentTaskResult;
};
const taskData = (result: AgentTaskResult) => {
  expect(result.success).toBe(true);
  if (!result.success) throw new Error(result.error);
  return result.data.task as { path: string; version: string; body: string };
};

test("serves creation and updates without an open board and synchronizes clean editor buffers", async () => {
  const view = mount();
  await waitFor(() => expect(register).toHaveBeenCalledWith("/notes", true));
  const task = taskData(
    await call({
      tool: "create_task",
      arguments: { requestId: "request-1", title: "Review", body: "Original context\n" },
    }),
  );
  expect(task.path).toBe("Tasks/Review.md");
  expect(boundaryMocks.createMarkdownFile).not.toHaveBeenCalled();
  const path = `/notes/${task.path}`;
  expect(fixtures.sources[path]).not.toContain("obim-agent-");
  act(() => {
    view.store.set(fileBuffersByPathAtom, {
      [path]: { savedText: fixtures.sources[path], editorText: fixtures.sources[path], version: openedVersion },
    });
  });
  const updated = taskData(
    await call({
      tool: "update_task",
      arguments: { path: task.path, expectedVersion: task.version, changes: { body: "Updated context\n" } },
    }),
  );
  expect(updated.body).toBe("Updated context\n");
  expect(fixtures.sources[path]).toContain("Updated context");
  expect(view.store.get(fileBuffersByPathAtom)[path]?.editorText).toBe(fixtures.sources[path]);
  expect(view.store.get(fileBuffersByPathAtom)[path]?.savedText).toBe(fixtures.sources[path]);
  view.unmount();
  expect(unsubscribe).toHaveBeenCalled();
  expect(register).toHaveBeenLastCalledWith("/notes", false);
});

test("keeps creation receipts outside notes and reuses them after a handler remount", async () => {
  const request: AgentTaskRequest = {
    tool: "create_task",
    arguments: { requestId: "durable-request", title: "Review", body: "Context\n" },
  };
  const first = mount();
  await waitFor(() => expect(register).toHaveBeenCalledWith("/notes", true));
  const task = taskData(await call(request));
  expect(fixtures.sources[`/notes/${task.path}`]).not.toContain("obim-agent-");
  const key = `obim:agent-task-creation:${JSON.stringify(["/notes", request.arguments.requestId])}`;
  expect(JSON.parse(window.localStorage.getItem(key)!)).toMatchObject({ path: task.path });
  first.unmount();
  const second = mount();
  const retry = await call(request);
  expect(retry).toMatchObject({ success: true, data: { reused: true } });
  expect(taskData(retry).path).toBe(task.path);
  second.unmount();
});

test("rejects a different task at the same path even with the original buffer open", async () => {
  const request: AgentTaskRequest = {
    tool: "create_task",
    arguments: { requestId: "replacement", title: "Review" },
  };
  const view = mount();
  const task = taskData(await call(request));
  const path = `/notes/${task.path}`;
  const source = fixtures.sources[path];
  act(() =>
    view.store.set(fileBuffersByPathAtom, {
      [path]: { savedText: source, editorText: source + "Draft", version: openedVersion },
    }),
  );
  expect(taskData(await call(request)).body).toContain("Draft");
  fixtures.sources[path] = createTaskMarkdown({ taskName: "Unrelated" });
  boundaryMocks.readTextFile.mockImplementation(async () => ({
    success: true,
    content: fixtures.sources[path],
    version: { ...openedVersion, id: "replacement" },
  }));
  expect(await call(request)).toMatchObject({ success: false, error: expect.stringContaining("list_tasks") });
  act(() => view.store.set(fileBuffersByPathAtom, {}));
  expect(await call(request)).toMatchObject({ success: false, error: expect.stringContaining("list_tasks") });
  expect(boundaryMocks.createFile).toHaveBeenCalledTimes(1);
});

test("follows a checked atomic save across restarts but rejects an external replacement", async () => {
  const directory = await mkdtemp(join(tmpdir(), "obim-receipt-"));
  const file = join(directory, "Review.md");
  const path = "/notes/Tasks/Review.md";
  const request: AgentTaskRequest = {
    tool: "create_task",
    arguments: { requestId: "disk-test", title: "Review" },
  };
  const { saveFile } = await vi.importActual<typeof import("../src/renderer/src/features/files/workspaceFileService")>(
    "../src/renderer/src/features/files/workspaceFileService",
  );
  try {
    boundaryMocks.createFile.mockImplementationOnce(async (_directory: string, _filename: string, content: string) => {
      await writeFile(file, content, { flag: "wx" });
      fixtures.sources[path] = content;
      return { success: true, file: { ...note(path), version: (await readWorkspaceTextFile(file)).version } };
    });
    boundaryMocks.readTextFile.mockImplementation(async () => ({
      success: true,
      ...(await readWorkspaceTextFile(file)),
    }));
    window.api.saveFile = (_path, content, version) => overwriteWorkspaceFileIfVersion(file, content, version);
    const first = mount();
    expect(await call(request)).toMatchObject({ success: true });
    const initial = await readWorkspaceTextFile(file);
    const updated = initial.content + "Authored changes\n";
    expect(await saveFile(path, updated, initial.version)).toMatchObject({ success: true });
    fixtures.sources[path] = updated;
    first.unmount();
    mount();
    expect(taskData(await call(request)).body).toContain("Authored changes");
    // Keep the original file alive so the filesystem cannot immediately recycle its inode.
    await rename(file, join(directory, "Moved.md"));
    fixtures.sources[path] = createTaskMarkdown({ taskName: "Unrelated" });
    await writeFile(file, fixtures.sources[path], { flag: "wx" });
    expect(await call(request)).toMatchObject({ success: false, error: expect.stringContaining("list_tasks") });
    expect(boundaryMocks.createFile).toHaveBeenCalledTimes(1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("another creation takes ownership of a reused path even when file IDs are recycled", async () => {
  const first: AgentTaskRequest = {
    tool: "create_task",
    arguments: { requestId: "first", title: "Review" },
  };
  const second: AgentTaskRequest = {
    tool: "create_task",
    arguments: { requestId: "second", title: "Review", body: "Second task" },
  };
  mount();
  const task = taskData(await call(first));
  delete fixtures.sources[`/notes/${task.path}`];
  expect(taskData(await call(second)).path).toBe(task.path);
  expect(await call(first)).toMatchObject({ success: false, error: expect.stringContaining("list_tasks") });
  expect(taskData(await call(second)).body).toContain("Second task");
  expect(boundaryMocks.createFile).toHaveBeenCalledTimes(2);
});

test("keeps a legacy path-only receipt reserved without trusting a file at that path", async () => {
  const request: AgentTaskRequest = {
    tool: "create_task",
    arguments: { requestId: "legacy", title: "Review" },
  };
  mount();
  const task = taskData(await call(request));
  window.localStorage.removeItem(`obim:agent-task-file:${JSON.stringify(["/notes", `/notes/${task.path}`])}`);
  expect(await call(request)).toMatchObject({ success: false, error: expect.stringContaining("list_tasks") });
  expect(boundaryMocks.createFile).toHaveBeenCalledTimes(1);
});

test("rejects stale draft intent, reports disk failures, and rejects requests for another workspace", async () => {
  const file = note("/notes/Task.md");
  fixtures.sources[file.path] = createTaskMarkdown({ taskName: "Original" });
  const view = mount();
  const task = taskData(await call({ tool: "get_task", arguments: { path: "Task.md" } }));
  const update: AgentTaskRequest = {
    tool: "update_task",
    arguments: { path: task.path, expectedVersion: task.version, changes: { title: "Revised" } },
  };
  act(() => {
    view.store.set(fileBuffersByPathAtom, {
      [file.path]: {
        savedText: fixtures.sources[file.path],
        editorText: `${fixtures.sources[file.path]}Draft`,
        version: openedVersion,
      },
    });
  });
  expect(await call(update)).toMatchObject({
    success: false,
    errorCode: "stale_version",
    error: expect.stringContaining("changed"),
  });
  expect(boundaryMocks.saveFile).not.toHaveBeenCalled();
  act(() => {
    view.store.set(fileBuffersByPathAtom, {});
  });
  boundaryMocks.saveFile.mockResolvedValueOnce({ success: false, error: "Disk conflict" });
  expect(await call(update)).toEqual({ success: false, error: "Disk conflict" });
  await act(async () => {
    await command({ id: "wrong-workspace", workspace: "/other", request: update });
  });
  expect(respond).toHaveBeenLastCalledWith("wrong-workspace", { success: false, error: "The workspace changed." });
});

test("updates a stable unsaved task draft and preserves typing accepted during persistence", async () => {
  const file = note("/notes/Task.md");
  const source = createTaskMarkdown({ taskName: "Original" });
  const draft = source + "My unsaved context\n";
  fixtures.sources[file.path] = source;
  const view = mount();
  act(() =>
    view.store.set(fileBuffersByPathAtom, {
      [file.path]: { savedText: source, editorText: draft, version: openedVersion },
    }),
  );
  const task = taskData(await call({ tool: "get_task", arguments: { path: "Task.md" } }));
  expect(task).toMatchObject({ hasUnsavedEdits: true, body: "My unsaved context\n" });
  let finish!: () => void;
  boundaryMocks.saveFile.mockImplementationOnce(async (path: string, content: string) => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    fixtures.sources[path] = content;
    return { success: true, version: { ...openedVersion, mtimeMs: 200 } };
  });
  let saving!: Promise<AgentTaskResult>;
  act(() => {
    saving = call({
      tool: "update_task",
      arguments: { path: "Task.md", expectedVersion: task.version, changes: { dueDate: "2026-11-12" } },
    });
  });
  await waitFor(() => expect(boundaryMocks.saveFile).toHaveBeenCalled());
  act(() =>
    view.store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      [file.path]: { ...buffers[file.path], editorText: buffers[file.path].editorText + "More typing\n" },
    })),
  );
  await act(async () => {
    finish();
    await saving;
  });
  expect((await saving).success).toBe(true);
  expect(fixtures.sources[file.path]).toContain("My unsaved context");
  expect(fixtures.sources[file.path]).toContain("task-due: 2026-11-12");
  expect(fixtures.sources[file.path]).not.toContain("More typing");
  const buffer = view.store.get(fileBuffersByPathAtom)[file.path];
  expect(buffer.savedText).toBe(fixtures.sources[file.path]);
  expect(buffer.editorText).toContain("More typing");
  expect(buffer.editorText).toContain("task-due: 2026-11-12");
});
