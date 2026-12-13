import { createStore } from "jotai";
import { beforeEach, expect, test, vi } from "vitest";
const io = vi.hoisted(() => ({ saveFile: vi.fn(), readTextFile: vi.fn() }));
vi.mock("@renderer/features/files/workspaceFileService", () => io);
import { runFileOperation, saveDirtyFileBuffer } from "../src/renderer/src/features/files/dirtyFileBuffers";
import { reconcileFileBuffer } from "../src/renderer/src/features/files/fileReconciliation";
import { fileBufferIdentitiesAtom, fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { hydrateFileBufferAtom } from "../src/renderer/src/store/fileLifecycleStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { notificationsAtom } from "../src/renderer/src/store/NotificationsStore";

const path = "/notes/task.md";
const base = "title\nbody\n";
const opened = { id: "opened", mtimeMs: 1, sizeBytes: 11 };
const changed = { id: "remote", mtimeMs: 2, sizeBytes: 20 };
const saved = { id: "saved", mtimeMs: 3, sizeBytes: 30 };
const seed = () => {
  const store = createStore();
  store.set(fileBufferIdentitiesAtom, { [path]: {} });
  store.set(fileBuffersByPathAtom, { [path]: { savedText: base, editorText: "title\nmy draft\n", version: opened } });
  return store;
};
beforeEach(() => {
  io.saveFile.mockReset().mockResolvedValue({ success: true, version: saved });
  io.readTextFile.mockReset().mockResolvedValue({ success: true, content: "agent title\nbody\n", version: changed });
});

test("a save discovers and merges disjoint external changes without any watcher event", async () => {
  const store = seed();
  io.saveFile.mockResolvedValueOnce({ success: false, error: "newer disk", errorCode: "conflict" });
  expect(await saveDirtyFileBuffer(store, path, "title\nmy draft\n")).toEqual({ success: true });
  expect(io.saveFile).toHaveBeenNthCalledWith(1, path, "title\nmy draft\n", opened);
  expect(io.saveFile).toHaveBeenNthCalledWith(2, path, "agent title\nmy draft\n", changed);
  expect(store.get(fileBuffersByPathAtom)[path]).toEqual({
    savedText: "agent title\nmy draft\n",
    editorText: "agent title\nmy draft\n",
    version: saved,
  });
  expect(store.get(notificationsAtom)).toHaveLength(0);
});

test("a genuine save overlap preserves the base and draft, then gates subsequent saves", async () => {
  const store = seed();
  io.saveFile.mockResolvedValue({ success: false, error: "newer disk", errorCode: "conflict" });
  io.readTextFile.mockResolvedValue({ success: true, content: "title\nremote body\n", version: changed });
  expect((await saveDirtyFileBuffer(store, path, "title\nmy draft\n")).success).toBe(false);
  expect(store.get(fileBuffersByPathAtom)[path]).toEqual({
    savedText: base,
    editorText: "title\nmy draft\n",
    version: opened,
  });
  expect(store.get(fileSaveStatesByPathAtom)[path].remote?.content).toBe("title\nremote body\n");
  await saveDirtyFileBuffer(store, path, "title\nmy draft\n");
  expect(io.saveFile).toHaveBeenCalledTimes(1);
});

test("a late second open cannot clear an unresolved conflict or unblock saving", async () => {
  const store = seed();
  const remote = { content: "title\nother draft\n", version: changed };
  expect(reconcileFileBuffer(store, path, remote)).toBe("conflict");
  store.set(hydrateFileBufferAtom, path, base, opened);

  expect(store.get(fileSaveStatesByPathAtom)[path]).toMatchObject({ phase: "conflict", remote });
  expect(await saveDirtyFileBuffer(store, path, "title\nmy draft\n")).toMatchObject({ errorCode: "conflict" });
  expect(io.saveFile).not.toHaveBeenCalled();
});

test("sustained disk churn leaves a dirty retryable draft instead of inventing an overlap", async () => {
  const store = seed();
  io.saveFile.mockResolvedValue({ success: false, error: "newer disk", errorCode: "conflict" });
  expect(await saveDirtyFileBuffer(store, path, "title\nmy draft\n")).toMatchObject({
    success: false,
    errorCode: "busy",
  });
  expect(io.saveFile).toHaveBeenCalledTimes(2);
  expect(store.get(fileSaveStatesByPathAtom)[path].phase).toBe("dirty");
  expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("agent title\nmy draft\n");
  expect(store.get(notificationsAtom)).toHaveLength(0);
});

test("an old queued autosave cannot erase a newer task mutation", async () => {
  const store = seed();
  let finish!: () => void;
  const pending = runFileOperation(path, async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    store.set(fileBuffersByPathAtom, {
      [path]: {
        savedText: "agent title\nmy draft\n",
        editorText: "agent title\nmy draft\nnew typing\n",
        version: changed,
      },
    });
  });
  await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
  const autosave = saveDirtyFileBuffer(store, path, "title\nmy draft\n", undefined, true);
  finish();
  await pending;
  expect((await autosave).success).toBe(true);
  expect(io.saveFile).toHaveBeenCalledWith(path, "agent title\nmy draft\nnew typing\n", changed);
});

test("semantically invalid combined task fields require review without rewriting either source", () => {
  const store = seed();
  const source = "---\ntype: task\ntask-status: open\n---\nbody\n";
  // The converse combination is invalid: local adds a closed date, remote explicitly reopens.
  const closed = source.replace("task-status: open", "task-status: done");
  const withDate = closed.replace("---\nbody", "task-closed: 2026-11-10\n---\nbody");
  store.set(fileBuffersByPathAtom, { [path]: { savedText: closed, editorText: withDate, version: opened } });
  expect(reconcileFileBuffer(store, path, { content: source, version: changed })).toBe("conflict");
  expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe(withDate);
});

test("a note opened during a failed agent write keeps the agent patch and the new local draft", async () => {
  const { persistReconciledFile } = await import("../src/renderer/src/features/files/dirtyFileBuffers");
  const store = createStore();
  const original = "title\ndue: old\nbody\n";
  let fail!: (result: { success: false; error: string; errorCode: "conflict" }) => void;
  io.saveFile.mockReturnValueOnce(
    new Promise((resolve) => {
      fail = resolve;
    }),
  );
  io.readTextFile.mockResolvedValue({
    success: true,
    content: original.replace("title", "remote title"),
    version: changed,
  });
  const saving = persistReconciledFile(store, path, original.replace("due: old", "due: new"), original, opened);
  await vi.waitFor(() => expect(io.saveFile).toHaveBeenCalledTimes(1));
  store.set(fileBufferIdentitiesAtom, { [path]: {} });
  store.set(fileBuffersByPathAtom, {
    [path]: { savedText: original, editorText: original.replace("body", "local draft"), version: opened },
  });
  fail({ success: false, error: "newer disk", errorCode: "conflict" });
  expect(await saving).toMatchObject({ success: true, content: "remote title\ndue: new\nlocal draft\n" });
  expect(io.saveFile).toHaveBeenLastCalledWith(path, "remote title\ndue: new\nlocal draft\n", changed);
  expect(store.get(fileBuffersByPathAtom)[path].editorText).toBe("remote title\ndue: new\nlocal draft\n");
});
