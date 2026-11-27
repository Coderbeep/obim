import { useAtomValue, useSetAtom } from "jotai";
import { FocusModeToggle } from "@renderer/app/FocusModeControls";
import { HorizontalResizeDivider } from "@renderer/app/SidebarResizer";
import { focusModeLayoutAtom, focusModePaneIdAtom } from "@renderer/store/focusModeStore";
import { activateWorkspacePaneAtom } from "@renderer/store/workspaceActionStore";
import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { DragEvent, ReactNode, SyntheticEvent } from "react";

import { useAppDndActions } from "@renderer/shared/dnd/AppDndProvider";
import { useAppDropZone } from "@renderer/shared/dnd/useAppDropZone";
import { SplitDropIndicator } from "@renderer/shared/dnd/DropIndicator";
import type { WorkspacePaneState } from "@renderer/store/editorPaneStore";
import { getWorkspacePaneMoveBoundary, getWorkspacePaneMoveIndex } from "@renderer/store/workspaceTransitions";
import { FILE_DRAG_DATA_MIME } from "@shared/drag-data";

import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@renderer/shared/ui/empty";
import { cn } from "@renderer/shared/classNames";

import { PaneTabs } from "./PaneTabs";
import { WidgetVisibilityProvider } from "./WidgetVisibility";
import { getPaneSplitTarget, normalizePaneSize } from "./paneLayout";
import type { usePaneWorkspace } from "./usePaneWorkspace";
import type { WorkspaceItemResolver } from "./workspaceItemOperations";
import { getWorkspaceItemView, type WorkspaceItemViewMap } from "./workspaceItemView";

const MIN_PANE_WIDTH = 260;

interface WorkspaceSplitIntent {
  insertIndex: number;
  label: string;
  operation: "move-pane" | "split";
  side: "left" | "right";
  targetPaneId: string;
  valid: boolean;
}

interface WorkspaceSplitTargetProps {
  className: string;
  insertIndex: number;
  resolve: (event: DragEvent<HTMLDivElement>, insertIndex: number) => WorkspaceSplitIntent | null;
  onHover: (event: DragEvent<HTMLDivElement>) => void;
  onDrop: (event: DragEvent<HTMLDivElement>, intent: WorkspaceSplitIntent) => void;
}

/** Renders a permanent hit target centered on a workspace pane boundary. */
const WorkspaceSplitTarget = ({ className, insertIndex, resolve, onHover, onDrop }: WorkspaceSplitTargetProps) => {
  const zone = useAppDropZone<HTMLDivElement, WorkspaceSplitIntent>({
    domMarker: true,
    accepts: (entity) => entity.kind === "workspace-tab" || entity.kind === "explorer-item",
    resolve: (event) => {
      const intent = resolve(event, insertIndex);
      return intent
        ? {
            key: `workspace:${intent.operation}:${intent.targetPaneId}:${intent.side}`,
            valid: intent.valid,
            label: intent.label,
            operation: intent,
          }
        : null;
    },
    onHover,
    onDrop,
  });
  return (
    <div
      aria-hidden="true"
      className={cn("pane-workspace-split-target", className)}
      data-workspace-split-index={insertIndex}
      {...zone.handlers}
    >
      <SplitDropIndicator className="pane-workspace-split-indicator" orientation="vertical" />
    </div>
  );
};

interface WorkspacePaneProps {
  isActive: boolean;
  isFirst: boolean;
  isLast: boolean;
  isOnly: boolean;
  pane: WorkspacePaneState;
  renderEmptyPaneHeader?: (paneId: string) => ReactNode;
  renderEmptyPaneContent?: (paneId: string) => ReactNode;
  resolveWorkspaceItem: WorkspaceItemResolver;
  tabBarEndContent?: ReactNode;
  tabBarStartContent?: ReactNode;
  views: WorkspaceItemViewMap;
  workspace: ReturnType<typeof usePaneWorkspace>;
}

const WorkspacePane = ({
  isActive,
  isFirst,
  isLast,
  isOnly,
  pane,
  renderEmptyPaneHeader,
  renderEmptyPaneContent,
  resolveWorkspaceItem,
  tabBarEndContent,
  tabBarStartContent,
  views,
  workspace,
}: WorkspacePaneProps) => {
  const activatePane = useSetAtom(activateWorkspacePaneAtom);
  const focusPaneId = useAtomValue(focusModePaneIdAtom);
  const layout = useAtomValue(focusModeLayoutAtom);
  const singlePaneFocus = Boolean(focusPaneId && layout === "active-pane");
  const hidden = singlePaneFocus && focusPaneId !== pane.id;
  const {
    activateTab,
    canReopenClosedTab,
    closeOtherTabs,
    closeTab,
    movePane,
    moveTab,
    moveTabToNewPane,
    onPaneDragOver,
    onPaneDrop,
    onTabDragStart,
    openWorkspaceItemsByKey,
    panes,
    reopenLastClosedTab,
    tabsById,
  } = workspace;
  const activeItemKey = pane.activeTabId ? tabsById[pane.activeTabId]?.currentResourceKey : null;
  const item = activeItemKey ? resolveWorkspaceItem(activeItemKey, openWorkspaceItemsByKey) : null;
  const view = getWorkspaceItemView(views, item);
  const isEditorContent = Boolean(item && view?.isEditorContent?.(item));
  const managesOwnOverflow = Boolean(item && view?.managesOwnOverflow?.(item));
  const activateFromPaneControl = (event: SyntheticEvent) => {
    if (event.target instanceof Element && event.target.closest("[data-workspace-global-control]")) return;
    activatePane(pane.id);
  };
  const contentZone = useAppDropZone<HTMLDivElement, string>({
    accepts: (entity) => entity.kind === "workspace-tab" || entity.kind === "explorer-item",
    resolve: (event, entity) => {
      if (entity.kind === "explorer-item" && !event.dataTransfer.types.includes(FILE_DRAG_DATA_MIME)) return null;
      return { key: `workspace:pane:${pane.id}`, valid: true, label: "Open in this pane", operation: pane.id };
    },
    onHover: onPaneDragOver,
    onDrop: (event, paneId) => onPaneDrop(event, paneId),
  });

  return (
    <div
      onPointerDownCapture={activateFromPaneControl}
      onFocusCapture={activateFromPaneControl}
      className={cn("pane-column", isActive && "pane-column-active")}
      style={{ flex: `${isOnly ? 1 : normalizePaneSize(pane.size)} 1 0%` }}
      id={`workspace-pane-${pane.id}`}
      data-workspace-pane-id={pane.id}
      hidden={hidden}
      inert={hidden}
      aria-hidden={hidden || undefined}
    >
      <div
        className="pane-tabs-container"
        hidden={singlePaneFocus}
        inert={singlePaneFocus}
        aria-hidden={singlePaneFocus || undefined}
      >
        <PaneTabs
          pane={pane}
          isActive={isActive}
          tabsById={tabsById}
          openWorkspaceItemsByKey={openWorkspaceItemsByKey}
          activateTab={activateTab}
          canReopenClosedTab={canReopenClosedTab}
          closeOtherTabs={(paneId, tabId) => void closeOtherTabs(paneId, tabId)}
          closeTab={(paneId, tabId) => void closeTab(paneId, tabId)}
          movePane={movePane}
          moveTab={moveTab}
          moveTabToNewPane={moveTabToNewPane}
          panes={panes}
          reopenLastClosedTab={() => void reopenLastClosedTab()}
          onTabDragStart={onTabDragStart}
          onPaneDragOver={onPaneDragOver}
          onPaneDrop={onPaneDrop}
          resolveWorkspaceItem={resolveWorkspaceItem}
          views={views}
          tabBarEndContent={
            <>
              <span className="pane-tab-chrome" hidden={Boolean(focusPaneId)} inert={Boolean(focusPaneId)}>
                <FocusModeToggle paneId={pane.id} disabled={!item} />
                {isLast ? tabBarEndContent : undefined}
              </span>
            </>
          }
          tabBarStartContent={
            isFirst && tabBarStartContent ? (
              <span className="pane-tab-chrome" hidden={Boolean(focusPaneId)} inert={Boolean(focusPaneId)}>
                {tabBarStartContent}
              </span>
            ) : undefined
          }
        />
      </div>
      <section className={cn("pane-card", isActive && "pane-card-active")}>
        <div className="pane-navigation-header" hidden={Boolean(focusPaneId)} inert={Boolean(focusPaneId)}>
          {item && view?.renderHeader
            ? view.renderHeader(item, pane.id)
            : !item
              ? renderEmptyPaneHeader?.(pane.id)
              : null}
        </div>
        <div
          className="pane-card-body"
          data-pane-empty={pane.tabs.length === 0 ? "true" : undefined}
          {...contentZone.handlers}
        >
          <div
            tabIndex={-1}
            className={cn(
              "pane-card-content",
              isEditorContent && "pane-card-content-editor",
              managesOwnOverflow && "pane-card-content-managed-overflow",
            )}
          >
            {!item
              ? (renderEmptyPaneContent?.(pane.id) ?? (
                  <Empty className="h-full">
                    <EmptyHeader>
                      <EmptyTitle>No open note</EmptyTitle>
                      <EmptyDescription>Open a note to start editing in this pane.</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                ))
              : (
                <WidgetVisibilityProvider visible={!hidden}>
                  {view?.render(item, pane.id, pane.activeTabId ?? undefined)}
                </WidgetVisibilityProvider>
              )}
          </div>
        </div>
      </section>
    </div>
  );
};

interface WorkspacePaneGridProps {
  renderEmptyPaneContent?: (paneId: string) => ReactNode;
  renderEmptyPaneHeader?: (paneId: string) => ReactNode;
  resolveWorkspaceItem: WorkspaceItemResolver;
  tabBarEndContent?: ReactNode;
  tabBarStartContent?: ReactNode;
  views: WorkspaceItemViewMap;
  workspace: ReturnType<typeof usePaneWorkspace>;
}

/** Renders the workspace pane grid and coordinates resizing, splitting, and tab drag previews. */
export const WorkspacePaneGrid = ({
  renderEmptyPaneContent,
  renderEmptyPaneHeader,
  resolveWorkspaceItem,
  tabBarEndContent,
  tabBarStartContent,
  views,
  workspace,
}: WorkspacePaneGridProps) => {
  const { activePaneId, onPaneDragOver, onPaneSplitDrop, panes, resizePanePair } = workspace;
  const appDnd = useAppDndActions();
  const paneGridRef = useRef<HTMLDivElement | null>(null);
  const [availablePaneWidth, setAvailablePaneWidth] = useState(0);
  const totalSize = panes.reduce((sum, pane) => sum + normalizePaneSize(pane.size), 0);
  const pixelsPerSize = availablePaneWidth / totalSize || 1;

  const resolveSplitIntent = (event: DragEvent<HTMLElement>, insertIndex: number): WorkspaceSplitIntent | null => {
    const sourceEntity = appDnd.getActiveEntity();
    const isTab = sourceEntity?.kind === "workspace-tab";
    const isFile = sourceEntity?.kind === "explorer-item" && event.dataTransfer.types.includes(FILE_DRAG_DATA_MIME);
    if (!isTab && !isFile) return null;

    const target = getPaneSplitTarget(panes, insertIndex);
    if (!target) return null;
    const sourcePane =
      isTab && sourceEntity?.kind === "workspace-tab"
        ? panes.find((pane) => pane.id === sourceEntity.sourcePaneId)
        : null;
    const sourcePaneIndex = sourcePane ? panes.indexOf(sourcePane) : -1;
    const movingPane = Boolean(isTab && sourcePane?.tabs.length === 1);
    const moveIndex = movingPane ? getWorkspacePaneMoveIndex(panes, sourcePane!.id, insertIndex) : null;
    const moveBoundary = movingPane ? getWorkspacePaneMoveBoundary(panes, sourcePane!.id, insertIndex) : null;
    const operationTarget = moveBoundary === null ? target : (getPaneSplitTarget(panes, moveBoundary) ?? target);
    const canPlaceTab = !isTab || Boolean(sourcePane && (!movingPane || moveIndex !== sourcePaneIndex));
    const valid = canPlaceTab;
    const label = valid
      ? movingPane
        ? "Move pane here"
        : "Split into a new pane"
      : isTab && !sourcePane
        ? "Cannot identify the dragged tab"
        : movingPane
          ? "Pane is already at this position"
          : "Cannot create this split";
    return {
      insertIndex,
      label,
      operation: movingPane ? "move-pane" : "split",
      side: operationTarget.side,
      targetPaneId: operationTarget.paneId,
      valid,
    };
  };

  useLayoutEffect(() => {
    const grid = paneGridRef.current;
    if (!grid) return;
    const positionOuterTargets = () => {
      const bounds = grid.getBoundingClientRect();
      if (panes.length > 1) {
        const gutter = grid.querySelector<HTMLElement>(".pane-resize-divider")?.offsetWidth ?? 0;
        setAvailablePaneWidth(Math.max(0, grid.clientWidth - gutter * (panes.length - 1)));
      }
      const start = grid.querySelector<HTMLElement>(".pane-workspace-split-target-start");
      const end = grid.querySelector<HTMLElement>(".pane-workspace-split-target-end");
      if (start)
        Object.assign(start.style, { height: `${bounds.height}px`, left: `${bounds.left}px`, top: `${bounds.top}px` });
      if (end)
        Object.assign(end.style, { height: `${bounds.height}px`, left: `${bounds.right}px`, top: `${bounds.top}px` });
    };
    positionOuterTargets();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(positionOuterTargets);
    observer?.observe(grid);
    window.addEventListener("resize", positionOuterTargets);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", positionOuterTargets);
    };
  }, [panes.length]);

  const renderDivider = (pane: WorkspacePaneState, nextPane: WorkspacePaneState, index: number) => {
    const leftSize = normalizePaneSize(pane.size);
    const pairSize = leftSize + normalizePaneSize(nextPane.size);
    // Narrow pane pairs still need usable travel on either side of the midpoint.
    const minSize = Math.max(0.01, Math.min(MIN_PANE_WIDTH / pixelsPerSize, pairSize / 3));

    return (
      <div className="pane-resize-divider">
        <HorizontalResizeDivider
          className="pane-resize-handle"
          aria-label={`Resize workspace panes ${index + 1} and ${index + 2}`}
          aria-controls={`workspace-pane-${pane.id}`}
          width={leftSize * pixelsPerSize}
          minWidth={minSize * pixelsPerSize}
          maxWidth={(pairSize - minSize) * pixelsPerSize}
          onWidthChange={(width) => {
            const nextLeftSize = width / pixelsPerSize;
            resizePanePair(pane.id, nextPane.id, nextLeftSize, pairSize - nextLeftSize);
          }}
          onReset={() => resizePanePair(pane.id, nextPane.id, pairSize / 2, pairSize / 2)}
        />
        <WorkspaceSplitTarget
          className="pane-workspace-split-target-internal"
          insertIndex={index + 1}
          resolve={resolveSplitIntent}
          onHover={onPaneDragOver}
          onDrop={(event, intent) => void onPaneSplitDrop(event, intent.targetPaneId, intent.side)}
        />
      </div>
    );
  };

  return (
    <div className="pane-workspace" ref={paneGridRef}>
      <WorkspaceSplitTarget
        className="pane-workspace-split-target-edge pane-workspace-split-target-start"
        insertIndex={0}
        resolve={resolveSplitIntent}
        onHover={onPaneDragOver}
        onDrop={(event, intent) => void onPaneSplitDrop(event, intent.targetPaneId, intent.side)}
      />
      {panes.map((pane, index) => (
        <Fragment key={pane.id}>
          <WorkspacePane
            isActive={pane.id === activePaneId}
            isFirst={index === 0}
            isLast={index === panes.length - 1}
            isOnly={panes.length === 1}
            pane={pane}
            renderEmptyPaneContent={renderEmptyPaneContent}
            renderEmptyPaneHeader={renderEmptyPaneHeader}
            resolveWorkspaceItem={resolveWorkspaceItem}
            tabBarEndContent={tabBarEndContent}
            tabBarStartContent={tabBarStartContent}
            views={views}
            workspace={workspace}
          />
          {index < panes.length - 1 ? renderDivider(pane, panes[index + 1], index) : null}
        </Fragment>
      ))}
      <WorkspaceSplitTarget
        className="pane-workspace-split-target-edge pane-workspace-split-target-end"
        insertIndex={panes.length}
        resolve={resolveSplitIntent}
        onHover={onPaneDragOver}
        onDrop={(event, intent) => void onPaneSplitDrop(event, intent.targetPaneId, intent.side)}
      />
    </div>
  );
};
