import {
  beginWorkspaceTransition,
  getWorkspaceTransitionGeneration,
  waitForWorkspaceActivity,
  WORKSPACE_TRANSITION_MESSAGE,
} from "@renderer/store/workspaceTransitionStore";
import {
  trashFile,
  saveFile,
  copyWorkspaceItems,
  importExternalFiles as importExternalFilesCommand,
  createDirectory as createDirectoryService,
} from "./workspaceFileService";
import { removeFileReferencesAtom } from "@renderer/store/fileLifecycleStore";
import {
  fileTreeAtom,
  expandedDirectoriesAtom,
  fileExplorerRevealRequestAtom,
  explorerSelectionPathsAtom,
  reloadRevisionAtom,
  renamingRequestAtom,
} from "@renderer/store/fileExplorerStore";
import { bookmarksAtom } from "@renderer/store/bookmarkStore";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import type { FileItem } from "@shared/file-item";
import { PDF_NOTES_SUFFIX } from "@shared/explorer-pdf-notes";
import { getRelativePathFromPath, basename, isPathWithinBase, joinFsPath } from "@shared/pathUtils";
import { workspaceMutationApi } from "./workspaceMutationApi";
import { getWorkspacePath } from "@renderer/config";
import { filterTopLevelItems, findDirectoryNode, generateNumberedName } from "./fileTreeUtils";
import { Notifications } from "@renderer/features/notifications/notifications";
import {
  addNotificationAtom,
  NotificationLevel,
  type Notification,
  updateNotificationAtom,
} from "@renderer/store/NotificationsStore";
import { closeContextMenuAtom } from "@renderer/store/contextMenuStore";
import { pruneTaskBoardOrderAfterTrashes } from "@renderer/features/workspace/taskBoardConfig";
import { saveBookmarks, persistCurrentBookmarks } from "./bookmarkPersistence";
import { useCallback } from "react";
import { saveDirtyFileBuffers } from "./dirtyFileBuffers";
import { notifyFileOperationError, notifyTaskOrderRepairFailed } from "./fileOperationNotifications";

interface UseFileRemoveResult {
  remove: (file: FileItem) => Promise<boolean>;
  removeMany: (files: FileItem[]) => Promise<FileItem[]>;
}

interface UseDirectoryCreateResult {
  createDirectory: (folderPath?: string) => Promise<void>;
}

interface UseExternalFileImportResult {
  importExternalFiles: (files: readonly File[], destinationDirectoryPath: string) => Promise<void>;
  importPdfNotes: (files: readonly File[], pdf: FileItem) => Promise<void>;
}

interface UseFileCopyResult {
  copyManyToDirectory: (files: FileItem[], destinationDirectoryPath: string) => Promise<void>;
}

interface UseManageFileBookmarkResult {
  addBookmark: (file: FileItem) => Promise<void>;
  removeBookmark: (file: FileItem) => Promise<void>;
  addBookmarks: (files: FileItem[]) => Promise<void>;
  removeBookmarks: (files: FileItem[]) => Promise<void>;
}

const summarizeErrors = (errors: string[]) =>
  errors.length === 1 ? errors[0] : `${errors[0]} (+${errors.length - 1} more)`;
const FILE_TRANSFER_INDICATOR_DELAY_MS = 250;

const isBufferAffectedByItem = (path: string, item: FileItem) =>
  path === item.path || (item.isDirectory && isPathWithinBase(path, item.path));

const saveDirtyBuffersForItems = (store: ReturnType<typeof useStore>, items: readonly FileItem[]) =>
  saveDirtyFileBuffers(store, (path) => items.some((item) => isBufferAffectedByItem(path, item)));

const useFileTransferIndicator = () => {
  const addNotification = useSetAtom(addNotificationAtom);
  const updateNotifications = useSetAtom(updateNotificationAtom);

  return useCallback(
    (notification: Omit<Notification, "id" | "timestamp">) => {
      const id = crypto.randomUUID();
      let visible = false;
      const timer = window.setTimeout(() => {
        visible = true;
        addNotification({ ...notification, id, timestamp: Date.now() });
      }, FILE_TRANSFER_INDICATOR_DELAY_MS);

      return () => {
        window.clearTimeout(timer);
        if (visible) {
          updateNotifications((current) => current.filter((item) => item.id !== id));
        }
      };
    },
    [addNotification, updateNotifications],
  );
};

/**
 * Removes files/directories and prunes all state entries that reference them.
 */
export const useFileRemove = (): UseFileRemoveResult => {
  const store = useStore();
  const setReloadRevision = useSetAtom(reloadRevisionAtom);

  const removeMany = async (files: FileItem[]) => {
    if (files.length === 0) return [];

    const candidates = filterTopLevelItems(files);
    store.set(closeContextMenuAtom);

    const saved = await saveDirtyBuffersForItems(store, candidates);
    if (!saved.success) return [];

    const removedItems: FileItem[] = [];
    const failures: string[] = [];
    const results = await Promise.all(candidates.map(async (file) => ({ file, result: await trashFile(file.path) })));
    for (const { file, result } of results) {
      if (result.success) {
        removedItems.push(file);
      } else {
        failures.push(`${basename(file.path)}: ${result.error}`);
      }
    }
    if (
      removedItems.length &&
      !(await pruneTaskBoardOrderAfterTrashes(
        removedItems.map((file) => ({ path: file.path, directory: file.isDirectory })),
      ))
    )
      notifyTaskOrderRepairFailed(store);

    if (failures.length)
      store.set(addNotificationAtom, {
        id: crypto.randomUUID(),
        level: NotificationLevel.ERROR,
        title: "Could not move file to Trash",
        message: summarizeErrors(failures),
        timestamp: Date.now(),
      });

    if (removedItems.length > 0) {
      store.set(removeFileReferencesAtom, { removedItems, notesDirectoryPath: getWorkspacePath() });
      await persistCurrentBookmarks(store);
      setReloadRevision((revision) => revision + 1);
    }

    return removedItems;
  };

  const remove = async (file: FileItem) => {
    return (await removeMany([file])).length > 0;
  };

  return { remove, removeMany };
};

/**
 * Creates a new directory in a target folder and immediately enters rename mode.
 */
export const useDirectoryCreate = (): UseDirectoryCreateResult => {
  const store = useStore();
  const files = useAtomValue(fileTreeAtom);
  const setReloadRevision = useSetAtom(reloadRevisionAtom);
  const setRenamingRequest = useSetAtom(renamingRequestAtom);

  const createDirectory = async (folderPath: string = getWorkspacePath()) => {
    let foldername: string;

    if (folderPath === getWorkspacePath()) {
      foldername = generateNumberedName(files, "New folder");
    } else {
      const targetFolder = findDirectoryNode(files, folderPath);
      if (!targetFolder) return;
      foldername = generateNumberedName(targetFolder.children || [], "New folder");
    }

    const created = await createDirectoryService(folderPath, foldername);
    if (!created.success) {
      notifyFileOperationError(store, "Could not create folder", created.error, joinFsPath(folderPath, foldername));
      return;
    }

    setRenamingRequest({ filePath: created.directory!.path, target: "explorer" });
    setReloadRevision((revision) => revision + 1);
  };

  return { createDirectory };
};

/**
 * Imports external files, refreshes the files view, and reports the command result.
 */
export const useExternalFileImport = (): UseExternalFileImportResult => {
  const store = useStore();
  const setReloadRevision = useSetAtom(reloadRevisionAtom);
  const addNotification = useSetAtom(addNotificationAtom);
  const showTransferIndicator = useFileTransferIndicator();

  const importFiles = useCallback(
    async (files: readonly File[], destinationDirectoryPath: string, pdf?: FileItem) => {
      const root = getWorkspacePath();
      const generation = getWorkspaceTransitionGeneration();
      const hideTransferIndicator = showTransferIndicator(
        Notifications.FILES_IMPORTING(files.length, basename(destinationDirectoryPath) || "workspace"),
      );
      try {
        if (pdf && typeof window.api.importPdfNotes !== "function")
          throw new Error("Restart obim to enable PDF notes operations.");
        const result = pdf
          ? await workspaceMutationApi.importPdfNotes(files, pdf.path)
          : await importExternalFilesCommand(files, destinationDirectoryPath);

        if (pdf && (root !== getWorkspacePath() || generation !== getWorkspaceTransitionGeneration())) return;

        if (result.importedPaths.length) {
          if (pdf) {
            try {
              const snapshot = await window.api.getExplorerSnapshot();
              if (root !== getWorkspacePath() || generation !== getWorkspaceTransitionGeneration()) return;
              store.set(fileTreeAtom, snapshot.items);
            } catch {
              // The regular reload below can retry without misreporting a successful import.
            }
            store.set(
              expandedDirectoriesAtom,
              (current) => new Set([...current, getRelativePathFromPath(`${pdf.path}${PDF_NOTES_SUFFIX}`, root)]),
            );
            store.set(explorerSelectionPathsAtom, result.importedPaths);
            store.set(fileExplorerRevealRequestAtom, {
              relativePath: getRelativePathFromPath(result.importedPaths[0], root),
              preserveSelection: true,
            });
          }
          setReloadRevision((revision) => revision + 1);
          addNotification({
            id: crypto.randomUUID(),
            ...Notifications.FILES_IMPORTED(result.importedPaths.length),
            timestamp: Date.now(),
          });
        }

        if (result.errors.length) {
          addNotification({
            id: crypto.randomUUID(),
            ...Notifications.FILE_IMPORT_FAILED(summarizeErrors(result.errors)),
            timestamp: Date.now(),
          });
        }
      } catch (error) {
        addNotification({
          id: crypto.randomUUID(),
          ...Notifications.FILE_IMPORT_FAILED(error instanceof Error ? error.message : String(error)),
          timestamp: Date.now(),
        });
      } finally {
        hideTransferIndicator();
      }
    },
    [addNotification, setReloadRevision, showTransferIndicator, store],
  );

  const importExternalFiles = useCallback(
    (files: readonly File[], directory: string) => importFiles(files, directory),
    [importFiles],
  );
  const importPdfNotes = useCallback(
    (files: readonly File[], pdf: FileItem) => importFiles(files, pdf.path, pdf),
    [importFiles],
  );
  return { importExternalFiles, importPdfNotes };
};

/** Copies workspace items, refreshes the files view, and reports partial failures. */
export const useFileCopy = (): UseFileCopyResult => {
  const store = useStore();
  const setReloadRevision = useSetAtom(reloadRevisionAtom);
  const addNotification = useSetAtom(addNotificationAtom);
  const showTransferIndicator = useFileTransferIndicator();

  const copyManyToDirectory = useCallback(
    async (files: FileItem[], destinationDirectoryPath: string) => {
      const lease = beginWorkspaceTransition(store, "Copying files…");
      if (!lease) {
        addNotification({
          id: crypto.randomUUID(),
          ...Notifications.FILE_COPY_FAILED(WORKSPACE_TRANSITION_MESSAGE),
          timestamp: Date.now(),
        });
        return;
      }
      const hideTransferIndicator = showTransferIndicator(
        Notifications.FILES_PASTING(files.length, basename(destinationDirectoryPath) || "workspace"),
      );
      try {
        await Promise.race([waitForWorkspaceActivity(), lease.cancellation]);
        if (lease.cancelled) return;
        const prepared = await saveDirtyFileBuffers(
          store,
          (path) => files.some((file) => isBufferAffectedByItem(path, file)),
          (path, content, version) => saveFile(path, content, version, lease),
        );
        if (!prepared.success || !lease.commit()) return;
        const result = await copyWorkspaceItems(
          files.map((file) => file.path),
          destinationDirectoryPath,
          lease,
        );

        if (result.copiedPaths.length) {
          setReloadRevision((revision) => revision + 1);
          addNotification({
            id: crypto.randomUUID(),
            ...Notifications.FILES_COPIED(result.copiedPaths.length),
            timestamp: Date.now(),
          });
        }

        if (result.errors.length) {
          addNotification({
            id: crypto.randomUUID(),
            ...Notifications.FILE_COPY_FAILED(summarizeErrors(result.errors)),
            timestamp: Date.now(),
          });
        }
      } catch (error) {
        addNotification({
          id: crypto.randomUUID(),
          ...Notifications.FILE_COPY_FAILED(error instanceof Error ? error.message : String(error)),
          timestamp: Date.now(),
        });
      } finally {
        lease.release();
        hideTransferIndicator();
      }
    },
    [addNotification, setReloadRevision, showTransferIndicator, store],
  );

  return { copyManyToDirectory };
};

/**
 * Adds/removes file bookmarks in storage and mirrors the bookmark atom state.
 */
export const useManageFileBookmark = (): UseManageFileBookmarkResult => {
  const store = useStore();

  const updateBookmarks = async (files: FileItem[], operation: "add" | "remove") => {
    const candidates = new Map<string, FileItem>();
    for (const file of files) {
      if (!file.isDirectory) candidates.set(file.path, file);
    }
    if (candidates.size === 0) return;

    const current = store.get(bookmarksAtom);
    if (operation === "add") {
      for (const bookmark of current) candidates.delete(bookmark.path);
      if (candidates.size === 0) return;
    }
    const next =
      operation === "add"
        ? [...current, ...candidates.values()]
        : current.filter((bookmark) => !candidates.has(bookmark.path));
    if (next.length === current.length) return;

    await saveBookmarks(next);
    store.set(bookmarksAtom, next);
  };

  const addBookmarks = (files: FileItem[]) => updateBookmarks(files, "add");
  const removeBookmarks = (files: FileItem[]) => updateBookmarks(files, "remove");
  const addBookmark = (file: FileItem) => addBookmarks([file]);
  const removeBookmark = (file: FileItem) => removeBookmarks([file]);

  return { addBookmark, removeBookmark, addBookmarks, removeBookmarks };
};
