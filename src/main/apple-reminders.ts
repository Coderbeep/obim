import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import {
  isAppleRemindersRequest,
  isAppleRemindersResponse,
  type AppleRemindersRequest,
  type AppleRemindersResponse,
} from "@shared/apple-reminders";
import { trustedIpcMain as ipcMain } from "./trusted-ipc";
import ConfigManager from "./app-config";
import { assertRemindersRequestScope } from "./reminders-request-scope";

const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
let pending = Promise.resolve();
let queued = 0;

/** A preference cutoff must follow begun writes and precede later native requests. */
export const queueRemindersPreferenceChange = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = pending.then(operation);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
};

export const appleRemindersHelperPath = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "apple-reminders")
    : path.join(app.getAppPath(), "out/native/apple-reminders");

const runHelper = (request: AppleRemindersRequest): Promise<AppleRemindersResponse> => {
  const helper = appleRemindersHelperPath();
  if (!existsSync(helper))
    return Promise.resolve({
      success: false,
      error: "Apple Reminders support is missing from this build. Rebuild or reinstall the macOS app.",
    });
  return new Promise((resolve) => {
    let finished = false;
    let size = 0;
    const output: Buffer[] = [];
    const child = spawn(helper, [], { stdio: ["pipe", "pipe", "pipe"], shell: false });
    const finish = (response: AppleRemindersResponse) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      resolve(response);
    };
    const timeout = setTimeout(
      () => {
        child.kill("SIGKILL");
        finish({
          success: false,
          error: "Apple Reminders did not respond in time. Check its permission in System Settings, then try again.",
        });
      },
      (request.type === "snapshot" || request.type === "section-snapshot") && request.requestAccess ? 120_000 : 30_000,
    );
    const countBytes = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_RESPONSE_BYTES) {
        child.kill("SIGKILL");
        finish({ success: false, error: "The Reminders response is too large to sync safely." });
        return false;
      }
      return true;
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (countBytes(chunk)) output.push(chunk);
    });
    child.stderr.on("data", countBytes);
    child.on("error", () => {
      child.kill("SIGKILL");
      finish({
        success: false,
        error: "Apple Reminders support could not start. Reinstall the macOS app and try again.",
      });
    });
    child.stdin.on("error", () => {
      child.kill("SIGKILL");
      finish({ success: false, error: "The Apple Reminders request could not be sent. Try again." });
    });
    child.on("close", (code) => {
      if (finished) return;
      if (code !== 0) {
        finish({
          success: false,
          error:
            "Apple Reminders support stopped unexpectedly. Check its permission in System Settings, then try again.",
        });
        return;
      }
      try {
        const response: unknown = JSON.parse(Buffer.concat(output).toString("utf8"));
        if (
          !isAppleRemindersResponse(response) ||
          (response.success &&
            ((request.type === "snapshot" && !response.snapshot) ||
              ((request.type === "upsert" || request.type === "remove-legacy-marker") && !response.reminder) ||
              ((request.type === "create-list" ||
                request.type === "rename-list" ||
                request.type === "create-section-list") &&
                !response.list) ||
              ((request.type === "section-snapshot" ||
                request.type === "create-section" ||
                request.type === "rename-section" ||
                request.type === "delete-section" ||
                request.type === "section-upsert" ||
                request.type === "section-delete") &&
                !response.sectionSnapshot)))
        )
          throw new Error("Invalid response");
        finish(response);
      } catch {
        finish({ success: false, error: "Apple Reminders returned an invalid response. Nothing else was synced." });
      }
    });
    try {
      const input = JSON.stringify(request);
      if (Buffer.byteLength(input, "utf8") > 1024 * 1024) throw new Error("Request too large");
      child.stdin.end(input);
    } catch {
      child.kill("SIGKILL");
      finish({ success: false, error: "The Apple Reminders request is invalid or too large." });
    }
  });
};

export const invokeAppleReminders = (
  request: unknown,
  assertScope: () => void = () => {},
): Promise<AppleRemindersResponse> => {
  if (process.platform !== "darwin")
    return Promise.resolve({ success: false, error: "Apple Reminders sync is available on macOS." });
  if (!isAppleRemindersRequest(request))
    return Promise.resolve({ success: false, error: "The Apple Reminders request is invalid." });
  let validatedRequest: AppleRemindersRequest;
  try {
    const serialized = JSON.stringify(request);
    if (Buffer.byteLength(serialized, "utf8") > 1024 * 1024) throw new Error("Request too large");
    validatedRequest = JSON.parse(serialized) as AppleRemindersRequest;
  } catch {
    return Promise.resolve({ success: false, error: "The Apple Reminders request is invalid or too large." });
  }
  if (queued >= 20)
    return Promise.resolve({ success: false, error: "Apple Reminders is busy. Wait for the current sync to finish." });
  const mutation = validatedRequest.type !== "snapshot" && validatedRequest.type !== "section-snapshot";
  const workspaceGeneration = mutation ? ConfigManager.getWorkspaceGenerationSync() : undefined;
  queued += 1;
  const result = pending.then(() => {
    if (mutation && workspaceGeneration !== ConfigManager.getWorkspaceGenerationSync())
      throw new Error(
        "The workspace changed while this Reminders operation was queued. Retry in the current workspace.",
      );
    assertScope();
    if (
      !app.isPackaged &&
      ["create-list", "rename-list", "delete-list", "upsert", "delete", "remove-legacy-marker"].includes(
        validatedRequest.type,
      )
    )
      throw new Error("Development builds use a separate Reminders list. Legacy account writes are disabled here.");
    return runHelper(validatedRequest);
  });
  pending = result.then(
    () => {
      queued -= 1;
    },
    () => {
      queued -= 1;
    },
  );
  return result.catch((cause) => ({
    success: false,
    error: cause instanceof Error ? cause.message : "Apple Reminders could not be synced. Try again.",
  }));
};

export const registerAppleRemindersIpc = () => {
  ipcMain.handle("apple-reminders", (_event, request: unknown, workspacePath: unknown) => {
    return invokeAppleReminders(request, () => assertRemindersRequestScope(workspacePath, request));
  });
};
