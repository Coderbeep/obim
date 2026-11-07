import { beforeEach, expect, test, vi } from "vitest";
import type { AgentTaskAccess, AgentTaskEnvelope, AgentTaskRequest, AgentTaskResult } from "../src/shared/agent-tasks";

const mocks = vi.hoisted(() => ({
  access: undefined as AgentTaskAccess | undefined,
  workspace: "/notes",
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  events: new Map<string, (...args: unknown[]) => unknown>(),
  changes: [] as Array<(keys: string[]) => void>,
  start: vi.fn(),
  close: vi.fn(async () => {}),
}));
vi.mock("electron", () => ({
  app: {
    whenReady: () => Promise.resolve(),
    on: (name: string, listener: (...args: unknown[]) => unknown) => mocks.events.set(name, listener),
  },
}));
vi.mock("../src/main/trusted-ipc", () => ({
  trustedIpcMain: {
    handle: (name: string, listener: (...args: unknown[]) => unknown) => mocks.handlers.set(name, listener),
    on: (name: string, listener: (...args: unknown[]) => unknown) => mocks.handlers.set(name, listener),
  },
}));
vi.mock("../src/main/app-config", () => ({
  default: {
    isPropertyDefinedSync: () => mocks.access !== undefined,
    getConfigValueSync: () => mocks.access,
    getWorkspaceStatusSync: () => ({ status: "ready", path: mocks.workspace }),
    onConfigChange: (listener: (keys: string[]) => void) => mocks.changes.push(listener),
    updateConfig: async (_key: string, value: AgentTaskAccess | undefined) => {
      mocks.access = value;
      mocks.changes.forEach((listener) => listener(["agentTaskAccess"]));
    },
  },
}));
vi.mock("../src/main/agent-task-server", () => ({ startAgentTaskServer: mocks.start }));
import { registerAgentTaskAccessIpc } from "../src/main/agent-task-access";

const invoke = (name: string, ...args: unknown[]) => mocks.handlers.get(name)!({}, ...args);
const contents = () => ({ isDestroyed: () => false, once: vi.fn(), send: vi.fn() });
const taskRequest: AgentTaskRequest = { tool: "list_tasks", arguments: {} };
beforeEach(async () => {
  mocks.access = undefined;
  mocks.workspace = "/notes";
  mocks.handlers.clear();
  mocks.events.clear();
  mocks.changes.length = 0;
  mocks.start.mockReset().mockResolvedValue({ url: "http://127.0.0.1:47823/mcp", close: mocks.close });
  mocks.close.mockClear();
  registerAgentTaskAccessIpc();
  await invoke("get-agent-task-access");
});

test("defaults off, persists workspace-bound credentials, and revokes/rotates them", async () => {
  expect(await invoke("get-agent-task-access")).toEqual({ enabled: false });
  expect(mocks.start).not.toHaveBeenCalled();
  const enabled = await invoke("set-agent-task-access", "/notes", true);
  expect(enabled).toMatchObject({
    enabled: true,
    workspace: "/notes",
    token: expect.stringMatching(/^[a-f0-9]{64}$/),
    url: expect.stringContaining("127.0.0.1"),
  });
  const previous = mocks.access!.token;
  expect(await invoke("set-agent-task-access", "/notes", false)).toEqual({ enabled: false });
  expect(mocks.close).toHaveBeenCalled();
  await invoke("set-agent-task-access", "/notes", true);
  expect(mocks.access!.token).not.toBe(previous);
  await invoke("set-agent-task-access", "/notes", false);
});

test("dispatches only to the registered workspace renderer and accepts only its correlated reply", async () => {
  await invoke("set-agent-task-access", "/notes", true);
  const execute = mocks.start.mock.calls[0][0].execute as (request: AgentTaskRequest) => Promise<AgentTaskResult>;
  expect(await execute(taskRequest)).toMatchObject({ success: false, error: expect.stringContaining("Open") });
  const renderer = contents();
  mocks.handlers.get("set-agent-task-handler")!({ sender: renderer }, "/notes", true);
  mocks.handlers.get("set-agent-task-handler")!({ sender: renderer }, "/notes", false);
  mocks.handlers.get("set-agent-task-handler")!({ sender: renderer }, "/notes", true);
  expect(renderer.once).toHaveBeenCalledTimes(1);
  const result = execute(taskRequest);
  const envelope = renderer.send.mock.calls[0][1] as AgentTaskEnvelope;
  expect(envelope).toMatchObject({ workspace: "/notes", request: taskRequest });
  mocks.handlers.get("agent-task-result")!({ sender: contents() }, envelope.id, {
    success: true,
    data: { wrong: true },
  });
  mocks.handlers.get("agent-task-result")!({ sender: renderer }, envelope.id, { success: true, data: { tasks: [] } });
  expect(await result).toEqual({ success: true, data: { tasks: [] } });
  await invoke("set-agent-task-access", "/notes", false);
});

test("workspace changes close the endpoint, reject pending calls, and never grant the new workspace access", async () => {
  await invoke("set-agent-task-access", "/notes", true);
  const renderer = contents();
  mocks.handlers.get("set-agent-task-handler")!({ sender: renderer }, "/notes", true);
  const result = mocks.start.mock.calls[0][0].execute(taskRequest) as Promise<AgentTaskResult>;
  mocks.workspace = "/other";
  mocks.changes.forEach((listener) => listener(["mainDirectory"]));
  expect(await result).toMatchObject({ success: false, error: expect.stringContaining("workspace changed") });
  expect(await invoke("get-agent-task-access")).toEqual({ enabled: false });
  expect(mocks.close).toHaveBeenCalled();
  await expect(invoke("set-agent-task-access", "/notes", true)).rejects.toThrow("workspace changed");
});

test("reports endpoint startup failure without claiming a working URL", async () => {
  mocks.start.mockRejectedValueOnce(new Error("Port is already in use"));
  expect(await invoke("set-agent-task-access", "/notes", true)).toMatchObject({
    enabled: true,
    error: "Port is already in use",
  });
  expect(await invoke("get-agent-task-access")).not.toHaveProperty("url");
  await invoke("set-agent-task-access", "/notes", false);
});

test("binds Windows workspaces using the renderer's portable path representation", async () => {
  mocks.workspace = "C:\\Notes";
  expect(await invoke("set-agent-task-access", "C:/Notes", true)).toMatchObject({
    enabled: true,
    workspace: "C:/Notes",
  });
  await invoke("set-agent-task-access", "C:/Notes", false);
});
