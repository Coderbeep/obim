import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { app, powerMonitor, type WebContents } from "electron";
import { isAppleCalendarChangeEvent, type AppleCalendarChangeEvent } from "@shared/apple-calendar";
import { appleCalendarHelperPath } from "./apple-calendar";
import ConfigManager from "./app-config";
import { trustedIpcMain as ipcMain } from "./trusted-ipc";

interface Watcher {
  child: ChildProcessWithoutNullStreams;
  ready: boolean;
  timeout: ReturnType<typeof setTimeout>;
}

export const registerAppleCalendarWatchIpc = () => {
  const subscriptions = new Map<number, WebContents>();
  const registeredSenders = new WeakSet<WebContents>();
  let watcher: Watcher | undefined;
  let disposed = false;
  const enabled = () => ConfigManager.getConfigValueSync("appleCalendarEnabled") !== false;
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
  const send = (sender: WebContents, event: AppleCalendarChangeEvent) => {
    if (sender.isDestroyed()) drop(sender.id);
    else {
      try {
        sender.send("apple-calendar-changed", event);
      } catch {
        drop(sender.id);
      }
    }
  };
  const broadcast = (event: AppleCalendarChangeEvent) => {
    for (const sender of subscriptions.values()) send(sender, event);
  };
  const start = () => {
    if (watcher || disposed || !subscriptions.size || !enabled()) return;
    const helper = appleCalendarHelperPath();
    if (!existsSync(helper)) throw new Error("Calendar support is missing. Rebuild or reinstall the macOS app.");
    const child = spawn(helper, ["--watch-changes"], { stdio: ["pipe", "pipe", "pipe"], shell: false });
    const current: Watcher = {
      child,
      ready: false,
      timeout: setTimeout(() => fail("The Calendar change listener did not start. Focus Obim to retry."), 15_000),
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
        fail("The Calendar change listener returned an oversized message. Focus Obim to retry.");
        return;
      }
      let newline: number;
      while ((newline = buffer.indexOf(10)) !== -1) {
        const line = buffer.subarray(0, newline).toString("utf8");
        buffer = buffer.subarray(newline + 1);
        try {
          const event: unknown = JSON.parse(line);
          if (!isAppleCalendarChangeEvent(event)) throw new Error("Invalid event");
          if (event.type === "ready" && !current.ready) {
            current.ready = true;
            clearTimeout(current.timeout);
            broadcast(event);
          } else if (event.type === "changed" && current.ready) broadcast(event);
          else if (event.type === "error") fail(event.error);
          else throw new Error("Invalid event");
        } catch {
          fail("The Calendar change listener returned an invalid message. Focus Obim to retry.");
        }
        if (watcher !== current) return;
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > 16 * 1024) fail("The Calendar change listener failed. Focus Obim to retry.");
    });
    child.on("error", () => fail("The Calendar change listener could not start. Focus Obim to retry."));
    child.stdin.on("error", () => fail("The Calendar change listener disconnected. Focus Obim to retry."));
    child.on("close", () => fail("Automatic Calendar updates stopped. Focus Obim to retry."));
  };
  ipcMain.handle("set-apple-calendar-watching", (event, watching: unknown) => {
    if (typeof watching !== "boolean") throw new Error("Invalid Calendar change subscription.");
    if (!watching) {
      drop(event.sender.id);
      return;
    }
    if (disposed || process.platform !== "darwin") throw new Error("Calendar integration is available on macOS.");
    if (!enabled()) throw new Error("Apple Calendar is turned off in Obim Settings.");
    if (subscriptions.has(event.sender.id)) {
      start();
      return;
    }
    subscriptions.set(event.sender.id, event.sender);
    if (!registeredSenders.has(event.sender)) {
      registeredSenders.add(event.sender);
      event.sender.once("destroyed", () => drop(event.sender.id));
      event.sender.on("render-process-gone", () => drop(event.sender.id));
    }
    if (watcher?.ready) send(event.sender, { type: "ready" });
    else start();
  });
  const clear = () => {
    subscriptions.clear();
    stop();
  };
  const unsubscribeConfig = ConfigManager.onConfigChange((keys) => {
    if (keys.includes("appleCalendarEnabled") && !enabled()) clear();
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
