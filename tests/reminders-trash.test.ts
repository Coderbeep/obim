import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";

const context = vi.hoisted(() => ({ directory: "", workspace: "", trashItem: vi.fn() }));
vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof import("node:fs/promises")>()) }));
vi.mock("electron", () => ({
  app: { getPath: () => path.join(context.directory, "data"), isPackaged: true },
  shell: { trashItem: context.trashItem },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
}));
vi.mock("../src/main/app-config", () => ({
  default: { getWorkspaceStatusSync: () => ({ status: "ready", path: context.workspace }) },
}));
import { trashRemindersTaskFile, writeRemindersSyncState } from "../src/main/reminders-sync-state";
import { queueWorkspaceMutation } from "../src/main/workspace-mutations";
import { emptyRemindersSyncState } from "../src/shared/reminders-sync";

const hash = (source: string) => createHash("sha256").update(source).digest("hex");
beforeEach(async () => {
  context.directory = await mkdtemp(path.join(os.tmpdir(), "obim-reminders-trash-"));
  context.workspace = path.join(context.directory, "notes");
  await mkdir(context.workspace);
  context.trashItem.mockReset();
  context.trashItem.mockImplementation((file: string) => rename(file, path.join(context.directory, "recovery.md")));
  await writeFile(path.join(context.workspace, "Task.md"), "valuable-A");
  const state = emptyRemindersSyncState();
  state.enabled = true;
  state.sourceId = "icloud";
  state.mappings = [{ project: "Work", calendarId: "work" }];
  state.pendingContainerDeletion = {
    project: "Work",
    calendarId: "work",
    sourceId: "icloud",
    expectedTitle: "Work",
    direction: "to-apple",
    confirmed: true,
    appleDeleted: true,
    tasks: [{ path: "Task.md", contentHash: hash("valuable-A") }],
    expectedReminders: [],
    trashedPaths: [],
  };
  await writeRemindersSyncState(context.workspace, state);
});
afterEach(async () => {
  await rm(context.directory, { recursive: true, force: true });
});

test("same-size edits with restored timestamps are preserved instead of being trashed", async () => {
  const file = path.join(context.workspace, "Task.md");
  const previous = await stat(file);
  await writeFile(file, "valuable-B");
  await utimes(file, previous.atime, previous.mtime);
  assert.equal((await stat(file)).size, previous.size);
  assert.deepEqual(await trashRemindersTaskFile(context.workspace, "Task.md", hash("valuable-A")), {
    success: false,
    error: "The task changed after deletion was requested. Its content was preserved.",
  });
  assert.equal(await readFile(file, "utf8"), "valuable-B");
  assert.equal(context.trashItem.mock.calls.length, 0);
});

test("confirmed deletion retains the complete note in Trash and retries do not trash another file", async () => {
  assert.deepEqual(await trashRemindersTaskFile(context.workspace, "Task.md", hash("valuable-A")), { success: true });
  assert.equal(await readFile(path.join(context.directory, "recovery.md"), "utf8"), "valuable-A");
  assert.deepEqual(await trashRemindersTaskFile(context.workspace, "Task.md", hash("valuable-A")), { success: true });
  assert.equal(context.trashItem.mock.calls.length, 1);
  await writeFile(path.join(context.workspace, "Task.md"), "newer note");
  assert.equal((await trashRemindersTaskFile(context.workspace, "Task.md", hash("valuable-A"))).success, false);
  assert.equal(await readFile(path.join(context.workspace, "Task.md"), "utf8"), "newer note");
  assert.equal(context.trashItem.mock.calls.length, 1);
});

test("a queued task deletion cannot continue after a workspace switch", async () => {
  const original = context.workspace;
  let finish!: () => void;
  const held = queueWorkspaceMutation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  await vi.waitFor(() => assert.equal(typeof finish, "function"));
  const deletion = trashRemindersTaskFile(original, "Task.md", hash("valuable-A"));
  context.workspace = path.join(context.directory, "other-notes");
  finish();
  await held;
  const result = await deletion;
  assert.equal(result.success, false);
  if (!result.success) assert.match(result.error, /workspace changed/);
  assert.equal(context.trashItem.mock.calls.length, 0);
  assert.equal(await readFile(path.join(original, "Task.md"), "utf8"), "valuable-A");
});

test("file read errors cannot turn into successful deletion", async () => {
  const filesystem = await import("node:fs/promises");
  const spy = vi
    .spyOn(filesystem, "readFile")
    .mockRejectedValueOnce(Object.assign(new Error("Permission denied"), { code: "EACCES" }));
  try {
    const result = await trashRemindersTaskFile(context.workspace, "Task.md", hash("valuable-A"));
    assert.equal(result.success, false);
    assert.equal(context.trashItem.mock.calls.length, 0);
  } finally {
    spy.mockRestore();
  }
});
