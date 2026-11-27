import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { app, shell } from "electron";
import {
  isAppleCalendarRequest,
  isAppleCalendarHelperRequest,
  isAppleCalendarResponse,
  type AppleCalendarHelperRequest,
  type AppleCalendarRequest,
  type AppleCalendarResponse,
} from "@shared/apple-calendar";
import { trustedIpcMain as ipcMain } from "./trusted-ipc";
import ConfigManager from "./app-config";
import { isAppleCalendarPreferences } from "@shared/config";
import {
  executeCalendarCreate,
  listCalendarCreateAttempts,
  prepareCalendarCreate,
  resolveCalendarCreate,
} from "./apple-calendar-create-attempts";

let pending = Promise.resolve();
let queued = 0;
let calendarGeneration = 0;
let editingGeneration = 0;
const editingAllowed = () => {
  const prefs = ConfigManager.getConfigValueSync("appleCalendarPreferences");
  return isAppleCalendarPreferences(prefs) && prefs.allowEditing;
};
const createSessionId = randomUUID();

ConfigManager.onConfigChange((keys) => {
  if (keys.includes("appleCalendarEnabled") && ConfigManager.getConfigValueSync("appleCalendarEnabled") === false)
    calendarGeneration += 1;
  if (keys.includes("appleCalendarPreferences") && !editingAllowed()) editingGeneration += 1;
});

export const appleCalendarHelperPath = () =>
  app.isPackaged
    ? path.join(process.resourcesPath, "apple-calendar")
    : path.join(app.getAppPath(), "out/native/apple-calendar");

const runHelper = (request: AppleCalendarHelperRequest, assertCurrent: () => void): Promise<AppleCalendarResponse> => {
  const mutation = ["create", "update", "delete"].includes(request.type);
  let dispatched = false;
  const failure = (error: string, definitelyNotWritten = false): AppleCalendarResponse => ({
    success: false,
    error,
    ...(mutation ? { outcome: definitelyNotWritten || !dispatched ? "not-written" : "unknown" } : {}),
  });
  const helper = appleCalendarHelperPath();
  if (!existsSync(helper))
    return Promise.resolve(failure("Calendar support is missing. Rebuild or reinstall the macOS app.", true));
  return new Promise((resolve) => {
    let finished = false;
    let bytes = 0;
    const output: Buffer[] = [];
    let child: ChildProcessWithoutNullStreams;
    try {
      assertCurrent();
      child = spawn(helper, [], { stdio: ["pipe", "pipe", "pipe"], shell: false });
    } catch (cause) {
      resolve(failure(cause instanceof Error ? cause.message : "Calendar support could not start.", true));
      return;
    }
    const finish = (response: AppleCalendarResponse) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      resolve(response);
    };
    const fail = (error: string, definitelyNotWritten = false) => {
      if (finished) return;
      child.kill("SIGKILL");
      finish(failure(error, definitelyNotWritten));
    };
    const timeout = setTimeout(
      () => fail("Calendar did not respond in time. Check its permission in System Settings, then try again."),
      request.type === "connect" ? 120_000 : 30_000,
    );
    const countBytes = (chunk: Buffer) => {
      if (finished) return false;
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024) {
        fail("The Calendar response is too large to display safely. Choose a shorter range.");
        return false;
      }
      return true;
    };
    child.stdout.on("data", (chunk: Buffer) => {
      if (countBytes(chunk)) output.push(chunk);
    });
    child.stderr.on("data", countBytes);
    child.on("error", () =>
      fail("Calendar support could not start. Reinstall the macOS app and try again.", !child.pid),
    );
    child.stdin.on("error", () => fail("The Calendar request could not be sent. Try again."));
    child.on("close", (code) => {
      if (finished) return;
      if (code !== 0) {
        finish(failure("Calendar support stopped unexpectedly. Try again."));
        return;
      }
      try {
        const response: unknown = JSON.parse(Buffer.concat(output).toString("utf8"));
        if (
          !isAppleCalendarResponse(response) ||
          (response.success && request.type === "events" && response.events === undefined) ||
          (response.success &&
            response.status === "authorized" &&
            ((request.type === "calendars" && response.calendars === undefined) ||
              (request.type === "detail" && !response.detail) ||
              (request.type === "resolve-wall-time" && response.times === undefined))) ||
          (response.success &&
            mutation &&
            (response.status !== "authorized" ||
              (request.type === "delete" ? response.deleted !== true : !response.event) ||
              (request.type === "update" &&
                request.patch.calendarId !== undefined &&
                response.event?.calendarId !== request.patch.calendarId)))
        )
          throw new Error("Invalid response");
        finish(
          !response.success && mutation && response.outcome === undefined
            ? { ...response, outcome: "unknown" }
            : response,
        );
      } catch {
        finish(failure("Calendar returned an invalid response. Try refreshing."));
      }
    });
    try {
      assertCurrent();
      const input = JSON.stringify(request);
      if (Buffer.byteLength(input, "utf8") > 64 * 1024) throw new Error("The Calendar request is too large.");
      dispatched = true;
      child.stdin.end(input);
    } catch {
      fail("The Calendar request could not be sent. Try again.");
    }
  });
};

export const invokeAppleCalendar = (request: unknown, workspacePath?: unknown): Promise<AppleCalendarResponse> => {
  if (process.platform !== "darwin") return Promise.resolve({ success: true, status: "unsupported" });
  if (!isAppleCalendarRequest(request))
    return Promise.resolve({ success: false, error: "The Calendar request is invalid.", outcome: "not-written" });
  let frozen: AppleCalendarRequest;
  try {
    const input = JSON.stringify(request);
    if (Buffer.byteLength(input, "utf8") > 64 * 1024) throw new Error("Request too large");
    frozen = JSON.parse(input) as AppleCalendarRequest;
    if (!isAppleCalendarRequest(frozen)) throw new Error("Invalid request");
  } catch {
    return Promise.resolve({
      success: false,
      error: "The Calendar request is invalid or too large.",
      outcome: "not-written",
    });
  }
  const mutation = ["prepare-create", "create", "update", "delete"].includes(frozen.type);
  const calendarGenerationAtRequest = calendarGeneration;
  const editingGenerationAtRequest = editingGeneration;
  const generation = mutation ? ConfigManager.getWorkspaceGenerationSync() : undefined;
  const origin = {
    workspacePath: typeof workspacePath === "string" ? path.resolve(workspacePath) : "",
    generation: generation ?? 0,
    sessionId: createSessionId,
  };
  const assertCurrent = () => {
    if (ConfigManager.getConfigValueSync("appleCalendarEnabled") === false)
      throw new Error("Apple Calendar is turned off in Obim Settings.");
    if (calendarGenerationAtRequest !== calendarGeneration)
      throw new Error("Apple Calendar was turned off while this operation was queued. Try again.");
    if (!mutation) return;
    if (editingGenerationAtRequest !== editingGeneration || !editingAllowed())
      throw new Error("Event editing was turned off in Settings → Integrations. Review the event before saving.");
    const workspace = ConfigManager.getWorkspaceStatusSync();
    if (
      generation !== ConfigManager.getWorkspaceGenerationSync() ||
      typeof workspacePath !== "string" ||
      !path.isAbsolute(workspacePath) ||
      workspace.status !== "ready" ||
      path.resolve(workspace.path) !== path.resolve(workspacePath)
    )
      throw new Error(
        "The workspace changed while this Calendar operation was queued. Retry in the current workspace.",
      );
  };
  try {
    assertCurrent();
  } catch (cause) {
    return Promise.resolve({ success: false, error: (cause as Error).message, outcome: "not-written" });
  }
  if (queued >= 20)
    return Promise.resolve({
      success: false,
      error: "Calendar is busy. Try again shortly.",
      ...(mutation ? { outcome: "not-written" as const } : {}),
    });
  queued += 1;
  const result = pending.then(async (): Promise<AppleCalendarResponse> => {
    assertCurrent();
    if (frozen.type === "prepare-create") {
      const attempt = await prepareCalendarCreate(frozen.input, origin, assertCurrent);
      return {
        success: true,
        status: "authorized",
        attemptId: attempt.attemptId,
        attemptState: "prepared",
        attempts: [attempt],
      };
    }
    if (frozen.type === "create-attempts")
      return { success: true, status: "authorized", attempts: await listCalendarCreateAttempts() };
    if (frozen.type === "resolve-create") {
      await resolveCalendarCreate(frozen.attemptId);
      return { success: true, status: "authorized", attemptId: frozen.attemptId };
    }
    if (frozen.type === "create")
      return executeCalendarCreate(frozen.attemptId, origin, (input) =>
        runHelper({ type: "create", input }, assertCurrent),
      );
    if (frozen.type === "open-settings") {
      await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars");
      return runHelper({ type: "status" }, assertCurrent);
    }
    if (frozen.type === "open-calendar") {
      const error = await shell.openPath("/System/Applications/Calendar.app");
      if (error) throw new Error(error);
      return runHelper({ type: "status" }, assertCurrent);
    }
    if (!isAppleCalendarHelperRequest(frozen)) throw new Error("The Calendar request is invalid.");
    return runHelper(frozen, assertCurrent);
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
    error: cause instanceof Error ? cause.message : "Calendar could not be read. Try again.",
    ...(mutation ? { outcome: "not-written" as const } : {}),
  }));
};

export const registerAppleCalendarIpc = () => {
  ipcMain.handle("apple-calendar", (_event, request: unknown, workspacePath: unknown) =>
    invokeAppleCalendar(request, workspacePath),
  );
};
