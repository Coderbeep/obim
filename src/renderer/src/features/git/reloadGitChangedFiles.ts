import type { createStore } from "jotai/vanilla";

import { findItemNode } from "@renderer/features/files/fileTreeUtils";
import { fileBuffersByPathAtom, type FileBufferState } from "@renderer/store/fileBufferStore";
import { removeFileReferencesAtom } from "@renderer/store/fileLifecycleStore";
import { reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import { fileSaveStatesByPathAtom, pendingFileSavePaths } from "@renderer/store/fileSaveStore";
import { isWorkspaceTransitionActive } from "@renderer/store/workspaceTransitionStore";
import type { FileItem } from "@shared/file-item";
import type { GitRemoteChangedPath } from "@shared/git";
import { joinFsPath } from "@shared/pathUtils";

type Store = ReturnType<typeof createStore>;

const canReplace = (store: Store, path: string, before: FileBufferState | undefined) =>
  !isWorkspaceTransitionActive() &&
  !pendingFileSavePaths.has(path) &&
  store.get(fileBuffersByPathAtom)[path] === before;

/** A new conflict can arrive without changing the text of the confirmed draft. */
export const captureGitBuffer = (store: Store, path: string) => {
  const buffer = store.get(fileBuffersByPathAtom)[path];
  const state = store.get(fileSaveStatesByPathAtom)[path];
  const isCurrent = () => canReplace(store, path, buffer) && store.get(fileSaveStatesByPathAtom)[path] === state;
  const replace = (replacement: FileBufferState) => {
    if (!isCurrent()) return false;
    store.set(fileBuffersByPathAtom, (buffers) => ({ ...buffers, [path]: replacement }));
    store.set(fileSaveStatesByPathAtom, (states) => ({ ...states, [path]: { phase: "saved", savedAt: Date.now() } }));
    return true;
  };
  return { buffer, isCurrent, replace };
};

export const reloadGitChangedFiles = async ({
  buffersBeforeOperation,
  changes,
  fileTree,
  store,
  workspacePath,
}: {
  buffersBeforeOperation: Readonly<Record<string, FileBufferState>>;
  changes: GitRemoteChangedPath[];
  fileTree: FileItem[];
  store: Store;
  workspacePath: string;
}) => {
  const refreshed = await Promise.all(
    changes.map(async ({ kind, path }) => {
      const filePath = joinFsPath(workspacePath, path);
      const before = buffersBeforeOperation[filePath];
      try {
        const file = before && kind !== "deleted" ? await window.api.openTextFile(filePath) : null;
        return { filePath, before, kind, file };
      } catch {
        return { filePath, before, kind, file: null };
      }
    }),
  );
  let skipped = 0;
  const nextBuffers = { ...store.get(fileBuffersByPathAtom) };
  const nextStates = { ...store.get(fileSaveStatesByPathAtom) };
  const safelyDeletedItems: FileItem[] = [];

  for (const change of refreshed) {
    const { filePath, before } = change;
    if (!before && !nextBuffers[filePath]) continue;
    if (
      !before ||
      before.editorText !== before.savedText ||
      nextStates[filePath]?.phase === "conflict" ||
      !canReplace(store, filePath, before)
    ) {
      skipped += 1;
      continue;
    }
    if (change.kind === "deleted") {
      const item = findItemNode(fileTree, filePath);
      if (item) safelyDeletedItems.push(item);
      delete nextBuffers[filePath];
      delete nextStates[filePath];
      continue;
    }
    if (!change.file) {
      skipped += 1;
      continue;
    }
    nextBuffers[filePath] = {
      editorText: change.file.content,
      savedText: change.file.content,
      version: change.file.version,
    };
    nextStates[filePath] = { phase: "saved", savedAt: Date.now() };
  }

  store.set(fileBuffersByPathAtom, nextBuffers);
  store.set(fileSaveStatesByPathAtom, nextStates);
  if (safelyDeletedItems.length > 0) {
    store.set(removeFileReferencesAtom, { notesDirectoryPath: workspacePath, removedItems: safelyDeletedItems });
  }
  store.set(reloadRevisionAtom, (revision) => revision + 1);
  return skipped;
};
