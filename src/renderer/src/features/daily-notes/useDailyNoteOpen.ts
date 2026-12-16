import { useStore } from "jotai";
import { useCallback } from "react";

import { getDailyNoteCreationDirectory, getWorkspacePath } from "@renderer/config";
import { saveDirtyFileBuffers } from "@renderer/features/files/dirtyFileBuffers";
import { useFileCreate } from "@renderer/features/files/useFileCreate";
import { useFileOpen } from "@renderer/features/files/useFileOpen";
import { useFileRemove } from "@renderer/features/files/fileActions";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import { activePaneIdAtom, workspacePanesAtom } from "@renderer/store/editorPaneStore";
import { workspaceTabsByIdAtom } from "@renderer/store/editorTabStore";
import { workspaceFilesAtom } from "@renderer/store/fileExplorerStore";
import { activateWorkspaceTabAtom } from "@renderer/store/workspaceActionStore";
import { openWorkspaceItemsByKeyAtom } from "@renderer/store/workspaceResourceStore";
import { getWorkspaceTabBufferPaths } from "@renderer/store/workspaceBufferOwnership";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
} from "@renderer/store/workspaceTransitionStore";
import { joinFsPath } from "@shared/pathUtils";
import { createDailyNoteDayWorkspaceItem, createFileWorkspaceItemKey, isFileWorkspaceItem } from "@shared/workspace";

import { dailyNoteFilename, dailyNoteRelativePath } from "./dailyNotes";

export interface DailyNoteOpenOptions {
  paneId?: string;
  targetTabId?: string;
  openInNewTab?: boolean;
  /** Creation requires an explicit action; date navigation only opens the day. */
  createIfMissing?: boolean;
  /** Materialize an existing date view without adding another history entry. */
  skipHistoryPush?: boolean;
}

export const useDailyNoteOpen = () => {
  const store = useStore();
  const { createMarkdownFile } = useFileCreate();
  const { open, openWorkspaceItem } = useFileOpen();
  const { remove } = useFileRemove();

  return useCallback(
    async (date: Date, directory?: string, options?: DailyNoteOpenOptions): Promise<boolean> => {
      try {
        if (isWorkspaceTransitionActive()) return false;
        const workspacePath = getWorkspacePath();
        const generation = getWorkspaceTransitionGeneration();
        const navigateInTab = options?.openInNewTab === false || Boolean(options?.targetTabId);
        const paneId =
          options?.paneId ??
          (options?.targetTabId
            ? store.get(workspacePanesAtom).find((pane) => pane.tabs.includes(options.targetTabId!))?.id
            : undefined) ??
          store.get(activePaneIdAtom);
        const pane = store.get(workspacePanesAtom).find((candidate) => candidate.id === paneId);
        const tabId = options?.targetTabId ?? pane?.activeTabId ?? undefined;
        const sourceTab = tabId ? store.get(workspaceTabsByIdAtom)[tabId] : undefined;
        if (navigateInTab && (!tabId || !sourceTab || !pane?.tabs.includes(tabId))) return false;
        const requestIsCurrent = () =>
          !isWorkspaceTransitionActive() &&
          generation === getWorkspaceTransitionGeneration() &&
          workspacePath === getWorkspacePath() &&
          (!navigateInTab ||
            (tabId !== undefined &&
              store.get(workspaceTabsByIdAtom)[tabId] === sourceTab &&
              store
                .get(workspacePanesAtom)
                .some((candidate) => candidate.id === paneId && candidate.tabs.includes(tabId))));

        directory ??= await getDailyNoteCreationDirectory();
        if (!requestIsCurrent()) return false;
        if (navigateInTab && tabId) {
          const ownedPaths = new Set(getWorkspaceTabBufferPaths(store.get, tabId));
          const saved = await saveDirtyFileBuffers(store, (path) => ownedPaths.has(path));
          if (!saved.success || !requestIsCurrent()) return false;
        }
        const dateKey = dailyNoteFilename(date);
        const relativePath = dailyNoteRelativePath(date, directory);
        const absolutePath = joinFsPath(workspacePath, relativePath);
        const resourceKey = createFileWorkspaceItemKey(absolutePath);
        const existingTab = Object.values(store.get(workspaceTabsByIdAtom)).find(
          (tab) => tab.currentResourceKey === resourceKey,
        );
        const existingPane = existingTab
          ? store.get(workspacePanesAtom).find((pane) => pane.tabs.includes(existingTab.id))
          : null;
        if (!navigateInTab && existingTab && existingPane) {
          store.set(activateWorkspaceTabAtom, { paneId: existingPane.id, tabId: existingTab.id });
          return true;
        }

        const openOptions = navigateInTab
          ? {
              focusEditor: true,
              openInNewTab: false,
              paneId,
              targetTabId: tabId,
              ...(options?.skipHistoryPush ? { skipHistoryPush: true } : {}),
            }
          : { focusEditor: true, openInNewTab: true };

        const retainedItem = store.get(openWorkspaceItemsByKeyAtom)[resourceKey];
        const existing =
          store
            .get(workspaceFilesAtom)
            .find((file) => !file.isDirectory && file.relativePath.replaceAll("\\", "/") === relativePath) ??
          (isFileWorkspaceItem(retainedItem) ? retainedItem.file : undefined);
        if (existing) {
          return await open(existing, openOptions);
        }
        if (!options?.createIfMissing) {
          const day = createDailyNoteDayWorkspaceItem(relativePath);
          if (!day) throw new Error("The selected daily-note date is invalid.");
          if (!navigateInTab) {
            const dayTab = Object.values(store.get(workspaceTabsByIdAtom)).find(
              (tab) => tab.currentResourceKey === day.key,
            );
            const dayPane = dayTab
              ? store.get(workspacePanesAtom).find((candidate) => candidate.tabs.includes(dayTab.id))
              : undefined;
            if (dayTab && dayPane) {
              store.set(activateWorkspaceTabAtom, { paneId: dayPane.id, tabId: dayTab.id });
              return true;
            }
          }
          return await openWorkspaceItem(day, openOptions);
        }
        // The date appears in the app header, so the authored body starts empty.
        const created = await createMarkdownFile(joinFsPath(workspacePath, directory), dateKey, "", !navigateInTab, {
          openInNewTab: !navigateInTab,
        });
        if (created && workspacePath === getWorkspacePath() && generation === getWorkspaceTransitionGeneration()) {
          store.set(addNotificationAtom, {
            id: crypto.randomUUID(),
            level: NotificationLevel.INFO,
            title: "Daily note created",
            message: `Created ${created.relativePath}.`,
            path: created.path,
            action: {
              label: "Undo",
              onClick: async () => {
                await remove(created);
              },
            },
            timeout: 8000,
            timestamp: Date.now(),
          });
        }
        if (!created || !requestIsCurrent()) return false;
        return navigateInTab ? await open(created, openOptions) : true;
      } catch (error) {
        store.set(addNotificationAtom, {
          id: crypto.randomUUID(),
          level: NotificationLevel.ERROR,
          title: "Could not open daily note",
          message: error instanceof Error ? error.message : String(error),
          timestamp: Date.now(),
        });
        return false;
      }
    },
    [store, createMarkdownFile, open, openWorkspaceItem, remove],
  );
};
