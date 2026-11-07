import { app, type WebContents } from "electron";
import { randomBytes, randomUUID } from "node:crypto";
import ConfigManager from "./app-config";
import { trustedIpcMain as ipcMain } from "./trusted-ipc";
import { startAgentTaskServer } from "./agent-task-server";
import type { AgentTaskAccessStatus, AgentTaskEnvelope, AgentTaskRequest, AgentTaskResult } from "@shared/agent-tasks";

export const registerAgentTaskAccessIpc = () => {
  let endpoint: Awaited<ReturnType<typeof startAgentTaskServer>> | undefined;
  let handler: { contents: WebContents; workspace: string } | undefined;
  const watchedRenderers = new WeakSet<WebContents>();
  let error: string | undefined;
  let queue = Promise.resolve();
  const pending = new Map<
    string,
    { contents: WebContents; resolve: (result: AgentTaskResult) => void; timer: ReturnType<typeof setTimeout> }
  >();
  const access = () =>
    ConfigManager.isPropertyDefinedSync("agentTaskAccess")
      ? ConfigManager.getConfigValueSync("agentTaskAccess")
      : undefined;
  const failPending = (message: string) => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.resolve({ success: false, error: message });
    }
  };
  const execute = async (request: AgentTaskRequest): Promise<AgentTaskResult> => {
    const enabled = access();
    const workspace = ConfigManager.getWorkspaceStatusSync();
    if (
      !enabled ||
      workspace.status !== "ready" ||
      workspace.path.replaceAll("\\", "/") !== enabled.workspace ||
      !handler ||
      handler.workspace !== enabled.workspace ||
      handler.contents.isDestroyed()
    )
      return { success: false, error: "Open the connected workspace in Obim before using its task tools." };
    const contents = handler.contents;
    const id = randomUUID();
    return new Promise<AgentTaskResult>((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({
          success: false,
          error: "Obim did not respond in time. For creation retries, reuse the same requestId.",
        });
      }, 30_000);
      pending.set(id, { contents, resolve, timer });
      try {
        contents.send("agent-task-command", { id, workspace: enabled.workspace, request } satisfies AgentTaskEnvelope);
      } catch {
        clearTimeout(timer);
        pending.delete(id);
        resolve({ success: false, error: "The Obim workspace window is unavailable." });
      }
    });
  };
  const reconcile = () => {
    const operation = queue.then(async () => {
      if (endpoint) await endpoint.close();
      endpoint = undefined;
      error = undefined;
      failPending("Agent access changed. Read the task again, or retry creation using the same requestId.");
      const enabled = access();
      const workspace = ConfigManager.getWorkspaceStatusSync();
      if (!enabled || workspace.status !== "ready" || workspace.path.replaceAll("\\", "/") !== enabled.workspace)
        return;
      try {
        endpoint = await startAgentTaskServer({ token: enabled.token, execute });
      } catch (cause) {
        error = cause instanceof Error ? cause.message : String(cause);
      }
    });
    queue = operation.catch((cause) => {
      error = String(cause);
    });
    return queue;
  };
  const status = (): AgentTaskAccessStatus => {
    const enabled = access();
    const workspace = ConfigManager.getWorkspaceStatusSync();
    const connected =
      enabled && workspace.status === "ready" && workspace.path.replaceAll("\\", "/") === enabled.workspace;
    return {
      enabled: Boolean(connected),
      ...(connected ? { workspace: enabled.workspace, token: enabled.token } : {}),
      ...(connected && endpoint ? { url: endpoint.url } : {}),
      ...(error ? { error } : {}),
    };
  };
  ipcMain.handle("get-agent-task-access", async () => {
    await queue;
    return status();
  });
  ipcMain.handle("set-agent-task-access", async (_event, workspacePath: unknown, enabled: unknown) => {
    const workspace = ConfigManager.getWorkspaceStatusSync();
    if (
      typeof enabled !== "boolean" ||
      workspace.status !== "ready" ||
      workspace.path.replaceAll("\\", "/") !== workspacePath
    )
      throw new Error("The workspace changed before agent access could be updated.");
    await ConfigManager.updateConfig(
      "agentTaskAccess",
      enabled ? { workspace: workspace.path.replaceAll("\\", "/"), token: randomBytes(32).toString("hex") } : undefined,
    );
    await queue;
    return status();
  });
  ipcMain.handle("set-agent-task-handler", (event, workspacePath: unknown, ready: unknown) => {
    if (typeof workspacePath !== "string" || typeof ready !== "boolean") throw new Error("Invalid task handler.");
    if (!ready) {
      if (handler?.contents === event.sender && handler.workspace === workspacePath) {
        handler = undefined;
        failPending("The workspace task handler stopped. Reopen the connected workspace.");
      }
      return;
    }
    const workspace = ConfigManager.getWorkspaceStatusSync();
    if (workspace.status !== "ready" || workspace.path.replaceAll("\\", "/") !== workspacePath)
      throw new Error("The workspace changed.");
    if (handler?.contents !== event.sender) {
      failPending("The workspace task handler changed.");
    }
    if (!watchedRenderers.has(event.sender)) {
      const contents = event.sender;
      watchedRenderers.add(contents);
      contents.once("destroyed", () => {
        if (handler?.contents === contents) {
          handler = undefined;
          failPending("The Obim workspace window was closed.");
        }
      });
    }
    handler = { contents: event.sender, workspace: workspacePath };
  });
  ipcMain.on("agent-task-result", (event, id: unknown, result: AgentTaskResult) => {
    if (typeof id !== "string") return;
    const entry = pending.get(id);
    if (!entry || entry.contents !== event.sender) return;
    if (!result || typeof result.success !== "boolean") return;
    clearTimeout(entry.timer);
    pending.delete(id);
    entry.resolve(result);
  });
  ConfigManager.onConfigChange((keys) => {
    if (keys.includes("mainDirectory")) {
      handler = undefined;
      failPending("The connected workspace changed.");
    }
    if (keys.includes("mainDirectory") || keys.includes("agentTaskAccess")) void reconcile();
  });
  void app.whenReady().then(reconcile);
  app.on("will-quit", () => {
    failPending("Obim is quitting.");
    void endpoint?.close().catch(console.warn);
  });
};
