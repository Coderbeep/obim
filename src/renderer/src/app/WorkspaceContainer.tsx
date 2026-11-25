import { IconFilePlus, IconSearch, IconSidebar, IconSidebarOpen } from "@pierre/icons";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { useCallback, useMemo } from "react";

import { useInspectorSidebarControls } from "@renderer/app/AppSidebars";
import { getWorkspacePath } from "@renderer/config";
import { useDailyNoteDirectory } from "@renderer/features/daily-notes/useDailyNoteDirectory";
import { WorkspacePaneHeader } from "@renderer/features/workspace/WorkspacePaneHeader";
import { useFileCreate, useFileOpen } from "@renderer/features/files/fileActions";
import { useNoteTabMenu } from "@renderer/features/files/menus/useNoteTabMenu";
import { resolveWorkspaceItemFromState } from "@renderer/features/files/workspaceFileResolver";
import { WorkspacePaneGrid } from "@renderer/features/workspace/WorkspacePaneGrid";
import { usePaneWorkspace } from "@renderer/features/workspace/usePaneWorkspace";
import type { WorkspaceItemViewMap } from "@renderer/features/workspace/workspaceItemView";
import { Button } from "@renderer/shared/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@renderer/shared/ui/empty";
import { Kbd } from "@renderer/shared/ui/kbd";
import { fileTreeAtom, recentFilesAtom } from "@renderer/store/fileExplorerStore";
import { isVisibleAtom } from "@renderer/store/SearchWindowStore";
import { activateWorkspacePaneAtom } from "@renderer/store/workspaceActionStore";
import { currentWorkspaceItemAtom } from "@renderer/store/workspaceResourceStore";
import { isCalendarWorkspaceItem, isFileWorkspaceItem } from "@shared/workspace";
import { WORKSPACE_ITEM_KINDS } from "@shared/workspace";

import { createWorkspaceItemViews } from "./workspaceItemViews";
import { useSidebarPlacement } from "./sidebarPlacement";
import { useAppleRemindersSync } from "@renderer/features/reminders/useAppleRemindersSync";
import { useAgentTaskAccess } from "@renderer/features/task-board/useAgentTaskAccess";

const InspectorToggle = ({ side }: { side: "left" | "right" }) => {
  const { contentId, isSidebarCollapsed, toggleRef, toggleSidebar } = useInspectorSidebarControls();
  const currentItem = useAtomValue(currentWorkspaceItemAtom);
  if (isCalendarWorkspaceItem(currentItem)) return null;

  return (
    <Button
      ref={toggleRef}
      type="button"
      variant="ghost"
      size="icon-sm"
      className="motion-panel-toggle"
      data-workspace-global-control
      onClick={toggleSidebar}
      aria-controls={contentId}
      aria-expanded={!isSidebarCollapsed}
      aria-label={isSidebarCollapsed ? "Expand file inspector" : "Collapse file inspector"}
      title={isSidebarCollapsed ? "Expand inspector" : "Collapse inspector"}
    >
      <span className={side === "left" ? "inline-flex -scale-x-100" : "inline-flex"}>
        {isSidebarCollapsed ? <IconSidebarOpen size={16} /> : <IconSidebar size={16} />}
      </span>
    </Button>
  );
};

export const WorkspaceContainer = () => {
  useAppleRemindersSync();
  useAgentTaskAccess();
  // Keep the directory available across editor remounts when switching days.
  useDailyNoteDirectory();
  const store = useStore();
  const workspacePath = getWorkspacePath();
  const sidebarPlacement = useSidebarPlacement();
  useAtomValue(fileTreeAtom);
  const recentFiles = useAtomValue(recentFilesAtom);
  const setSearchVisible = useSetAtom(isVisibleAtom);
  const activatePane = useSetAtom(activateWorkspacePaneAtom);
  const { open, openLinkedFile, openWorkspaceItem } = useFileOpen();
  const { createNewFile } = useFileCreate();

  const resolveWorkspaceItem = useCallback(
    (workspaceItemKey: string, openItemsByKey: Parameters<typeof resolveWorkspaceItemFromState>[1]) =>
      resolveWorkspaceItemFromState(workspaceItemKey, openItemsByKey, store.get(fileTreeAtom), workspacePath),
    [store, workspacePath],
  );

  const baseViews = useMemo(
    () =>
      createWorkspaceItemViews({
        openWorkspaceItem,
        openLinkedFile: async (path, sourceFilePath) => {
          await openLinkedFile(path, sourceFilePath);
        },
        resolveWorkspaceItem,
      }),
    [openLinkedFile, openWorkspaceItem, resolveWorkspaceItem],
  );
  const workspace = usePaneWorkspace({ openDroppedFile: open, resolveWorkspaceItem, views: baseViews });
  const { getNoteTabMenuEntries } = useNoteTabMenu();
  const views = useMemo<WorkspaceItemViewMap>(
    () => ({
      ...baseViews,
      [WORKSPACE_ITEM_KINDS.file]: {
        ...baseViews[WORKSPACE_ITEM_KINDS.file],
        getTabMenuEntries: (item) => (isFileWorkspaceItem(item) ? getNoteTabMenuEntries(item.file) : []),
      },
    }),
    [baseViews, getNoteTabMenuEntries],
  );

  return (
    <WorkspacePaneGrid
      views={views}
      resolveWorkspaceItem={resolveWorkspaceItem}
      workspace={workspace}
      renderEmptyPaneContent={(paneId) => {
        const recent = recentFiles[0];
        return (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <IconFilePlus aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>Start writing</EmptyTitle>
              <EmptyDescription>Create a note, find an existing one, or drop a file into this pane.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    activatePane(paneId);
                    void createNewFile();
                  }}
                >
                  <IconFilePlus data-icon="inline-start" aria-hidden="true" />
                  New note
                  <Kbd>{window.config.isMacOS ? "⌘N" : "Ctrl+N"}</Kbd>
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setSearchVisible(true)}>
                  <IconSearch data-icon="inline-start" aria-hidden="true" />
                  Search files
                  <Kbd>{window.config.isMacOS ? "⌘P" : "Ctrl+P"}</Kbd>
                </Button>
              </div>
              {recent ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="max-w-full truncate"
                  onClick={() => void open(recent, { paneId, focusEditor: true })}
                  title={recent.relativePath}
                >
                  Reopen <span>{recent.filename}</span>
                </Button>
              ) : null}
            </EmptyContent>
          </Empty>
        );
      }}
      renderEmptyPaneHeader={(paneId) => (
        <WorkspacePaneHeader
          paneId={paneId}
          openWorkspaceItem={openWorkspaceItem}
          resolveWorkspaceItem={resolveWorkspaceItem}
          views={views}
        />
      )}
      tabBarEndContent={sidebarPlacement === "explorer-left" ? <InspectorToggle side="right" /> : undefined}
      tabBarStartContent={sidebarPlacement === "explorer-right" ? <InspectorToggle side="left" /> : undefined}
    />
  );
};
