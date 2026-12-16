import type { MovedFileResult } from "@shared/file-operations";
import {
  hasEditorCompositions,
  waitForEditorCompositions,
  beginWorkspaceTransition,
  waitForWorkspaceActivity,
  WORKSPACE_TRANSITION_MESSAGE,
  waitForBackgroundWorkspaceOperation,
  workspaceTransitionAtom,
  type WorkspaceTransitionLease,
} from "@renderer/store/workspaceTransitionStore";
import { saveFile, moveFile, movePdfNotes, renameFile } from "./workspaceFileService";
import {
  applyBackgroundNoteLinkMoveAtom,
  applyNoteLinkUpdatesAtom,
  fileBuffersByPathAtom,
} from "@renderer/store/fileBufferStore";
import { remapFileReferencesAtom } from "@renderer/store/fileLifecycleStore";
import {
  fileTreeAtom,
  expandedDirectoriesAtom,
  fileExplorerRevealRequestAtom,
  explorerSelectionPathsAtom,
  pendingFileRenameAtom,
  pendingFileMoveIntentsAtom,
  reloadRevisionAtom,
  renamingRequestAtom,
  type RenameTarget,
} from "@renderer/store/fileExplorerStore";
import { useStore } from "jotai";
import type { FileItem } from "@shared/file-item";
import { type AttachPdfNoteRequest, type MovePdfWithNotesRequest, PDF_NOTES_SUFFIX } from "@shared/explorer-pdf-notes";
import {
  getRelativePathFromPath,
  getExt,
  getPathWithoutFilename,
  isPathWithinBase,
  isValidFilename,
  joinFsPath,
  normalizeFileItemPath,
  remapPathAfterMove,
  withExt,
} from "@shared/pathUtils";
import {
  fileMoveRemapper,
  flattenFileTree,
  predictFileMove,
  predictPdfNotesMove,
  projectFileMoves,
  type FileMoveRoot,
} from "./optimisticFileMove";
import { isPdfFile, isMarkdownFile } from "@shared/mime-types";
import { getWorkspacePath } from "@renderer/config";
import { filterTopLevelItems, findItemNode } from "./fileTreeUtils";
import { Notifications } from "@renderer/features/notifications/notifications";
import { addNotificationAtom, notificationsAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import { closeContextMenuAtom } from "@renderer/store/contextMenuStore";
import {
  remapTaskBoardOrderAfterFileMove,
  remapTaskBoardOrderAfterFileMoves,
} from "@renderer/features/workspace/taskBoardConfig";
import { useCallback } from "react";
import { saveDirtyFileBuffers } from "./dirtyFileBuffers";
import { notifyFileOperationError, notifyTaskOrderRepairFailed } from "./fileOperationNotifications";
import { persistCurrentBookmarks } from "./bookmarkPersistence";

interface UseFileRenameResult {
  startRenaming: (filePath: string, target?: RenameTarget) => void;
  saveRename: (oldFilePath: string, newName: string) => Promise<{ success: boolean; newPath?: string; error?: string }>;
  stopRenaming: (filePath: string) => void;
}

interface UseFileMoveResult {
  attachManyToPdf: (files: FileItem[], pdf: FileItem) => ReturnType<UseFileMoveResult["moveManyToDirectory"]>;
  moveToDirectory: (
    file: FileItem,
    targetDirectoryPath: string,
  ) => Promise<{ moved: boolean; movedPath?: string; error?: string }>;
  moveManyToDirectory: (
    files: FileItem[],
    targetDirectoryPath: string,
  ) => Promise<{
    moved: { file: FileItem; movedPath: string }[];
    failures: { file: FileItem; error: string }[];
  }>;
}

/** Ordinary rename and move use the same successful link-repair handoff. */
const applyFileMoveLinkUpdates = (
  store: ReturnType<typeof useStore>,
  result: Pick<MovedFileResult, "linkMove" | "linkUpdates">,
  root: string,
  beforeSources: ReadonlyMap<string, string>,
  authoredPaths: ReadonlyMap<string, string>,
) => {
  if (result.linkMove)
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: result.linkUpdates ?? [],
      move: result.linkMove,
      root,
      beforeSources,
      authoredPaths,
    });
  else store.set(applyNoteLinkUpdatesAtom, result.linkUpdates ?? []);
};

const notifyFileAlreadyExists = (store: ReturnType<typeof useStore>, filePath: string) => {
  store.set(addNotificationAtom, {
    id: crypto.randomUUID(),
    ...Notifications.FILE_ALREADY_EXISTS(filePath),
    timestamp: Date.now(),
  });
};
/** Path projection and draft replacement wait for IME, while ordinary typing remains enabled. */
const finishEditorComposition = async (lease?: WorkspaceTransitionLease) => {
  while (hasEditorCompositions()) {
    await waitForEditorCompositions(lease?.cancellation);
    if (lease?.cancelled) return;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    // A new composition can start during the flush task; it owns its editor too.
  }
};

const withSavedLinkBuffers = async <T>(
  store: ReturnType<typeof useStore>,
  operation: (
    lease: WorkspaceTransitionLease,
    beforeSources: ReadonlyMap<string, string>,
    authoredPaths: ReadonlyMap<string, string>,
  ) => Promise<T>,
  failed: (error: string) => T,
  background = false,
  optimistic?: { prepare: () => void; diskPath: (path: string) => string },
  pdfSensitive = true,
): Promise<T> => {
  const hasPdf = (items: readonly FileItem[]): boolean =>
    items.some((item) => (item.isDirectory ? hasPdf(item.children ?? []) : isPdfFile(item.mimeType, item.path)));
  const protectPdfLinks = pdfSensitive && hasPdf(store.get(fileTreeAtom));
  const lease = beginWorkspaceTransition(store, "Updating note links…", background || protectPdfLinks);
  if (!lease) return failed(WORKSPACE_TRANSITION_MESSAGE);
  let projected = false;
  const failAfterProjection = async (message: string) => {
    if (projected) await finishEditorComposition();
    return failed(message);
  };
  try {
    if (protectPdfLinks && hasEditorCompositions()) {
      await finishEditorComposition(lease);
      if (lease.cancelled) return failed("Operation cancelled.");
    }
    const beforeSources = new Map(
      Object.entries(store.get(fileBuffersByPathAtom)).map(([path, buffer]) => [path, buffer.editorText]),
    );
    optimistic?.prepare();
    projected = Boolean(optimistic);
    const authoredPaths = new Map(
      flattenFileTree(store.get(fileTreeAtom))
        .filter((file) => !file.isDirectory)
        .map((file) => [
          getRelativePathFromPath(optimistic?.diskPath(file.path) ?? file.path, getWorkspacePath()),
          file.relativePath,
        ]),
    );
    await Promise.race([waitForWorkspaceActivity(), lease.cancellation]);
    if (lease.cancelled) return await failAfterProjection("Operation cancelled.");
    const saved = await saveDirtyFileBuffers(
      store,
      (path) => beforeSources.has(optimistic?.diskPath(path) ?? path),
      (path, content, version) => saveFile(optimistic?.diskPath(path) ?? path, content, version, lease),
      background || protectPdfLinks,
      (path) => beforeSources.get(optimistic?.diskPath(path) ?? path),
    );
    if (!saved.success) return await failAfterProjection(saved.error);
    if (!lease.commit()) return await failAfterProjection("Operation cancelled.");
    return await operation(lease, beforeSources, authoredPaths);
  } catch (error) {
    return await failAfterProjection(error instanceof Error ? error.message : String(error));
  } finally {
    lease.release();
  }
};

// UI gestures may overlap; disk moves still run one at a time through their normal lease.
const queuedFileMoves = new WeakMap<ReturnType<typeof useStore>, Promise<unknown>>();
const queueFileMove = <T>(
  store: ReturnType<typeof useStore>,
  operation: (paths: string[]) => Promise<T>,
  cancelled: () => T,
  paths: string[],
): Promise<T> => {
  const root = getWorkspacePath();
  const previous = queuedFileMoves.get(store);
  const id = crypto.randomUUID();
  store.set(pendingFileMoveIntentsAtom, (intents) => ({ ...intents, [id]: paths }));
  const dispatch = () =>
    root === getWorkspacePath()
      ? operation(store.get(pendingFileMoveIntentsAtom)[id] ?? paths)
      : Promise.resolve(cancelled());
  const execute = () =>
    store.get(workspaceTransitionAtom)?.background ? waitForBackgroundWorkspaceOperation().then(dispatch) : dispatch();
  const pending = previous ? previous.then(execute, execute) : execute();
  queuedFileMoves.set(store, pending);
  const complete = () => {
    if (queuedFileMoves.get(store) === pending) queuedFileMoves.delete(store);
    store.set(pendingFileMoveIntentsAtom, (intents) => {
      const next = { ...intents };
      delete next[id];
      return next;
    });
  };
  void pending.then(complete, complete);
  return pending;
};

type PdfNotesMoveOutcome = { success: boolean; newPath?: string; error?: string };

const optimisticFileMove = (
  store: ReturnType<typeof useStore>,
  previous: FileItem[],
  roots: FileMoveRoot[],
  workspace: string,
) => {
  const forward = fileMoveRemapper(roots);
  const reverse = fileMoveRemapper(
    roots.map((root) => ({ ...root, source: root.destination, destination: root.source })),
  );
  let applied = false;
  return {
    prepare: () => {
      const tree = projectFileMoves(previous, roots, workspace);
      applied = true;
      store.set(pendingFileRenameAtom, true);
      store.set(remapFileReferencesAtom, { notesDirectoryPath: workspace, remapPath: forward });
      store.set(fileTreeAtom, tree);
      store.set(renamingRequestAtom, null);
    },
    diskPath: reverse,
    rollback: () => {
      if (!applied) return;
      store.set(remapFileReferencesAtom, { notesDirectoryPath: workspace, remapPath: reverse });
      store.set(fileTreeAtom, previous);
      store.set(notificationsAtom, (current) =>
        current.map((notification) =>
          notification.path ? { ...notification, path: reverse(notification.path) } : notification,
        ),
      );
      store.set(pendingFileRenameAtom, false);
      applied = false;
    },
    reconcilePath: (actual: FileMoveRoot[]) => {
      const remap = fileMoveRemapper(actual);
      return (value: string) => remap(reverse(value));
    },
    settle: (actual: FileMoveRoot[], snapshot?: FileItem[]) => {
      const remap = fileMoveRemapper(actual);
      store.set(remapFileReferencesAtom, {
        notesDirectoryPath: workspace,
        remapPath: (value) => remap(reverse(value)),
      });
      store.set(fileTreeAtom, snapshot ?? projectFileMoves(previous, actual, workspace));
      applied = false;
    },
  };
};

/** Provisional paths are immediate; queued writes and link repair stay in the background. */
const performPdfNotesMove = async (
  store: ReturnType<typeof useStore>,
  request: MovePdfWithNotesRequest | AttachPdfNoteRequest,
): Promise<PdfNotesMoveOutcome> => {
  const root = getWorkspacePath();
  const previous = store.get(fileTreeAtom);
  const hasRevealIntent = Boolean(store.get(fileExplorerRevealRequestAtom));
  const optimistic = optimisticFileMove(store, previous, predictPdfNotesMove(previous, request), root);
  store.set(closeContextMenuAtom);
  const failed = (error: string): PdfNotesMoveOutcome => {
    optimistic.rollback();
    notifyFileOperationError(
      store,
      "notePath" in request ? "Could not attach note" : "Could not move PDF and notes",
      error,
      request.pdfPath,
    );
    return { success: false, error };
  };
  return withSavedLinkBuffers(
    store,
    async (lease, beforeSources, authoredPaths) => {
      try {
        const result = await movePdfNotes(request, lease);
        let snapshot: Awaited<ReturnType<Window["api"]["getExplorerSnapshot"]>> | undefined;
        try {
          snapshot = await window.api.getExplorerSnapshot();
        } catch {
          notifyFileOperationError(
            store,
            "Files could not be refreshed",
            "Refresh the explorer to see the current file locations.",
          );
        }
        const roots = result.success
          ? result.movedRoots
          : (result.recoveryPaths ?? []).filter(
              (entry) =>
                entry.sourceExists === false &&
                entry.destinationExists === true &&
                snapshot &&
                findItemNode(snapshot.items, entry.destination),
            );
        const moves = roots.map(({ source, destination }) => ({
          source,
          destination,
          directory:
            findItemNode(previous, source)?.isDirectory ??
            findItemNode(snapshot?.items ?? [], destination)?.isDirectory ??
            false,
        }));
        const reconcile = optimistic.reconcilePath(moves);
        const recoveryUpdates =
          !result.success && result.errorCode === "partial" && snapshot
            ? (
                await Promise.all(
                  Object.entries(store.get(fileBuffersByPathAtom)).map(async ([oldPath, buffer]) => {
                    const path = reconcile(oldPath);
                    const file = findItemNode(snapshot!.items, path);
                    if (!file || !isMarkdownFile(file.mimeType, path)) return null;
                    try {
                      const disk = await window.api.openTextFile(path);
                      return { path, previousContent: buffer.savedText, content: disk.content, version: disk.version };
                    } catch {
                      return null;
                    }
                  }),
                )
              ).filter((entry): entry is NonNullable<typeof entry> => entry !== null)
            : [];
        await finishEditorComposition();
        optimistic.settle(moves, snapshot?.items);
        const before = flattenFileTree(previous).filter((file) => !file.isDirectory);
        const actualRemap = fileMoveRemapper(moves);
        store.set(applyBackgroundNoteLinkMoveAtom, {
          updates: [...(result.linkUpdates ?? []), ...recoveryUpdates],
          move: result.success
            ? result.linkMove
            : {
                beforePaths: before.map((file) => file.relativePath),
                afterPaths: before.map((file) => getRelativePathFromPath(actualRemap(file.path), root)),
                workspaceRoot: root,
              },
          root,
          beforeSources,
          authoredPaths,
        });
        lease.release();
        if (
          moves.length &&
          !(await remapTaskBoardOrderAfterFileMoves(
            moves.map((entry) => ({ fromPath: entry.source, toPath: entry.destination, directory: entry.directory })),
          ))
        )
          notifyTaskOrderRepairFailed(store);
        await persistCurrentBookmarks(store);
        if (!result.success) return failed(result.error);
        if ("notePath" in request) {
          store.set(
            expandedDirectoriesAtom,
            (current) => new Set([...current, getRelativePathFromPath(`${request.pdfPath}${PDF_NOTES_SUFFIX}`, root)]),
          );
          // A drag owns its reveal/focus intent; a late completion must not replace a newer gesture.
          if (!hasRevealIntent && store.get(explorerSelectionPathsAtom).includes(result.output))
            store.set(fileExplorerRevealRequestAtom, {
              relativePath: getRelativePathFromPath(result.output, root),
              preserveSelection: true,
            });
        }
        return { success: true, newPath: result.output };
      } finally {
        store.set(pendingFileRenameAtom, false);
        store.set(reloadRevisionAtom, (revision) => revision + 1);
      }
    },
    failed,
    true,
    optimistic,
  );
};

/**
 * Manages rename mode UI state and persists file/directory rename operations.
 */
export const useFileRename = (options: { withPdfNotes?: boolean } = {}): UseFileRenameResult => {
  const store = useStore();
  const startRenaming = (filePath: string, target: RenameTarget = "explorer") => {
    if (!filePath) return;
    store.set(renamingRequestAtom, { filePath, target });
  };

  const saveRename = async (oldFilePath: string, newName: string) => {
    const prevTree = store.get(fileTreeAtom);
    const oldItem = findItemNode(prevTree, oldFilePath);
    if (!oldItem) return { success: false as const, error: "Source file not found" };

    const trimmedName = newName.trim();
    if (!isValidFilename(trimmedName)) return { success: false as const, error: "Invalid filename" };

    const ext = oldItem.isDirectory ? "" : getExt(oldFilePath);
    const finalName = oldItem.isDirectory ? trimmedName : withExt(trimmedName, ext || ".md");
    const requestedPath = joinFsPath(getPathWithoutFilename(oldFilePath), finalName);
    if (requestedPath === oldFilePath) return { success: true as const, newPath: oldFilePath };
    if (findItemNode(prevTree, requestedPath)) {
      notifyFileAlreadyExists(store, requestedPath);
      return { success: false as const, error: "Destination file already exists" };
    }
    if (options.withPdfNotes && isPdfFile(oldItem.mimeType, oldItem.path)) {
      return performPdfNotesMove(store, {
        pdfPath: oldItem.path,
        destinationDirectoryPath: getPathWithoutFilename(oldItem.path),
        newFilename: finalName,
      });
    }
    const notesDirectoryPath = getWorkspacePath();
    const diskPath = (path: string) => remapPathAfterMove(path, requestedPath, oldFilePath, oldItem.isDirectory);
    let optimisticApplied = false;
    let committed = false;
    const rollback = () => {
      if (!optimisticApplied || committed) return;
      store.set(remapFileReferencesAtom, { remapPath: diskPath, notesDirectoryPath, includeTree: true });
      store.set(notificationsAtom, (notifications) =>
        notifications.map((notification) =>
          notification.path ? { ...notification, path: diskPath(notification.path) } : notification,
        ),
      );
      optimisticApplied = false;
      store.set(pendingFileRenameAtom, false);
    };

    store.set(closeContextMenuAtom);
    const outcome = await withSavedLinkBuffers(
      store,
      async (lease, beforeSources, authoredPaths) => {
        const result = await renameFile(oldFilePath, finalName, lease);
        await finishEditorComposition();
        if (!result.success) {
          rollback();
          store.set(applyNoteLinkUpdatesAtom, result.linkUpdates ?? []);
          if (result.error === "Destination file already exists") {
            notifyFileAlreadyExists(store, joinFsPath(getPathWithoutFilename(oldFilePath), finalName));
          }
          return { success: false as const, error: result.error };
        }

        const newPath = result.output || oldFilePath;
        committed = true;
        if (newPath !== requestedPath) {
          const remapPath = (path: string) => remapPathAfterMove(path, requestedPath, newPath, oldItem.isDirectory);
          store.set(remapFileReferencesAtom, { remapPath, notesDirectoryPath, includeTree: true });
        }
        applyFileMoveLinkUpdates(store, result, notesDirectoryPath, beforeSources, authoredPaths);
        lease.release();
        if (!(await remapTaskBoardOrderAfterFileMove(oldFilePath, newPath, oldItem.isDirectory)))
          notifyTaskOrderRepairFailed(store);
        await persistCurrentBookmarks(store);
        store.set(reloadRevisionAtom, (revision) => revision + 1);
        return { success: true as const, newPath };
      },
      (error) => {
        rollback();
        return { success: false as const, error };
      },
      true,
      {
        prepare: () => {
          optimisticApplied = true;
          store.set(pendingFileRenameAtom, true);
          store.set(remapFileReferencesAtom, {
            remapPath: (path) => remapPathAfterMove(path, oldFilePath, requestedPath, oldItem.isDirectory),
            notesDirectoryPath,
            includeTree: true,
          });
          store.set(renamingRequestAtom, null);
        },
        diskPath,
      },
      oldItem.isDirectory
        ? (() => {
            const visit = (items: readonly FileItem[]): boolean =>
              items.some((item) =>
                item.isDirectory
                  ? visit(item.children ?? [])
                  : isPdfFile(item.mimeType, item.path) || isMarkdownFile(item.mimeType, item.path),
              );
            return visit(oldItem.children ?? []);
          })()
        : isPdfFile(oldItem.mimeType, oldItem.path),
    );
    if (optimisticApplied || committed) store.set(pendingFileRenameAtom, false);
    if (
      !outcome.success &&
      outcome.error !== "Destination file already exists" &&
      !store
        .get(notificationsAtom)
        .some(
          (notification) =>
            notification.level === NotificationLevel.ERROR &&
            notification.message === outcome.error &&
            notification.path === oldFilePath,
        )
    )
      notifyFileOperationError(store, "Rename failed", outcome.error, oldFilePath);
    return outcome;
  };

  const stopRenaming = (filePath: string) => {
    store.set(renamingRequestAtom, (prev) => (prev?.filePath === filePath ? null : prev));
  };

  return { startRenaming, saveRename, stopRenaming };
};

/**
 * Moves a file/directory and mirrors the path change across open editor state.
 */
export const useFileMove = (options: { withPdfNotes?: boolean } = {}): UseFileMoveResult => {
  const store = useStore();

  const moveItemToDirectory = useCallback(
    async (file: FileItem, targetDirectoryPath: string, repairTaskBoardOrder = true) => {
      if (options.withPdfNotes && !file.isDirectory && isPdfFile(file.mimeType, file.path)) {
        const result = await performPdfNotesMove(store, {
          pdfPath: file.path,
          destinationDirectoryPath: targetDirectoryPath,
        });
        return { moved: result.success, movedPath: result.newPath, error: result.error };
      }
      const root = getWorkspacePath();
      const previous = store.get(fileTreeAtom);
      const optimistic = optimisticFileMove(
        store,
        previous,
        predictFileMove(previous, file, targetDirectoryPath),
        root,
      );
      return withSavedLinkBuffers(
        store,
        async (lease, beforeSources, authoredPaths) => {
          try {
            const result = await moveFile(file.path, targetDirectoryPath, lease);
            await finishEditorComposition();
            if (!result.success) {
              optimistic.rollback();
              store.set(applyNoteLinkUpdatesAtom, result.linkUpdates ?? []);
              return { moved: false, error: result.error };
            }
            const movedPath = result.output;
            optimistic.settle([{ source: file.path, destination: movedPath, directory: file.isDirectory }]);
            applyFileMoveLinkUpdates(store, result, root, beforeSources, authoredPaths);
            lease.release();
            if (
              repairTaskBoardOrder &&
              !(await remapTaskBoardOrderAfterFileMove(file.path, movedPath, file.isDirectory))
            )
              notifyTaskOrderRepairFailed(store);
            return { moved: true, movedPath };
          } finally {
            store.set(pendingFileRenameAtom, false);
          }
        },
        (error) => {
          optimistic.rollback();
          return { moved: false, error };
        },
        true,
        optimistic,
      );
    },
    [options.withPdfNotes, store],
  );

  const moveToDirectory = useCallback(
    (file: FileItem, targetDirectoryPath: string) =>
      queueFileMove<Awaited<ReturnType<UseFileMoveResult["moveToDirectory"]>>>(
        store,
        async ([sourcePath, directoryPath]) => {
          const current =
            findItemNode(store.get(fileTreeAtom), sourcePath) ??
            normalizeFileItemPath(file, sourcePath, getWorkspacePath());
          const result = await moveItemToDirectory(current, directoryPath);
          if (result.moved) {
            await persistCurrentBookmarks(store);
            store.set(reloadRevisionAtom, (revision) => revision + 1);
          }
          return result;
        },
        () => ({ moved: false, error: "Workspace changed before the move could start." }),
        [file.path, targetDirectoryPath],
      ),
    [moveItemToDirectory, options.withPdfNotes, store],
  );

  const moveManyToDirectory = useCallback(
    (files: FileItem[], targetDirectoryPath: string) =>
      queueFileMove(
        store,
        async (paths) => {
          const sourceFiles = files.map(
            (file, index) =>
              findItemNode(store.get(fileTreeAtom), paths[index]) ??
              normalizeFileItemPath(file, paths[index], getWorkspacePath()),
          );
          const originals = new Map(sourceFiles.map((file, index) => [file.path, files[index]]));
          const directoryPath = paths[files.length];
          const moved: { file: FileItem; movedPath: string }[] = [];
          const failures: { file: FileItem; error: string }[] = [];

          const results: { file: FileItem; result: Awaited<ReturnType<typeof moveItemToDirectory>> }[] = [];
          const selectedPdfs = options.withPdfNotes
            ? sourceFiles.filter((file) => !file.isDirectory && isPdfFile(file.mimeType, file.path))
            : [];
          for (const file of filterTopLevelItems(sourceFiles).filter(
            (file) => !selectedPdfs.some((pdf) => isPathWithinBase(file.path, `${pdf.path}${PDF_NOTES_SUFFIX}`)),
          )) {
            results.push({ file, result: await moveItemToDirectory(file, directoryPath, false) });
          }
          for (const { file, result } of results) {
            if (result.moved && result.movedPath) moved.push({ file, movedPath: result.movedPath });
            else failures.push({ file, error: result.error ?? `Could not move ${file.filename}` });
          }

          if (moved.length) {
            if (
              !(await remapTaskBoardOrderAfterFileMoves(
                moved.map(({ file, movedPath }) => ({
                  fromPath: file.path,
                  toPath: movedPath,
                  directory: file.isDirectory,
                })),
              ))
            )
              notifyTaskOrderRepairFailed(store);
            await persistCurrentBookmarks(store);
            store.set(reloadRevisionAtom, (revision) => revision + 1);
          }
          return {
            moved: moved.map((entry) => ({ ...entry, file: originals.get(entry.file.path) ?? entry.file })),
            failures: failures.map((entry) => ({ ...entry, file: originals.get(entry.file.path) ?? entry.file })),
          };
        },
        () => ({
          moved: [],
          failures: files.map((file) => ({ file, error: "Workspace changed before the move could start." })),
        }),
        [...files.map((file) => file.path), targetDirectoryPath],
      ),
    [moveItemToDirectory, options.withPdfNotes, store],
  );

  const attachManyToPdf = useCallback(
    (files: FileItem[], pdf: FileItem) =>
      queueFileMove(
        store,
        async (paths) => {
          const moved: { file: FileItem; movedPath: string }[] = [];
          const failures: { file: FileItem; error: string }[] = [];
          const actualPaths = new Map(files.map((file, index) => [file.path, paths[index]]));
          for (const file of filterTopLevelItems(files)) {
            const result = await performPdfNotesMove(store, {
              pdfPath: paths[files.length],
              notePath: actualPaths.get(file.path)!,
            });
            if (result.success && result.newPath) moved.push({ file, movedPath: result.newPath });
            else failures.push({ file, error: result.error ?? `Could not attach ${file.filename}` });
          }
          return { moved, failures };
        },
        () => ({
          moved: [],
          failures: files.map((file) => ({ file, error: "Workspace changed before the move could start." })),
        }),
        [...files.map((file) => file.path), pdf.path],
      ),
    [store],
  );

  return { attachManyToPdf, moveManyToDirectory, moveToDirectory };
};
