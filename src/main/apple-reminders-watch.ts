import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { app, powerMonitor, type WebContents } from "electron";
import type { AppleRemindersChangeEvent } from "@shared/apple-reminders";
import { appleRemindersHelperPath } from "./apple-reminders";
import { assertRemindersWatchScope } from "./reminders-request-scope";
import ConfigManager from "./app-config";
import { trustedIpcMain as ipcMain } from "./trusted-ipc";

interface Subscription {
  sender: WebContents;
  workspacePath: string;
  generation: number;
}

interface Watcher {
  child: ChildProcessWithoutNullStreams;
  ready: boolean;
  timeout: ReturnType<typeof setTimeout>;
}

type WatchEvent = { type: "ready" | "changed" } | { type: "error"; error: string };

export const registerAppleRemindersWatchIpc = () => {
  const subscriptions = new Map<number, Subscription>();
  const registeredSenders = new WeakSet<WebContents>();
  let watcher: Watcher | undefined;
  let disposed = false;

  const stop = () => {
    if (!watcher) return;
    const previous = watcher;
    watcher = undefined;
    clearTimeout(previous.timeout);
    previous.child.stdin.end();
    previous.child.kill();
  };
  const drop = (id: number) => {
    subscriptions.delete(id);
    if (!subscriptions.size) stop();
  };
  const send = (subscription: Subscription, event: WatchEvent) => {
    if (subscription.sender.isDestroyed()) {
      drop(subscription.sender.id);
      return;
    }
    try {
      if (subscription.generation !== ConfigManager.getWorkspaceGenerationSync()) {
        drop(subscription.sender.id);
        return;
      }
      assertRemindersWatchScope(subscription.workspacePath);
    } catch (cause) {
      drop(subscription.sender.id);
      subscription.sender.send("apple-reminders-changed", {
        workspacePath: subscription.workspacePath,
        type: "error",
        error: cause instanceof Error ? cause.message : "The Reminders connection changed. Reconnect in Settings.",
      });
      return;
    }
    const message: AppleRemindersChangeEvent = { ...event, workspacePath: subscription.workspacePath };
    subscription.sender.send("apple-reminders-changed", message);
  };
  const broadcast = (event: WatchEvent) => {
    for (const subscription of subscriptions.values()) send(subscription, event);
  };
  const start = () => {
    if (watcher || disposed || !subscriptions.size) return;
    const helper = appleRemindersHelperPath();
    if (!existsSync(helper)) throw new Error("Apple Reminders support is missing. Rebuild or reinstall Obim.");
    const child = spawn(helper, ["--watch-changes"], { stdio: ["pipe", "pipe", "pipe"], shell: false });
    const current: Watcher = {
      child,
      ready: false,
      timeout: setTimeout(() => fail("The Reminders change listener did not start. Focus Obim to retry."), 15_000),
    };
    watcher = current;
    let buffer = Buffer.alloc(0);
    let stderrBytes = 0;
    const fail = (error: string) => {
      if (watcher !== current) return;
      stop();
      broadcast({ type: "error", error });
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (watcher !== current) return;
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length > 16 * 1024) {
        fail("The Reminders change listener returned an oversized message. Focus Obim to retry.");
        return;
      }
      let newline: number;
      while ((newline = buffer.indexOf(10)) !== -1) {
        const line = buffer.subarray(0, newline).toString("utf8");
        buffer = buffer.subarray(newline + 1);
        try {
          const event: unknown = JSON.parse(line);
          if (!event || typeof event !== "object" || !("type" in event)) throw new Error("Invalid event");
          if (event.type === "ready" && !current.ready) {
            current.ready = true;
            clearTimeout(current.timeout);
            broadcast({ type: "ready" });
          } else if (event.type === "changed" && current.ready) {
            broadcast({ type: "changed" });
          } else if (
            event.type === "error" &&
            "error" in event &&
            typeof event.error === "string" &&
            event.error.length > 0 &&
            event.error.length <= 4096
          ) {
            fail(event.error);
          } else throw new Error("Invalid event");
        } catch {
          fail("The Reminders change listener returned an invalid message. Focus Obim to retry.");
        }
        if (watcher !== current) return;
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > 16 * 1024) fail("The Reminders change listener failed. Focus Obim to retry.");
    });
    child.on("error", () => fail("The Reminders change listener could not start. Focus Obim to retry."));
    child.stdin.on("error", () => fail("The Reminders change listener disconnected. Focus Obim to retry."));
    child.on("close", () => fail("Automatic Reminders updates stopped. Focus Obim to reconnect."));
  };

  ipcMain.handle("set-apple-reminders-watching", (event, workspacePath: unknown, watching: unknown) => {
    if (typeof watching !== "boolean" || typeof workspacePath !== "string")
      throw new Error("Invalid Reminders change subscription.");
    if (!watching) {
      if (subscriptions.get(event.sender.id)?.workspacePath === path.resolve(workspacePath)) drop(event.sender.id);
      return;
    }
    if (disposed || process.platform !== "darwin") throw new Error("Reminders sync is available on macOS.");
    const root = assertRemindersWatchScope(workspacePath);
    const generation = ConfigManager.getWorkspaceGenerationSync();
    const existing = subscriptions.get(event.sender.id);
    if (existing?.workspacePath === root && existing.generation === generation) {
      start();
      return;
    }
    const subscription: Subscription = {
      sender: event.sender,
      workspacePath: root,
      generation,
    };
    subscriptions.set(event.sender.id, subscription);
    if (!registeredSenders.has(event.sender)) {
      registeredSenders.add(event.sender);
      event.sender.once("destroyed", () => drop(event.sender.id));
      event.sender.on("render-process-gone", () => drop(event.sender.id));
    }
    if (watcher?.ready) send(subscription, { type: "ready" });
    else start();
  });
  const clear = () => {
    subscriptions.clear();
    stop();
  };
  const unsubscribeConfig = ConfigManager.onConfigChange((keys) => {
    if (keys.includes("mainDirectory")) clear();
  });
  const resume = () => {
    broadcast({ type: "changed" });
    try {
      start();
    } catch (cause) {
      broadcast({ type: "error", error: cause instanceof Error ? cause.message : String(cause) });
    }
  };
  void app.whenReady().then(() => {
    if (!disposed) powerMonitor.on("resume", resume);
  });
  const dispose = () => {
    disposed = true;
    clear();
    unsubscribeConfig();
    powerMonitor.removeListener("resume", resume);
    app.removeListener("will-quit", dispose);
  };
  app.on("will-quit", dispose);
  return dispose;
};
