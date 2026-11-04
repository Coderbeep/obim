import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { AppleRemindersRequest, AppleRemindersSectionSnapshot } from "../src/shared/apple-reminders";
import { emptyRemindersSectionSyncState } from "../src/shared/reminders-section-sync";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";

const context = vi.hoisted(() => ({ userData: "", spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: context.spawn }));
vi.mock("node:fs", async (original) => {
  const filesystem = await original<typeof import("node:fs")>();
  return {
    ...filesystem,
    existsSync: (file: import("node:fs").PathLike) =>
      String(file) === "/fixture/native/apple-reminders" || filesystem.existsSync(file),
  };
});
vi.mock("electron", () => ({
  app: { getPath: () => context.userData, isPackaged: true, getVersion: () => "fixture" },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
}));
vi.mock("../src/main/trusted-ipc", () => ({ trustedIpcMain: { handle: vi.fn(), on: vi.fn() } }));

const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const resourcesPath = Object.getOwnPropertyDescriptor(process, "resourcesPath");
afterEach(async () => {
  Object.defineProperty(process, "platform", platform);
  if (resourcesPath) Object.defineProperty(process, "resourcesPath", resourcesPath);
  else Reflect.deleteProperty(process, "resourcesPath");
  if (context.userData) await rm(context.userData, { recursive: true, force: true });
});

it("real configured workspace switches A to B to A preserve both Apple roots and reject stale queued writes", async () => {
  context.userData = await mkdtemp(path.join(os.tmpdir(), "obim-reminders-workspace-scope-"));
  Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
  Object.defineProperty(process, "resourcesPath", { configurable: true, value: "/fixture/native" });
  const workspaceA = path.join(context.userData, "workspace-a");
  const workspaceB = path.join(context.userData, "workspace-b");
  await Promise.all([mkdir(workspaceA), mkdir(workspaceB)]);
  const { default: ConfigManager } = await import("../src/main/app-config");
  const { invokeAppleReminders } = await import("../src/main/apple-reminders");
  const { assertRemindersRequestScope } = await import("../src/main/reminders-request-scope");
  const { readRemindersSectionSyncState, writeRemindersSectionSyncState } =
    await import("../src/main/reminders-section-state");
  const { claimRemindersList, getRemindersListOwnership } = await import("../src/main/reminders-ownership");
  const sourceId = "fixture-account";
  const state = (calendarId: string) => ({
    ...emptyRemindersSectionSyncState(),
    connection: { sourceId, calendarId },
    engine: { ...emptyRemindersSyncState(), enabled: true, sourceId },
  });
  const snapshot = (calendarId: string): AppleRemindersSectionSnapshot => ({
    list: { id: calendarId, sourceId, sourceTitle: "Fixture", title: calendarId, writable: true },
    sections: [{ id: `${calendarId}-section`, title: "Research" }],
    reminders: [
      {
        id: `${calendarId}-task`,
        calendarId,
        sectionId: `${calendarId}-section`,
        title: "[Doing] Preserve this reminder",
        completed: false,
        priority: "high",
        dueDate: "2026-11-10",
        tags: ["preserve"],
        revision: "1",
      },
    ],
    metadataRevision: "a".repeat(64),
  });
  const native = new Map([
    ["root-a", snapshot("root-a")],
    ["root-b", snapshot("root-b")],
  ]);
  const originalNative = structuredClone(native);
  const nativeRequests: AppleRemindersRequest[] = [];
  let holdRead = false;
  let releaseRead: (() => void) | undefined;
  context.spawn.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), {
      stdin: Object.assign(new EventEmitter(), { end: vi.fn() }),
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill: vi.fn(),
    });
    child.stdin.end.mockImplementation((serialized: string) => {
      const request = JSON.parse(serialized) as AppleRemindersRequest;
      nativeRequests.push(request);
      const respond = () => {
        if (!("calendarId" in request)) throw new Error("Unscoped native access in workspace-switch fixture");
        const current = native.get(request.calendarId)!;
        if (request.type === "create-section") current.sections.push({ id: "unexpected", title: request.title });
        child.stdout.emit("data", Buffer.from(JSON.stringify({ success: true, sectionSnapshot: current })));
        child.emit("close", 0);
      };
      if (holdRead) {
        holdRead = false;
        releaseRead = respond;
      } else queueMicrotask(respond);
    });
    return child;
  });
  const readRoot = (workspacePath: string, calendarId: string) => {
    const request = { type: "section-snapshot" as const, sourceId, calendarId };
    return invokeAppleReminders(request, () => assertRemindersRequestScope(workspacePath, request));
  };
  await ConfigManager.updateConfig("mainDirectory", workspaceA);
  await writeRemindersSectionSyncState(workspaceA, state("root-a"));
  const checkpointPath = path.join(
    context.userData,
    "apple-reminders",
    `${createHash("sha256").update(workspaceA).digest("hex")}.sections.json`,
  );
  const checkpoint = await readFile(checkpointPath, "utf8");
  const before = await readRoot(workspaceA, "root-a");
  expect(before).toMatchObject({ success: true, sectionSnapshot: native.get("root-a") });
  holdRead = true;
  const activeRead = readRoot(workspaceA, "root-a");
  await vi.waitFor(() => expect(releaseRead).toBeTypeOf("function"));
  const staleRequest = {
    type: "create-section" as const,
    sourceId,
    calendarId: "root-a",
    title: "Must never reach Apple",
    expectedMetadataRevision: "a".repeat(64),
    expectedSections: originalNative.get("root-a")!.sections,
  };
  const staleWrite = invokeAppleReminders(staleRequest, () => assertRemindersRequestScope(workspaceA, staleRequest));
  await ConfigManager.updateConfig("mainDirectory", workspaceB);
  expect(ConfigManager.getWorkspaceStatusSync()).toEqual({ status: "ready", path: workspaceB });
  await writeRemindersSectionSyncState(workspaceB, state("root-b"));
  releaseRead!();
  expect(await activeRead).toMatchObject({ success: true });
  expect(await staleWrite).toMatchObject({ success: false, error: expect.stringContaining("workspace changed") });
  expect(await readRoot(workspaceB, "root-b")).toMatchObject({ success: true });
  expect(await readRoot(workspaceB, "root-a")).toMatchObject({ success: false });
  expect(getRemindersListOwnership(workspaceB, sourceId, "root-a").ownerWorkspacePath).toBe(workspaceA);
  await expect(claimRemindersList(workspaceB, sourceId, "root-a")).rejects.toThrow(/another Obim workspace/u);
  const ownershipPath = path.join(context.userData, "apple-reminders", "list-owners.json");
  const ownership = await readFile(ownershipPath, "utf8");
  await ConfigManager.updateConfig("mainDirectory", workspaceA);
  expect(ConfigManager.getWorkspaceStatusSync()).toEqual({ status: "ready", path: workspaceA });
  expect(readRemindersSectionSyncState(workspaceA)).toEqual(state("root-a"));
  expect(await readRoot(workspaceA, "root-a")).toEqual(before);
  holdRead = true;
  releaseRead = undefined;
  const roundTripRead = readRoot(workspaceA, "root-a");
  await vi.waitFor(() => expect(releaseRead).toBeTypeOf("function"));
  const roundTripWrite = invokeAppleReminders(staleRequest, () =>
    assertRemindersRequestScope(workspaceA, staleRequest),
  );
  await ConfigManager.updateConfig("mainDirectory", workspaceB);
  await ConfigManager.updateConfig("mainDirectory", workspaceA);
  releaseRead!();
  expect(await roundTripRead).toMatchObject({ success: true });
  expect(await roundTripWrite).toMatchObject({
    success: false,
    error: expect.stringContaining("workspace changed while this Reminders operation was queued"),
  });
  expect(await readRoot(workspaceA, "root-a")).toEqual(before);
  expect(getRemindersListOwnership(workspaceA, sourceId, "root-a").ownerWorkspacePath).toBe(workspaceA);
  expect(getRemindersListOwnership(workspaceA, sourceId, "root-b").ownerWorkspacePath).toBe(workspaceB);
  expect(await readFile(checkpointPath, "utf8")).toBe(checkpoint);
  expect(await readFile(ownershipPath, "utf8")).toBe(ownership);
  expect(native).toEqual(originalNative);
  expect(nativeRequests.map((request) => request.type)).toEqual(Array(6).fill("section-snapshot"));
});
