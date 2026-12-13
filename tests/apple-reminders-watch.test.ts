import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  exists: vi.fn(() => true),
  handle: vi.fn(),
  scope: vi.fn((root: unknown) => root as string),
  generation: 0,
  configListener: undefined as ((keys: string[]) => void) | undefined,
  unsubscribeConfig: vi.fn(),
}));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("node:fs", () => ({ existsSync: mocks.exists }));
vi.mock("../src/main/apple-reminders", () => ({ appleRemindersHelperPath: () => "/obim/apple-reminders" }));
vi.mock("../src/main/reminders-request-scope", () => ({ assertRemindersWatchScope: mocks.scope }));
vi.mock("../src/main/trusted-ipc", () => ({ trustedIpcMain: { handle: mocks.handle } }));
vi.mock("../src/main/app-config", () => ({
  default: {
    getWorkspaceGenerationSync: () => mocks.generation,
    onConfigChange: (listener: (keys: string[]) => void) => {
      mocks.configListener = listener;
      return mocks.unsubscribeConfig;
    },
  },
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: Object.assign(new EventEmitter(), { whenReady: () => Promise.resolve() }),
    powerMonitor: new EventEmitter(),
  };
});

import { app, powerMonitor, type WebContents } from "electron";
import { registerAppleRemindersWatchIpc } from "../src/main/apple-reminders-watch";

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const childProcess = () =>
  Object.assign(new EventEmitter(), {
    stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    kill: vi.fn(),
  });
const sender = (id = 1) => Object.assign(new EventEmitter(), { id, isDestroyed: vi.fn(() => false), send: vi.fn() });
type Sender = ReturnType<typeof sender>;
let dispose: () => void;
let subscribe: (event: { sender: WebContents }, workspacePath: unknown, watching: unknown) => void;
const setWatching = (contents: Sender, watching = true, root = "/notes") =>
  subscribe({ sender: contents as unknown as WebContents }, root, watching);
const emit = (child: ReturnType<typeof childProcess>, value: unknown) =>
  child.stdout.emit("data", Buffer.from(`${JSON.stringify(value)}\n`));
const delivered = (contents: Sender) => contents.send.mock.calls.map((call) => call[1]);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  mocks.generation = 0;
  mocks.exists.mockReturnValue(true);
  mocks.scope.mockImplementation((root) => root as string);
  mocks.spawn.mockImplementation(childProcess);
  dispose = registerAppleRemindersWatchIpc();
  subscribe = mocks.handle.mock.calls.find((call) => call[0] === "set-apple-reminders-watching")![1];
  await Promise.resolve();
});
afterEach(() => {
  dispose();
  vi.useRealTimers();
  Object.defineProperty(process, "platform", platform);
});

it("starts one passive helper for enabled subscribers and does nothing on idle time", async () => {
  const first = sender();
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  setWatching(first);
  const child = mocks.spawn.mock.results[0].value;
  expect(mocks.spawn).toHaveBeenCalledWith("/obim/apple-reminders", ["--watch-changes"], {
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
  });
  expect(vi.getTimerCount()).toBe(1);
  emit(child, { type: "ready" });
  setWatching(first);
  const second = sender(2);
  setWatching(second);
  expect(delivered(first)).toEqual([{ workspacePath: "/notes", type: "ready" }]);
  expect(delivered(second)).toEqual([{ workspacePath: "/notes", type: "ready" }]);
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(first.send).toHaveBeenCalledOnce();
  expect(second.send).toHaveBeenCalledOnce();
  expect(child.stdin.end).not.toHaveBeenCalled();
});

it("frames fragmented events and forwards each change only to its workspace", () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  child.stdout.emit("data", Buffer.from('{"type":"rea'));
  expect(contents.send).not.toHaveBeenCalled();
  child.stdout.emit("data", Buffer.from('dy"}\n{"type":"changed"}\n{"type":'));
  child.stdout.emit("data", Buffer.from('"changed"}\n'));
  expect(delivered(contents)).toEqual([
    { workspacePath: "/notes", type: "ready" },
    { workspacePath: "/notes", type: "changed" },
    { workspacePath: "/notes", type: "changed" },
  ]);
});

it("preserves UTF-8 errors split between buffers and never restarts automatically", async () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  const bytes = Buffer.from(`${JSON.stringify({ type: "error", error: "Brak dostępu 📝" })}\n`);
  const split = bytes.indexOf(Buffer.from("📝")) + 1;
  child.stdout.emit("data", bytes.subarray(0, split));
  child.stdout.emit("data", bytes.subarray(split));
  expect(delivered(contents)).toEqual([{ workspacePath: "/notes", type: "error", error: "Brak dostępu 📝" }]);
  expect(child.kill).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it.each([
  "not JSON\n",
  "null\n",
  '{"type":"unknown"}\n',
  '{"type":"changed"}\n',
  '{"type":"error","error":42}\n',
  `${JSON.stringify({ type: "error", error: "x".repeat(4097) })}\n`,
  "x".repeat(16 * 1024 + 1),
])("stops on malformed or oversized native events without retries: %s", async (message) => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  child.stdout.emit("data", Buffer.from(message));
  expect(child.kill).toHaveBeenCalledOnce();
  expect(delivered(contents)).toEqual([expect.objectContaining({ type: "error" })]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it("bounds diagnostics instead of allowing a noisy helper to grow indefinitely", () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  child.stderr.emit("data", Buffer.alloc(16 * 1024));
  expect(contents.send).not.toHaveBeenCalled();
  child.stderr.emit("data", Buffer.from("x"));
  expect(child.kill).toHaveBeenCalledOnce();
  expect(delivered(contents)).toEqual([expect.objectContaining({ type: "error" })]);
});

it("reports a startup timeout once and permits a later explicit retry", async () => {
  const contents = sender();
  setWatching(contents);
  const first = mocks.spawn.mock.results[0].value;
  await vi.advanceTimersByTimeAsync(15_000);
  expect(first.kill).toHaveBeenCalledOnce();
  expect(delivered(contents)).toEqual([
    expect.objectContaining({ type: "error", error: expect.stringContaining("did not start") }),
  ]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
  setWatching(contents);
  expect(mocks.spawn).toHaveBeenCalledTimes(2);
  const second = mocks.spawn.mock.results[1].value;
  emit(second, { type: "ready" });
  first.emit("close", 0);
  emit(first, { type: "changed" });
  emit(second, { type: "changed" });
  expect(second.kill).not.toHaveBeenCalled();
  expect(delivered(contents).slice(-2)).toEqual([
    { workspacePath: "/notes", type: "ready" },
    { workspacePath: "/notes", type: "changed" },
  ]);
});

it.each(["close", "error", "stdin-error"])("makes helper %s visible without a retry loop", async (kind) => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  emit(child, { type: "ready" });
  if (kind === "stdin-error") child.stdin.emit("error", new Error("closed"));
  else child.emit(kind, kind === "error" ? new Error("failed") : 1);
  expect(delivered(contents).at(-1)).toMatchObject({ workspacePath: "/notes", type: "error" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it("resumes with one activity signal and restarts only a failed listener", () => {
  const contents = sender();
  setWatching(contents);
  const first = mocks.spawn.mock.results[0].value;
  emit(first, { type: "ready" });
  powerMonitor.emit("resume");
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(delivered(contents).at(-1)).toEqual({ workspacePath: "/notes", type: "changed" });
  first.emit("close", 1);
  powerMonitor.emit("resume");
  expect(mocks.spawn).toHaveBeenCalledTimes(2);
  emit(mocks.spawn.mock.results[1].value, { type: "ready" });
  expect(delivered(contents).at(-1)).toEqual({ workspacePath: "/notes", type: "ready" });
});

it("retains the listener until the last subscriber pauses or closes", () => {
  const first = sender();
  const second = sender(2);
  setWatching(first);
  setWatching(second);
  const child = mocks.spawn.mock.results[0].value;
  emit(child, { type: "ready" });
  setWatching(first, false);
  expect(child.kill).not.toHaveBeenCalled();
  second.emit("destroyed");
  expect(child.stdin.end).toHaveBeenCalledOnce();
  expect(child.kill).toHaveBeenCalledOnce();
  first.send.mockClear();
  second.send.mockClear();
  emit(child, { type: "changed" });
  expect(first.send).not.toHaveBeenCalled();
  expect(second.send).not.toHaveBeenCalled();
});

it("keeps forwarding changes when another renderer disconnects during delivery", () => {
  const closed = sender();
  const live = sender(2);
  setWatching(closed);
  setWatching(live);
  const child = mocks.spawn.mock.results[0].value;
  closed.send.mockImplementation(() => {
    throw new Error("Renderer disconnected");
  });
  emit(child, { type: "ready" });
  emit(child, { type: "changed" });
  expect(closed.send).toHaveBeenCalledOnce();
  expect(delivered(live)).toEqual([
    { workspacePath: "/notes", type: "ready" },
    { workspacePath: "/notes", type: "changed" },
  ]);
  expect(child.kill).not.toHaveBeenCalled();
  setWatching(live, false);
  expect(child.kill).toHaveBeenCalledOnce();
});

it("drops a crashed renderer and a destroyed recipient", () => {
  const first = sender();
  setWatching(first);
  const firstChild = mocks.spawn.mock.results[0].value;
  first.emit("render-process-gone");
  expect(firstChild.kill).toHaveBeenCalledOnce();
  const second = sender(2);
  setWatching(second);
  const secondChild = mocks.spawn.mock.results[1].value;
  second.isDestroyed.mockReturnValue(true);
  emit(secondChild, { type: "ready" });
  expect(secondChild.kill).toHaveBeenCalledOnce();
  expect(second.send).not.toHaveBeenCalled();
});

it("ignores stale unsubscribe calls and prevents old-workspace events after a round trip", () => {
  const contents = sender();
  setWatching(contents);
  const first = mocks.spawn.mock.results[0].value;
  emit(first, { type: "ready" });
  mocks.generation = 2;
  emit(first, { type: "changed" });
  expect(first.kill).toHaveBeenCalledOnce();
  expect(contents.send).toHaveBeenCalledOnce();
  setWatching(contents, true, "/other");
  const second = mocks.spawn.mock.results[1].value;
  setWatching(contents, false, "/notes");
  emit(second, { type: "ready" });
  expect(second.kill).not.toHaveBeenCalled();
  expect(delivered(contents).at(-1)).toEqual({ workspacePath: "/other", type: "ready" });
});

it("stops immediately on workspace change and does not restart without a new subscriber", () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  mocks.configListener!(["theme"]);
  expect(child.kill).not.toHaveBeenCalled();
  mocks.configListener!(["mainDirectory"]);
  expect(child.kill).toHaveBeenCalledOnce();
  powerMonitor.emit("resume");
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(contents.send).not.toHaveBeenCalled();
});

it("rechecks the enabled ownership scope before every delivered event", () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  emit(child, { type: "ready" });
  mocks.scope.mockImplementation(() => {
    throw new Error("paused or different owner");
  });
  emit(child, { type: "changed" });
  expect(child.kill).toHaveBeenCalledOnce();
  expect(delivered(contents)).toEqual([
    { workspacePath: "/notes", type: "ready" },
    { workspacePath: "/notes", type: "error", error: "paused or different owner" },
  ]);
});

it("rejects invalid, unsupported, missing-helper and unauthorized subscriptions before starting", () => {
  const contents = sender();
  expect(() => subscribe({ sender: contents as unknown as WebContents }, "/notes", "yes")).toThrow("Invalid");
  expect(() => subscribe({ sender: contents as unknown as WebContents }, null, true)).toThrow("Invalid");
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  expect(() => setWatching(contents)).toThrow("macOS");
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  mocks.scope.mockImplementation(() => {
    throw new Error("Not the owner");
  });
  expect(() => setWatching(contents)).toThrow("Not the owner");
  mocks.scope.mockImplementation((root) => root as string);
  mocks.exists.mockReturnValue(false);
  expect(() => setWatching(contents)).toThrow("missing");
  expect(mocks.spawn).not.toHaveBeenCalled();
});

it("a canceled quit keeps the observer usable until the app actually quits", async () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value;
  app.emit("before-quit", { preventDefault() {} });
  expect(child.kill).not.toHaveBeenCalled();
  emit(child, { type: "ready" });
  setWatching(contents);
  powerMonitor.emit("resume");
  expect(delivered(contents).at(-1)).toEqual({ workspacePath: "/notes", type: "changed" });
  app.emit("will-quit", { preventDefault() {} });
  expect(child.kill).toHaveBeenCalledOnce();
  expect(mocks.unsubscribeConfig).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  powerMonitor.emit("resume");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(() => setWatching(contents)).toThrow();
});
