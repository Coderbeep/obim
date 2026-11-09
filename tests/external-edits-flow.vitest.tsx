import { webcrypto } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, lstat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import type { PropsWithChildren } from "react";
import { afterEach, expect, test, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startAgentTaskServer } from "../src/main/agent-task-server";
import { WorkspaceIndexWatcher } from "../src/main/workspace-index-watcher";
import { overwriteWorkspaceFileIfVersion } from "../src/main/workspace-mutations";
import { readWorkspaceTextFile, toFileItem } from "../src/main/workspace-files";
import { useAgentTaskAccess } from "../src/renderer/src/features/task-board/useAgentTaskAccess";
import { useWorkspaceFileChanges } from "../src/renderer/src/app/useWorkspaceFileChanges";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { hydrateFileBufferAtom } from "../src/renderer/src/store/fileLifecycleStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { notificationsAtom } from "../src/renderer/src/store/NotificationsStore";
import { createTaskMarkdown } from "../src/renderer/src/features/task-board/taskBoardFiles";
import { getFrontmatterProperty, parseFrontmatter } from "../src/shared/frontmatter";
import type { AgentTaskEnvelope, AgentTaskRequest, AgentTaskResult } from "../src/shared/agent-tasks";
import type { WorkspaceFileChange } from "../src/shared/workspace-change";
import type { WorkspacePropertyQuery } from "../src/shared/workspace-index";

const io = vi.hoisted(() => ({ readTextFile: vi.fn(), saveFile: vi.fn(), createFile: vi.fn() }));
vi.mock("@renderer/features/files/workspaceFileService", () => io);

let directory: string;
let watcher: WorkspaceIndexWatcher | undefined;
let server: Awaited<ReturnType<typeof startAgentTaskServer>> | undefined;
let client: Client | undefined;
afterEach(async () => {
  watcher?.close();
  await client?.close();
  await server?.close();
  cleanup();
  vi.unstubAllGlobals();
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("real MCP, renderer mutations, atomic disk saves and native watcher preserve an open draft", async () => {
  vi.stubGlobal("crypto", webcrypto);
  directory = await mkdtemp(join(tmpdir(), "obim-external-flow-"));
  const path = join(directory, "Task.md");
  const source = createTaskMarkdown({ taskName: "Original" }) + "Original body\n";
  await writeFile(path, source);
  const file = toFileItem(path, await lstat(path), directory);
  io.readTextFile.mockImplementation(async (candidate: string) => {
    try {
      return { success: true, ...(await readWorkspaceTextFile(candidate)) };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  });
  io.saveFile.mockImplementation(async (candidate, content, version) =>
    overwriteWorkspaceFileIfVersion(candidate, content, version),
  );
  const listeners = new Set<(changes: WorkspaceFileChange[]) => void>();
  let command!: (envelope: AgentTaskEnvelope) => void | Promise<void>;
  const pending = new Map<string, (result: AgentTaskResult) => void>();
  window.config = { getMainDirectoryPathSync: () => directory } as Window["config"];
  window.api = {
    doesFileExist: async () => false,
    readIndexedDocuments: async (paths: string[]) =>
      paths.includes(path) ? [{ file, source: await readFile(path, "utf8") }] : [],
    queryWorkspaceProperty: async (query: WorkspacePropertyQuery) => {
      const value = getFrontmatterProperty(parseFrontmatter(await readFile(path, "utf8")), query.key)?.value;
      return value?.kind === "string" && (!query.value || query.value.value === value.value)
        ? [{ file, values: [{ type: "string", value: value.value }] }]
        : [];
    },
    onWorkspaceFilesChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onAgentTaskCommand: (listener) => {
      command = listener;
      return () => {};
    },
    respondToAgentTaskCommand: (id, result) => {
      pending.get(id)?.(result);
      pending.delete(id);
    },
    setAgentTaskHandler: async () => {},
  } as unknown as Window["api"];
  const store = createStore();
  const opened = await readWorkspaceTextFile(path);
  store.set(hydrateFileBufferAtom, path, opened.content, opened.version);
  store.set(fileBuffersByPathAtom, (buffers) => ({
    ...buffers,
    [path]: { ...buffers[path], editorText: source.replace("Original body", "My unsaved body") },
  }));
  const wrapper = ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>;
  renderHook(
    () => {
      useAgentTaskAccess();
      useWorkspaceFileChanges(true);
    },
    { wrapper },
  );
  watcher = new WorkspaceIndexWatcher(
    directory,
    async () => {},
    async () => {},
    (changes) => {
      for (const listener of listeners) listener(changes);
    },
  );
  expect(watcher.degraded).toBe(false);
  let requestId = 0;
  server = await startAgentTaskServer({
    token: "isolated-flow-test",
    port: 0,
    execute: (request: AgentTaskRequest) =>
      new Promise((resolve) => {
        const id = String(++requestId);
        pending.set(id, resolve);
        void command({ id, workspace: directory, request });
      }),
  });
  client = new Client({ name: "obim-flow-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(server.url), {
      requestInit: { headers: { Authorization: "Bearer isolated-flow-test" } },
    }),
  );
  const call = async (name: string, args: Record<string, unknown>) => {
    let result!: Awaited<ReturnType<Client["callTool"]>>;
    await act(async () => {
      result = await client!.callTool({ name, arguments: args });
    });
    const block = result.content as Array<{ type: string; text?: string }>;
    return { isError: result.isError, data: JSON.parse(block[0].text!) };
  };
  const read = await call("get_task", { path: "Task.md" });
  expect(read.data.task.hasUnsavedEdits).toBe(true);
  expect(read.data.task.body).toContain("My unsaved body");
  const updated = await call("update_task", {
    path: "Task.md",
    expectedVersion: read.data.task.version,
    changes: { dueDate: "2026-11-12" },
  });
  expect(updated.isError).toBe(false);
  const stale = await call("update_task", {
    path: "Task.md",
    expectedVersion: read.data.task.version,
    changes: { dueDate: "2026-11-20" },
  });
  expect(stale.isError).toBe(true);
  expect(stale.data.errorCode).toBe("stale_version");
  expect(await readFile(path, "utf8")).toContain("My unsaved body");
  expect(await readFile(path, "utf8")).toContain("task-due: 2026-11-12");
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(store.get(notificationsAtom)).toHaveLength(0);

  // A separate filesystem writer edits a field while the user's body remains unsaved.
  act(() =>
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      [path]: { ...buffers[path], editorText: buffers[path].editorText.replace("My unsaved body", "New unsaved body") },
    })),
  );
  const disk = await readFile(path, "utf8");
  await writeFile(path, disk.replace("2026-11-12", "2026-11-15"));
  await waitFor(() => expect(store.get(fileBuffersByPathAtom)[path].savedText).toContain("New unsaved body"), {
    timeout: 4000,
  });
  expect(await readFile(path, "utf8")).toContain("New unsaved body");
  expect(await readFile(path, "utf8")).toContain("task-due: 2026-11-15");
  expect(store.get(fileSaveStatesByPathAtom)[path].phase).toBe("saved");
  expect(store.get(notificationsAtom)).toHaveLength(0);

  // Actual overlap keeps both texts and blocks ordinary writes.
  act(() =>
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      [path]: {
        ...buffers[path],
        editorText: buffers[path].editorText.replace("New unsaved body", "Local overlapping body"),
      },
    })),
  );
  await writeFile(path, (await readFile(path, "utf8")).replace("New unsaved body", "Remote overlapping body"));
  await waitFor(() => expect(store.get(fileSaveStatesByPathAtom)[path].phase).toBe("conflict"), { timeout: 4000 });
  expect(store.get(fileBuffersByPathAtom)[path].editorText).toContain("Local overlapping body");
  expect(await readFile(path, "utf8")).toContain("Remote overlapping body");
  const latest = await call("get_task", { path: "Task.md" });
  const blocked = await call("update_task", {
    path: "Task.md",
    expectedVersion: latest.data.task.version,
    changes: { priority: "high" },
  });
  expect(blocked.isError).toBe(true);
  expect(await readFile(path, "utf8")).not.toContain("task-priority: high");
});
