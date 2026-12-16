import { createStore } from "jotai/vanilla";
import { expect, test } from "vitest";

import { reloadGitChangedFiles } from "../src/renderer/src/features/git/reloadGitChangedFiles";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileSaveStatesByPathAtom, pendingFileSavePaths } from "../src/renderer/src/store/fileSaveStore";

test("a skipped Git deletion retains the newer draft and its save state alongside an accepted deletion", async () => {
  const store = createStore();
  const initial = { savedText: "saved", editorText: "saved" };
  const before = { "/notes/a.md": initial, "/notes/b.md": initial };
  const edited = { ...initial, editorText: "later" };
  const conflict = { phase: "conflict" as const, message: "Review" };
  store.set(fileBuffersByPathAtom, { ...before, "/notes/a.md": edited });
  store.set(fileSaveStatesByPathAtom, { "/notes/a.md": conflict, "/notes/b.md": { phase: "saved" } });
  const skipped = await reloadGitChangedFiles({
    buffersBeforeOperation: before,
    changes: ["a.md", "b.md"].map((path) => ({ kind: "deleted", path })),
    fileTree: [],
    store,
    workspacePath: "/notes",
  });
  expect(skipped).toBe(1);
  expect(store.get(fileBuffersByPathAtom)).toEqual({ "/notes/a.md": edited });
  expect(store.get(fileSaveStatesByPathAtom)).toEqual({ "/notes/a.md": conflict });
});

test("Git refresh leaves dirty, pending and newly opened buffers with their respective writers", async () => {
  const store = createStore();
  const clean = { editorText: "saved", savedText: "saved" };
  const before = { "/notes/draft.md": { ...clean, editorText: "draft" }, "/notes/pending.md": clean };
  const current = { ...before, "/notes/new.md": clean };
  store.set(fileBuffersByPathAtom, current);
  pendingFileSavePaths.add("/notes/pending.md");
  try {
    const skipped = await reloadGitChangedFiles({
      buffersBeforeOperation: before,
      changes: ["draft.md", "pending.md", "new.md"].map((path) => ({ kind: "deleted", path })),
      fileTree: [],
      store,
      workspacePath: "/notes",
    });
    expect(skipped).toBe(3);
    expect(store.get(fileBuffersByPathAtom)).toEqual(current);
  } finally {
    pendingFileSavePaths.delete("/notes/pending.md");
  }
});
