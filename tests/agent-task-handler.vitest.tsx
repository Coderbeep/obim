import { webcrypto } from "node:crypto";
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

test("does not write unsaved drafts, reports disk conflicts, and rejects requests for another workspace", async () => {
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
  expect(await call(update)).toMatchObject({ success: false, error: expect.stringContaining("unsaved") });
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
