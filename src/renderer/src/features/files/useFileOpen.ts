import { pdfLinkTargetRequestAtom } from "@renderer/store/pdfLinkTargetStore";
import { getWorkspaceTabBufferPaths } from "@renderer/store/workspaceBufferOwnership";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
} from "@renderer/store/workspaceTransitionStore";
import { createFileWorkspaceItem, isFileWorkspaceItem, type WorkspaceItem } from "@shared/workspace";
import { readTextFile } from "./workspaceFileService";
import {
  activePaneIdAtom,
  editorFocusRequestAtom,
  editorHeadingRequestAtom,
  workspacePanesAtom,
  workspaceNavigationRevisionAtom,
} from "@renderer/store/editorPaneStore";
import { workspaceTabsByIdAtom } from "@renderer/store/editorTabStore";
import { fileBuffersByPathAtom, pdfLinkConflict } from "@renderer/store/fileBufferStore";
import { hydrateFileBufferAtom } from "@renderer/store/fileLifecycleStore";
import { addRecentFile, fileAccessesAtom, fileTreeAtom, recentFilesAtom } from "@renderer/store/fileExplorerStore";
import { activateWorkspaceTabAtom, openWorkspaceResourceAtom } from "@renderer/store/workspaceActionStore";
import { useStore } from "jotai";
import type { FileItem } from "@shared/file-item";
import type { WorkspaceTextFile } from "@shared/file-operations";
import { isLargeTextFile } from "@shared/large-files";
import { isEditableFile, isPdfFile } from "@shared/mime-types";
import { getWorkspacePath } from "@renderer/config";
import { resolveLinkedWorkspaceItem } from "./workspaceFileResolver";
import { addNotificationAtom } from "@renderer/store/NotificationsStore";
import type { OpenWorkspaceItem, OpenWorkspaceItemOptions } from "@renderer/features/workspace/workspaceItemOperations";
import { useCallback } from "react";
import { normalizeFileItemPath } from "@shared/pathUtils";
import { saveDirtyFileBuffers } from "./dirtyFileBuffers";
import { dispatchPdfDeepLink, pdfReaderId } from "@renderer/shared/pdfDeepLink";
import { openLinkedFile, resolveLinkedFileTarget } from "./linkedFileNavigation";
import { notifyFileOperationError } from "./fileOperationNotifications";

interface UseFileOpenResult {
  openWorkspaceItem: OpenWorkspaceItem;
  open: (file: FileItem, options?: OpenWorkspaceItemOptions) => Promise<boolean>;
  openLinkedFile: (path: string, sourceFilePath?: string) => Promise<boolean>;
}

let openRequestSequence = 0;
const pendingOpenRequestsByStore = new WeakMap<ReturnType<typeof useStore>, Map<string, number>>();

/**
 * Opens files in panes and keeps open-tab/editor/history state in sync.
 */
export const useFileOpen = (): UseFileOpenResult => {
  const store = useStore();

  const saveCurrentFile = useCallback(
    async (tabId: string | undefined) => {
      if (!tabId) return true;
      return (await saveDirtyFileBuffers(store, (path) => getWorkspaceTabBufferPaths(store.get, tabId).includes(path)))
        .success;
    },
    [store],
  );

  /**
   * Opens a workspace item in the requested pane/tab, optionally persisting the current file first.
   */
  const openWorkspaceItem = useCallback(
    async (item: WorkspaceItem, options?: OpenWorkspaceItemOptions) => {
      if (isWorkspaceTransitionActive()) return false;
      const {
        focusEditor = false,
        paneId,
        openInNewTab = false,
        targetTabId: requestedTabId,
        skipHistoryPush = false,
        historyDirection,
        skipSave = false,
      } = options ?? {};
      const workspacePath = getWorkspacePath();
      const workspaceGeneration = getWorkspaceTransitionGeneration();
      const targetPaneId =
        paneId ??
        (requestedTabId
          ? store.get(workspacePanesAtom).find((pane) => pane.tabs.includes(requestedTabId))?.id
          : undefined) ??
        store.get(activePaneIdAtom);
      const targetPane = store.get(workspacePanesAtom).find((pane) => pane.id === targetPaneId);
      if (!targetPane) return false;
      const targetTabId = requestedTabId ?? (openInNewTab ? undefined : (targetPane.activeTabId ?? undefined));
      const initialTab = targetTabId ? store.get(workspaceTabsByIdAtom)[targetTabId] : undefined;
      if (targetTabId && (!initialTab || !targetPane.tabs.includes(targetTabId))) return false;
      const isFileItem = isFileWorkspaceItem(item);
      const normalizedItem = isFileItem
        ? createFileWorkspaceItem(normalizeFileItemPath(item.file, item.file.path, getWorkspacePath()))
        : item;
      const filePath = isFileWorkspaceItem(normalizedItem) ? normalizedItem.file.path : "";
      const isText =
        isFileWorkspaceItem(normalizedItem) && isEditableFile(normalizedItem.file.mimeType, normalizedItem.file.path);
      const isLargeText = isFileWorkspaceItem(normalizedItem) && isLargeTextFile(normalizedItem.file);
      const shouldGuardOpenRequest = !openInNewTab || Boolean(targetTabId);
      const openRequestKey = targetTabId ?? `empty:${targetPaneId}`;
      const pendingOpenRequestByTarget = pendingOpenRequestsByStore.get(store) ?? new Map<string, number>();
      pendingOpenRequestsByStore.set(store, pendingOpenRequestByTarget);
      store.set(workspaceNavigationRevisionAtom, (revision) => revision + 1);
      const openRequestId = ++openRequestSequence;
      if (shouldGuardOpenRequest) pendingOpenRequestByTarget.set(openRequestKey, openRequestId);

      const isCurrentOpenRequest = () =>
        !isWorkspaceTransitionActive() &&
        getWorkspaceTransitionGeneration() === workspaceGeneration &&
        getWorkspacePath() === workspacePath &&
        store
          .get(workspacePanesAtom)
          .some((pane) => pane.id === targetPaneId && (!targetTabId || pane.tabs.includes(targetTabId))) &&
        (!targetTabId || store.get(workspaceTabsByIdAtom)[targetTabId] === initialTab) &&
        (!shouldGuardOpenRequest || pendingOpenRequestByTarget.get(openRequestKey) === openRequestId);
      const clearOpenRequest = () => {
        if (shouldGuardOpenRequest && pendingOpenRequestByTarget.get(openRequestKey) === openRequestId)
          pendingOpenRequestByTarget.delete(openRequestKey);
      };

      try {
        if (!skipSave) {
          const saved = await saveCurrentFile(targetTabId ?? targetPane.activeTabId ?? undefined);
          if (!saved) return false;
          if (!isCurrentOpenRequest()) return false;
        }

        let fileToHydrate: WorkspaceTextFile | null = null;
        if (isText && !isLargeText && filePath && !store.get(fileBuffersByPathAtom)[filePath]) {
          const openResult = await readTextFile(filePath);
          if (!isCurrentOpenRequest()) return false;
          if (!openResult.success) {
            console.error("Error opening resource:", openResult.error);
            notifyFileOperationError(store, "Could not open file", openResult.error, filePath);
            return false;
          }
          fileToHydrate = { content: openResult.content, version: openResult.version };
        }

        if (!isCurrentOpenRequest()) return false;

        if (filePath && fileToHydrate) {
          store.set(hydrateFileBufferAtom, filePath, fileToHydrate.content, fileToHydrate.version);
        }

        store.set(openWorkspaceResourceAtom, {
          item: normalizedItem,
          paneId: targetPaneId,
          openInNewTab: openInNewTab || !targetTabId,
          targetTabId,
          skipHistoryPush,
          historyDirection,
          activate:
            !targetTabId ||
            (store.get(activePaneIdAtom) === targetPaneId &&
              store.get(workspacePanesAtom).find((pane) => pane.id === targetPaneId)?.activeTabId === targetTabId),
        });

        if (isFileWorkspaceItem(normalizedItem)) {
          store.set(recentFilesAtom, (prev) => addRecentFile(prev, normalizedItem.file));
          store.set(fileAccessesAtom, (accesses) => ({ ...accesses, [normalizedItem.file.path]: Date.now() }));
        }

        if (focusEditor && isText && !isLargeText) {
          store.set(editorFocusRequestAtom, (request) => ({
            filePath,
            paneId: targetPaneId,
            revision: (request?.revision ?? 0) + 1,
          }));
        }

        return true;
      } catch (err) {
        console.error("Error opening resource:", err);
        notifyFileOperationError(
          store,
          "Could not open file",
          err instanceof Error ? err.message : String(err),
          filePath || undefined,
        );
        return false;
      } finally {
        clearOpenRequest();
      }
    },
    [saveCurrentFile, store],
  );

  // Convenience wrapper around openWorkspaceItem for opening FileItems directly.
  // Designed for file explorer callers.
  const open = useCallback(
    async (file: FileItem, options?: OpenWorkspaceItemOptions) => {
      if (file.isDirectory) return false;

      try {
        return await openWorkspaceItem(createFileWorkspaceItem(file), options);
      } catch (err) {
        console.error("Error opening file:", err);
        return false;
      }
    },
    [openWorkspaceItem],
  );

  const openLinkedResource = useCallback(
    (path: string, sourceFilePath?: string) => {
      if (isWorkspaceTransitionActive()) return Promise.resolve(false);
      const captured = sourceFilePath
        ? pdfLinkConflict(store.get(fileBuffersByPathAtom)[sourceFilePath], path)
        : undefined;
      const deepLink = captured
        ? null
        : resolveLinkedFileTarget(path, store.get(fileTreeAtom), sourceFilePath).deepLink;
      if (deepLink) {
        const item = resolveLinkedWorkspaceItem(path, store.get(fileTreeAtom), sourceFilePath);
        if (item && isFileWorkspaceItem(item) && isPdfFile(item.file.mimeType, item.file.path)) {
          const panes = store.get(workspacePanesAtom);
          const activePaneId = store.get(activePaneIdAtom) || panes[0]?.id;
          const tabs = store.get(workspaceTabsByIdAtom);
          // Prefer the active reader, then another tab in its pane, then stable pane/tab order.
          const orderedPanes = [
            ...panes.filter((pane) => pane.id === activePaneId),
            ...panes.filter((pane) => pane.id !== activePaneId),
          ];
          for (const pane of orderedPanes) {
            const orderedTabs = [
              ...(pane.activeTabId ? [pane.activeTabId] : []),
              ...pane.tabs.filter((id) => id !== pane.activeTabId),
            ];
            const tab = orderedTabs
              .map((id) => tabs[id])
              .find((candidate) => candidate?.currentResourceKey === item.key);
            if (!tab) continue;
            store.set(activateWorkspaceTabAtom, { paneId: pane.id, tabId: tab.id });
            dispatchPdfDeepLink({
              ...deepLink,
              path: item.file.path,
              readerId: pdfReaderId(pane.id, tab.currentResourceKey),
            });
            return Promise.resolve(true);
          }
          return openWorkspaceItem(item).then((opened) => {
            if (opened && activePaneId)
              dispatchPdfDeepLink({ ...deepLink, path: item.file.path, readerId: pdfReaderId(activePaneId, item.key) });
            return opened;
          });
        }
      }
      return openLinkedFile({
        path,
        sourceFilePath,
        fileTree: store.get(fileTreeAtom),
        pdfConflictCandidates: captured?.candidates,
        openResource: openWorkspaceItem,
        notify: (notification) => store.set(addNotificationAtom, notification),
        choosePdfTarget: (request) =>
          store.set(pdfLinkTargetRequestAtom, {
            ...request,
            open: (destination) => openLinkedResource(destination, sourceFilePath),
          }),
        requestHeading: (filePath, fragment) =>
          store.set(editorHeadingRequestAtom, {
            filePath,
            fragment,
            paneId: store.get(activePaneIdAtom) || store.get(workspacePanesAtom)[0]?.id || "",
            revision: Date.now(),
          }),
      });
    },
    [openWorkspaceItem, store],
  );

  return { openWorkspaceItem, open, openLinkedFile: openLinkedResource };
};
