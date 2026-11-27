import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  exists: vi.fn(() => true),
  handle: vi.fn(),
  calendarEnabled: true,
  onConfigChange: vi.fn(),
  unsubscribeConfig: vi.fn(),
}));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("node:fs", () => ({ existsSync: mocks.exists }));
vi.mock("../src/main/apple-calendar", () => ({ appleCalendarHelperPath: () => "/obim/apple-calendar" }));
vi.mock("../src/main/app-config", () => ({
  default: {
    getConfigValueSync: () => mocks.calendarEnabled,
    onConfigChange: mocks.onConfigChange,
  },
}));
vi.mock("../src/main/trusted-ipc", () => ({ trustedIpcMain: { handle: mocks.handle } }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: Object.assign(new EventEmitter(), { whenReady: () => Promise.resolve() }),
    powerMonitor: new EventEmitter(),
  };
});

import { app, powerMonitor, type WebContents } from "electron";
import { registerAppleCalendarWatchIpc } from "../src/main/apple-calendar-watch";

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
type Child = ReturnType<typeof childProcess>;
let dispose: () => void;
let subscribe: (event: { sender: WebContents }, watching: unknown) => void;
const setWatching = (contents: Sender, watching = true) =>
  subscribe({ sender: contents as unknown as WebContents }, watching);
const emit = (child: Child, value: unknown) => child.stdout.emit("data", Buffer.from(`${JSON.stringify(value)}\n`));
const delivered = (contents: Sender) => contents.send.mock.calls.map((call) => call[1]);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  mocks.exists.mockReturnValue(true);
  mocks.spawn.mockImplementation(childProcess);
  mocks.calendarEnabled = true;
  mocks.onConfigChange.mockReturnValue(mocks.unsubscribeConfig);
  dispose = registerAppleCalendarWatchIpc();
  subscribe = mocks.handle.mock.calls.find(([channel]) => channel === "set-apple-calendar-watching")![1];
  await Promise.resolve();
});
afterEach(() => {
  dispose();
  vi.useRealTimers();
  Object.defineProperty(process, "platform", platform);
});

it("shares one passive helper and stays idle until a subscriber exists", async () => {
  expect(mocks.spawn).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  const first = sender();
  setWatching(first);
  const child = mocks.spawn.mock.results[0].value as Child;
  expect(mocks.spawn).toHaveBeenCalledWith("/obim/apple-calendar", ["--watch-changes"], {
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
  });
  emit(child, { type: "ready" });
  setWatching(first);
  const second = sender(2);
  setWatching(second);
  expect(delivered(first)).toEqual([{ type: "ready" }]);
  expect(delivered(second)).toEqual([{ type: "ready" }]);
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("stops the watcher on disable and requires a fresh subscription after enabling", () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value as Child;
  emit(child, { type: "ready" });

  const onConfigChange = mocks.onConfigChange.mock.calls[0][0];
  mocks.calendarEnabled = false;
  onConfigChange(["appleCalendarEnabled"]);
  expect(child.kill).toHaveBeenCalledOnce();
  expect(() => setWatching(contents)).toThrow("turned off");
  emit(child, { type: "changed" });
  powerMonitor.emit("resume");
  expect(delivered(contents)).toEqual([{ type: "ready" }]);
  expect(mocks.spawn).toHaveBeenCalledOnce();

  mocks.calendarEnabled = true;
  onConfigChange(["appleCalendarEnabled"]);
  expect(mocks.spawn).toHaveBeenCalledOnce();
  setWatching(contents);
  expect(mocks.spawn).toHaveBeenCalledTimes(2);
});

it("handles fragmented and coalesced UTF-8 messages", () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value as Child;
  child.stdout.emit("data", Buffer.from('{"type":"rea'));
  child.stdout.emit("data", Buffer.from('dy"}\n{"type":"changed"}\n'));
  const bytes = Buffer.from(`${JSON.stringify({ type: "error", error: "Brak dostępu 📝" })}\n`);
  const split = bytes.indexOf(Buffer.from("📝")) + 1;
  child.stdout.emit("data", bytes.subarray(0, split));
  child.stdout.emit("data", bytes.subarray(split));
  expect(delivered(contents)).toEqual([
    { type: "ready" },
    { type: "changed" },
    { type: "error", error: "Brak dostępu 📝" },
  ]);
  expect(child.kill).toHaveBeenCalledOnce();
});

it.each([
  ["invalid JSON", "no\n"],
  ["null", "null\n"],
  ["unknown type", '{"type":"unknown"}\n'],
  ["changed before ready", '{"type":"changed"}\n'],
  ["invalid error", '{"type":"error","error":42}\n'],
  ["oversized error", `${JSON.stringify({ type: "error", error: "x".repeat(4097) })}\n`],
  ["oversized frame", "x".repeat(16 * 1024 + 1)],
])("stops on %s without an automatic retry loop", async (_name, message) => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value as Child;
  child.stdout.emit("data", Buffer.from(message));
  expect(child.kill).toHaveBeenCalledOnce();
  expect(delivered(contents)).toEqual([expect.objectContaining({ type: "error" })]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it("bounds helper diagnostics", () => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value as Child;
  child.stderr.emit("data", Buffer.alloc(16 * 1024 + 1));
  expect(child.kill).toHaveBeenCalledOnce();
  expect(delivered(contents)).toEqual([expect.objectContaining({ type: "error" })]);
});

it("times out startup and lets an explicit resubscription retry", async () => {
  const contents = sender();
  setWatching(contents);
  const first = mocks.spawn.mock.results[0].value as Child;
  await vi.advanceTimersByTimeAsync(15_000);
  expect(first.kill).toHaveBeenCalledOnce();
  expect(delivered(contents).at(-1)).toMatchObject({ type: "error", error: expect.stringContaining("did not start") });
  setWatching(contents);
  const second = mocks.spawn.mock.results[1].value as Child;
  emit(second, { type: "ready" });
  first.emit("close", 0);
  emit(first, { type: "changed" });
  emit(second, { type: "changed" });
  expect(delivered(contents).slice(-2)).toEqual([{ type: "ready" }, { type: "changed" }]);
  expect(second.kill).not.toHaveBeenCalled();
});

it.each(["close", "error", "stdin-error"])("surfaces helper %s without spinning", async (kind) => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value as Child;
  emit(child, { type: "ready" });
  if (kind === "stdin-error") child.stdin.emit("error", new Error("closed"));
  else child.emit(kind, kind === "error" ? new Error("failed") : 1);
  expect(delivered(contents).at(-1)).toMatchObject({ type: "error" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.spawn).toHaveBeenCalledOnce();
});

it("signals refresh on wake and restarts only a failed listener", () => {
  const contents = sender();
  setWatching(contents);
  const first = mocks.spawn.mock.results[0].value as Child;
  emit(first, { type: "ready" });
  powerMonitor.emit("resume");
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(delivered(contents).at(-1)).toEqual({ type: "changed" });
  first.emit("close", 1);
  powerMonitor.emit("resume");
  expect(mocks.spawn).toHaveBeenCalledTimes(2);
});

it("keeps the helper until the final subscriber leaves or crashes", () => {
  const first = sender();
  const second = sender(2);
  setWatching(first);
  setWatching(second);
  const child = mocks.spawn.mock.results[0].value as Child;
  setWatching(first, false);
  expect(child.kill).not.toHaveBeenCalled();
  second.emit("render-process-gone");
  expect(child.stdin.end).toHaveBeenCalledOnce();
  expect(child.kill).toHaveBeenCalledOnce();
  emit(child, { type: "ready" });
  expect(first.send).not.toHaveBeenCalled();
  expect(second.send).not.toHaveBeenCalled();
});

it.each(["destroyed", "send-error"])("drops a %s recipient safely", (kind) => {
  const contents = sender();
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value as Child;
  if (kind === "destroyed") contents.isDestroyed.mockReturnValue(true);
  else
    contents.send.mockImplementation(() => {
      throw new Error("gone");
    });
  emit(child, { type: "ready" });
  expect(child.kill).toHaveBeenCalledOnce();
});

it("rejects invalid/unsupported/missing-helper subscriptions and disposes only on actual quit", () => {
  const contents = sender();
  expect(() => subscribe({ sender: contents as unknown as WebContents }, "yes")).toThrow("Invalid");
  Object.defineProperty(process, "platform", { ...platform, value: "linux" });
  expect(() => setWatching(contents)).toThrow("macOS");
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  mocks.exists.mockReturnValue(false);
  expect(() => setWatching(contents)).toThrow("missing");
  expect(mocks.spawn).not.toHaveBeenCalled();
  mocks.exists.mockReturnValue(true);
  setWatching(contents);
  const child = mocks.spawn.mock.results[0].value as Child;
  app.emit("before-quit");
  expect(child.kill).not.toHaveBeenCalled();
  emit(child, { type: "ready" });
  app.emit("will-quit");
  expect(child.kill).toHaveBeenCalledOnce();
  expect(mocks.unsubscribeConfig).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  powerMonitor.emit("resume");
  expect(mocks.spawn).toHaveBeenCalledOnce();
  expect(() => setWatching(contents)).toThrow();
});
