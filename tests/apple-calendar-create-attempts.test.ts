import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppleCalendarCreateInput, AppleCalendarEvent } from "../src/shared/apple-calendar";

const state = vi.hoisted(() => ({ userData: "" }));
vi.mock("electron", () => ({ app: { getPath: () => state.userData } }));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

import {
  executeCalendarCreate,
  listCalendarCreateAttempts,
  prepareCalendarCreate,
  resolveCalendarCreate,
} from "../src/main/apple-calendar-create-attempts";

const origin = { workspacePath: "/notes", generation: 0, sessionId: "c0c02ec5-2c23-4ac1-a84e-ed169f604646" };
const input: AppleCalendarCreateInput = {
  calendarId: "synthetic-calendar",
  title: "Synthetic event",
  interval: {
    allDay: false,
    start: "2026-11-10T09:00:00.000Z",
    end: "2026-11-10T10:00:00.000Z",
    timeZone: "Europe/Warsaw",
  },
};
const event: AppleCalendarEvent = {
  id: "synthetic-event",
  calendarId: input.calendarId,
  calendarName: "Synthetic",
  color: "#112233",
  title: input.title,
  start: "2026-11-10T09:00:00.000Z",
  end: "2026-11-10T10:00:00.000Z",
  allDay: false,
  readOnly: false,
  location: "",
};
const filename = (id: string) => path.join(state.userData, "apple-calendar", "create-attempts", `${id}.json`);

beforeEach(async () => {
  state.userData = await mkdtemp(path.join(tmpdir(), "obim-calendar-receipts-test-"));
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(rename).mockReset().mockImplementation(actual.rename);
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(state.userData, { recursive: true, force: true });
});

it("durably marks dispatch uncertain before invoking native creation and replays a saved outcome", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  expect((await stat(filename(prepared.attemptId))).mode & 0o777).toBe(0o600);
  const dispatch = vi.fn(async (stored: AppleCalendarCreateInput) => {
    expect(stored).toEqual(input);
    expect(JSON.parse(await readFile(filename(prepared.attemptId), "utf8"))).toMatchObject({ state: "unknown" });
    return { success: true as const, status: "authorized" as const, event };
  });
  const result = await executeCalendarCreate(prepared.attemptId, origin, dispatch);
  expect(result).toMatchObject({ success: true, attemptId: prepared.attemptId, attemptState: "succeeded", event });
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toEqual(result);
  expect(dispatch).toHaveBeenCalledOnce();
  expect(await listCalendarCreateAttempts()).toMatchObject([{ state: "succeeded", event }]);
});

it("preserves a crashed or uncertain dispatch indefinitely and never recreates it", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  const dispatch = vi.fn(async () => {
    throw new Error("Native result lost");
  });
  const result = await executeCalendarCreate(prepared.attemptId, origin, dispatch);
  expect(result).toMatchObject({ success: false, outcome: "unknown", attemptId: prepared.attemptId });
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 365 * 24 * 60 * 60_000);
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toEqual(result);
  expect(await listCalendarCreateAttempts()).toMatchObject([{ state: "unknown" }]);
  await resolveCalendarCreate(prepared.attemptId);
  expect(await listCalendarCreateAttempts()).toEqual([]);
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toMatchObject({
    success: false,
    outcome: "unknown",
  });
  expect(dispatch).toHaveBeenCalledOnce();
});

it("replays a proven no-write failure rather than retrying the same attempt", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  const dispatch = vi.fn(async () => ({
    success: false as const,
    error: "Calendar is read-only",
    outcome: "not-written" as const,
  }));
  const result = await executeCalendarCreate(prepared.attemptId, origin, dispatch);
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toEqual(result);
  expect(dispatch).toHaveBeenCalledOnce();
  expect(await listCalendarCreateAttempts()).toEqual([]);
});

it("rejects missing, malformed and expired preparations without consulting stale backup files", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  const pristine = await readFile(filename(prepared.attemptId), "utf8");
  const dispatch = vi.fn();
  await writeFile(`${filename(prepared.attemptId)}.bak`, pristine);
  await writeFile(filename(prepared.attemptId), "corrupt");
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toMatchObject({
    success: false,
    outcome: "unknown",
  });
  await rm(filename(prepared.attemptId));
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toMatchObject({
    success: false,
    outcome: "unknown",
  });
  await writeFile(filename(prepared.attemptId), pristine);
  vi.useFakeTimers();
  vi.setSystemTime(new Date(prepared.expiresAt));
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toMatchObject({
    success: false,
    outcome: "not-written",
    error: expect.stringContaining("expired"),
  });
  expect(await executeCalendarCreate("../outside", origin, dispatch)).toMatchObject({ success: false });
  expect(dispatch).not.toHaveBeenCalled();
});

it("keeps the durable unknown marker if publishing a successful result fails", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(rename).mockImplementationOnce(actual.rename).mockRejectedValueOnce(new Error("Disk full"));
  const dispatch = vi.fn(async () => ({ success: true as const, status: "authorized" as const, event }));
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toMatchObject({
    success: false,
    outcome: "unknown",
  });
  expect(JSON.parse(await readFile(filename(prepared.attemptId), "utf8"))).toMatchObject({ state: "unknown" });
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toMatchObject({
    success: false,
    outcome: "unknown",
  });
  expect(dispatch).toHaveBeenCalledOnce();
});

it("does not dispatch if the durable pre-dispatch marker cannot be written", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  vi.mocked(rename).mockRejectedValueOnce(new Error("Read-only disk"));
  const dispatch = vi.fn();
  await expect(executeCalendarCreate(prepared.attemptId, origin, dispatch)).rejects.toThrow("Read-only disk");
  expect(dispatch).not.toHaveBeenCalled();
  expect(JSON.parse(await readFile(filename(prepared.attemptId), "utf8"))).toMatchObject({ state: "prepared" });
});

it("binds a preparation to its workspace, generation and app session", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  const dispatch = vi.fn();
  for (const other of [
    { ...origin, workspacePath: "/other" },
    { ...origin, generation: 2 },
    { ...origin, sessionId: randomUUID() },
  ])
    expect(await executeCalendarCreate(prepared.attemptId, other, dispatch)).toMatchObject({
      success: false,
      outcome: "not-written",
    });
  expect(dispatch).not.toHaveBeenCalled();
});

it("cancels a known preparation without ever allowing that ID to dispatch", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  await resolveCalendarCreate(prepared.attemptId);
  expect(await listCalendarCreateAttempts()).toEqual([]);
  const dispatch = vi.fn();
  expect(await executeCalendarCreate(prepared.attemptId, origin, dispatch)).toMatchObject({
    success: false,
    outcome: "not-written",
  });
  expect(dispatch).not.toHaveBeenCalled();
});

it("bounds completed receipts and removes expired records while preserving unresolved unknowns", async () => {
  const prepared = await prepareCalendarCreate(input, origin);
  await executeCalendarCreate(prepared.attemptId, origin, async () => ({
    success: false,
    outcome: "not-written",
    error: "Synthetic failure",
  }));
  const receipt = JSON.parse(await readFile(filename(prepared.attemptId), "utf8"));
  await Promise.all(
    Array.from({ length: 1000 }, async () => {
      const attemptId = randomUUID();
      await writeFile(
        filename(attemptId),
        JSON.stringify({ ...receipt, attemptId, response: { ...receipt.response, attemptId } }),
      );
    }),
  );
  await listCalendarCreateAttempts();
  expect(await readdir(path.dirname(filename(prepared.attemptId)))).toHaveLength(1000);
  const uncertain = await prepareCalendarCreate(input, origin);
  await executeCalendarCreate(uncertain.attemptId, origin, async () => {
    throw new Error("Synthetic disconnect");
  });
  vi.useFakeTimers();
  vi.setSystemTime(Date.now() + 2 * 24 * 60 * 60_000);
  expect(await listCalendarCreateAttempts()).toMatchObject([{ attemptId: uncertain.attemptId, state: "unknown" }]);
  expect(await readdir(path.dirname(filename(uncertain.attemptId)))).toEqual([`${uncertain.attemptId}.json`]);
});
