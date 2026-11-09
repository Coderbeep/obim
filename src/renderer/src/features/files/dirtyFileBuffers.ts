import { waitForBackgroundWorkspaceOperation } from "@renderer/store/workspaceTransitionStore";
import type { useStore } from "jotai";

import { readTextFile, saveFile } from "@renderer/features/files/workspaceFileService";
import {
  reconcileFileBuffer,
  recordFileConflict,
  validReconciledText,
  FILE_CONFLICT_MESSAGE,
} from "./fileReconciliation";
import { markFileBufferSavedAtom } from "@renderer/store/fileLifecycleStore";
import {
  fileBufferIdentitiesAtom,
  fileBuffersByPathAtom,
  hasPdfLinkConflicts,
  PDF_LINK_CONFLICT_MESSAGE,
} from "@renderer/store/fileBufferStore";
import {
  fileConflictReviewRequestAtom,
  fileSaveStatesByPathAtom,
  pendingFileSavePaths,
} from "@renderer/store/fileSaveStore";
import { addNotificationAtom, notificationsAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import type { FileOperationResult } from "@shared/file-operations";
import { mergeText } from "@shared/text-reconciliation";
import type { WorkspaceFileVersion } from "@shared/file-item";

type FileSaveResult = FileOperationResult<{ version?: WorkspaceFileVersion }>;
export type FileSave = (path: string, content: string, version?: WorkspaceFileVersion) => Promise<FileSaveResult>;
type Store = ReturnType<typeof useStore>;

const pendingSaves = new Map<string, Promise<FileSaveResult>>();
const pendingOperations = new Map<string, Promise<unknown>>();

/** Own staging, persistence and settlement as one per-file operation. */
export const runFileOperation = <T>(path: string, operation: () => Promise<T>): Promise<T> => {
  const previous = pendingOperations.get(path);
  const result = (async () => {
    await previous?.catch(() => undefined);
    return operation();
  })();
  pendingOperations.set(path, result);
  pendingFileSavePaths.add(path);
  const finish = () => {
    if (pendingOperations.get(path) === result) pendingOperations.delete(path);
    if (!pendingOperations.has(path) && !pendingSaves.has(path)) pendingFileSavePaths.delete(path);
  };
  void result.then(finish, finish);
  return result;
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

const notifySaveError = (store: Store, path: string, error: string) => {
  store.set(fileSaveStatesByPathAtom, (states) => ({
    ...states,
    [path]: { phase: "error", message: error },
  }));
  if (
    store
      .get(notificationsAtom)
      .some((item) => item.path === path && item.title === "Could not save note" && item.message === error)
  )
    return;
  store.set(addNotificationAtom, {
    id: crypto.randomUUID(),
    level: NotificationLevel.ERROR,
    title: "Could not save note",
    path,
    message: error,
    timestamp: Date.now(),
  });
};

export const notifyFileSaveFailure = (
  store: Store,
  path: string,
  result: Extract<FileSaveResult, { success: false }>,
) => {
  if (result.errorCode !== "conflict") {
    notifySaveError(store, path, result.error);
    return;
  }
  const identity = store.get(fileBufferIdentitiesAtom)[path];

  store.set(fileSaveStatesByPathAtom, (states) => ({
    ...states,
    [path]: { ...states[path], phase: "conflict", message: result.error },
  }));

  if (store.get(notificationsAtom).some((item) => item.id === `file-conflict:${path}`)) return;
  store.set(addNotificationAtom, {
    id: `file-conflict:${path}`,
    level: NotificationLevel.WARNING,
    title: "Note changed on disk",
    path,
    message: "Your edits are still safe. Review both versions before choosing which one to keep.",
    timestamp: Date.now(),
    timeout: 0,
    action: {
      label: "Review conflict",
      onClick: () => {
        // A failed optimistic rename can restore the path before this action is used.
        const currentPath =
          (identity &&
            Object.entries(store.get(fileBufferIdentitiesAtom)).find(([, value]) => value === identity)?.[0]) ??
          path;
        store.set(fileConflictReviewRequestAtom, { path: currentPath });
      },
    },
  });
};

export const saveFileTracked = (
  path: string,
  content: string,
  versionOrSave?: WorkspaceFileVersion | FileSave,
  save: FileSave = saveFile,
) => {
  const version = typeof versionOrSave === "function" ? undefined : versionOrSave;
  const saveOperation = typeof versionOrSave === "function" ? versionOrSave : save;
  const previous = pendingSaves.get(path);
  const operation = (async (): Promise<FileSaveResult> => {
    await previous;
    try {
      return version ? await saveOperation(path, content, version) : await saveOperation(path, content);
    } catch (error) {
      return { success: false, error: errorMessage(error) };
    }
  })();
  pendingSaves.set(path, operation);
  pendingFileSavePaths.add(path);
  void operation.then(() => {
    if (pendingSaves.get(path) === operation) {
      pendingSaves.delete(path);
      if (!pendingOperations.has(path)) pendingFileSavePaths.delete(path);
    }
  });
  return operation;
};

/** Version failures are another way of discovering remote edits, not automatic user conflicts. */
export const persistReconciledFile = async (
  store: Store,
  path: string,
  content: string,
  base: string,
  version?: WorkspaceFileVersion,
  save: FileSave = saveFile,
): Promise<FileOperationResult<{ content: string; version?: WorkspaceFileVersion }>> => {
  const identity = store.get(fileBufferIdentitiesAtom)[path];
  const initiallyOpen = Boolean(store.get(fileBuffersByPathAtom)[path]);
  let result = await saveFileTracked(path, content, version, save);
  if (!result.success && result.errorCode === "conflict" && save === saveFile) {
    const remote = await readTextFile(path);
    if (identity && store.get(fileBufferIdentitiesAtom)[path] !== identity) return result;
    if (!remote.success) {
      if (store.get(fileBuffersByPathAtom)[path]) recordFileConflict(store, path, remote.error);
      return result;
    }
    const buffer = store.get(fileBuffersByPathAtom)[path];
    if (buffer && initiallyOpen) {
      const reconciled = reconcileFileBuffer(store, path, remote);
      if (reconciled === "conflict") return result;
      content = store.get(fileBuffersByPathAtom)[path].editorText;
    } else {
      const merged = mergeText(base, content, remote.content);
      if (merged === null || !validReconciledText(path, merged, base)) return result;
      content = merged;
      // A note opened during the failed write did not receive the original staging transaction.
      if (buffer) {
        const combined = mergeText(buffer.savedText, buffer.editorText, content);
        if (combined === null || !validReconciledText(path, combined, base))
          return { success: false, error: "The task was edited while opening. Read it again before updating." };
        content = combined;
        store.set(fileBuffersByPathAtom, (buffers) => ({ ...buffers, [path]: { ...buffer, editorText: combined } }));
      }
    }
    if (content === remote.content) return { success: true, content, version: remote.version };
    result = await saveFileTracked(path, content, remote.version, save);
    if (!result.success && result.errorCode === "conflict") {
      store.set(fileSaveStatesByPathAtom, (states) => ({ ...states, [path]: { phase: "dirty" } }));
      return { success: false, error: "The file is still changing. Your draft will be retried.", errorCode: "busy" };
    }
  }
  return result.success ? { ...result, content } : result;
};

export const waitForPendingFileSaves = async (path?: string) => {
  while (true) {
    const pending = path
      ? [pendingSaves.get(path), pendingOperations.get(path)].filter(Boolean)
      : [...pendingSaves.values(), ...pendingOperations.values()];
    if (!pending.length) return;
    await Promise.allSettled(pending);
  }
};

export const hasPendingFileSaves = () => pendingSaves.size > 0 || pendingOperations.size > 0;

export const saveDirtyFileBuffer = async (
  store: Store,
  path: string,
  editorText: string,
  save: FileSave = saveFile,
  allowNewerEdits = false,
): Promise<FileOperationResult> => {
  const initial = store.get(fileBuffersByPathAtom)[path];
  if (!initial) return { success: true };
  const conflict = store.get(fileSaveStatesByPathAtom)[path];
  if (conflict?.phase === "conflict")
    return { success: false, error: conflict.message ?? FILE_CONFLICT_MESSAGE, errorCode: "conflict" };
  if (initial.savedText === editorText) return { success: true };

  const identity = store.get(fileBufferIdentitiesAtom)[path] ?? {};
  store.set(fileBufferIdentitiesAtom, (identities) => ({ ...identities, [path]: identity }));

  if (save === saveFile && (await waitForBackgroundWorkspaceOperation())) {
    const remappedPath = Object.entries(store.get(fileBufferIdentitiesAtom)).find(
      ([, value]) => value === identity,
    )?.[0];
    if (!remappedPath) return { success: true };
    path = remappedPath;
    editorText = store.get(fileBuffersByPathAtom)[path]?.editorText ?? editorText;
  }
  return runFileOperation(path, async () => {
    await pendingSaves.get(path);
    const current = store.get(fileBuffersByPathAtom)[path];
    if (store.get(fileBufferIdentitiesAtom)[path] !== identity)
      return { success: false, error: "The buffer changed before saving" };
    if (!current || (!allowNewerEdits && current.editorText !== editorText)) {
      return { success: false, error: "File changed while the save was pending" };
    }
    const conflict = store.get(fileSaveStatesByPathAtom)[path];
    if (conflict?.phase === "conflict")
      return { success: false, error: conflict.message ?? FILE_CONFLICT_MESSAGE, errorCode: "conflict" };
    if (hasPdfLinkConflicts(current)) {
      notifySaveError(store, path, PDF_LINK_CONFLICT_MESSAGE);
      return { success: false, error: PDF_LINK_CONFLICT_MESSAGE };
    }
    if (current.editorText !== editorText && allowNewerEdits && current.savedText !== initial.savedText)
      editorText = current.editorText;
    if (current.savedText === editorText) return { success: true };

    store.set(fileSaveStatesByPathAtom, (states) => ({ ...states, [path]: { phase: "saving" } }));
    const result = await persistReconciledFile(store, path, editorText, current.savedText, current.version, save);
    if (!result.success) {
      if (result.errorCode !== "busy" && store.get(fileSaveStatesByPathAtom)[path]?.phase !== "conflict")
        notifyFileSaveFailure(store, path, result);
      return result;
    }
    editorText = result.content;
    const savedPath = Object.entries(store.get(fileBufferIdentitiesAtom)).find(([, value]) => value === identity)?.[0];
    if (!savedPath || !store.get(fileBuffersByPathAtom)[savedPath]) {
      return { success: false, error: "The saved buffer is no longer open" };
    }
    // A completed write advances the persisted snapshot even when newer typing remains dirty.
    store.set(markFileBufferSavedAtom, savedPath, editorText, result.version);
    if (!allowNewerEdits && store.get(fileBuffersByPathAtom)[savedPath]?.editorText !== editorText) {
      return { success: false, error: "File changed while the save was pending. Save again before continuing." };
    }
    return { success: true };
  });
};

export const saveDirtyFileBuffers = async (
  store: Store,
  matches: (path: string) => boolean = () => true,
  save: FileSave = saveFile,
  allowNewerEdits = false,
  snapshot?: (path: string) => string | undefined,
): Promise<FileOperationResult> => {
  await Promise.all(
    [...pendingSaves, ...pendingOperations].filter(([path]) => matches(path)).map(([, operation]) => operation),
  );
  const conflict = Object.entries(store.get(fileSaveStatesByPathAtom)).find(
    ([path, state]) => matches(path) && state.phase === "conflict",
  );
  if (conflict) return { success: false, error: conflict[1].message ?? FILE_CONFLICT_MESSAGE, errorCode: "conflict" };
  const dirtyBuffers = Object.entries(store.get(fileBuffersByPathAtom)).filter(
    ([path, buffer]) => matches(path) && buffer.savedText !== (snapshot?.(path) ?? buffer.editorText),
  );

  for (const [path, buffer] of dirtyBuffers) {
    const result = await saveDirtyFileBuffer(store, path, snapshot?.(path) ?? buffer.editorText, save, allowNewerEdits);
    if (!result.success) return result;
  }
  if (allowNewerEdits) return { success: true };
  const changed = Object.entries(store.get(fileBuffersByPathAtom)).find(
    ([path, buffer]) => matches(path) && (buffer.savedText !== buffer.editorText || pendingSaves.has(path)),
  );
  if (changed) {
    const error = "File changed while saving. Save again before continuing.";
    notifySaveError(store, changed[0], error);
    return { success: false, error };
  }
  return { success: true };
};
