import { IconGitBranch } from "@renderer/shared/icons/IconGitBranch";
import { IconCalendar } from "@renderer/shared/icons/IconCalendar";
import { IconTaskBoard } from "@renderer/shared/icons/IconTaskBoard";
import { IconFolders, IconSidebarLeft, IconSidebarLeftOpen } from "@pierre/icons";
import { useAtomValue } from "jotai";
import { ComponentProps, createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import type { CSSProperties, ReactNode, RefObject } from "react";

import { usePaneTabActivation } from "@renderer/features/workspace/usePaneWorkspace";
import { SourceControlView } from "@renderer/features/git/SourceControlView";
import { cn } from "@renderer/shared/classNames";
import { Button } from "@renderer/shared/ui/button";
import { Separator } from "@renderer/shared/ui/separator";
import { versionHistoryOpenRequestAtom } from "@renderer/store/appSessionStore";
import { currentWorkspaceItemAtom, openWorkspaceItemsByKeyAtom } from "@renderer/store/workspaceResourceStore";
import {
  createCalendarWorkspaceItem,
  createTaskBoardWorkspaceItem,
  isCalendarWorkspaceItem,
  isTaskBoardWorkspaceItem,
} from "@shared/workspace";

import { SidebarResizer } from "./SidebarResizer";
import { useFocusModeBar } from "./FocusModeChrome";
import { SettingsDialog } from "./SettingsDialog";
import { useSidebarPlacement } from "./sidebarPlacement";
import {
  EXPLORER_LAYOUT_STORAGE_KEY,
  INSPECTOR_LAYOUT_STORAGE_KEY,
  readSidebarLayoutPreference,
  RESET_LAYOUT_EVENT,
  writeSidebarLayoutPreference,
} from "./layoutPreferences";

const DEFAULT_EXPLORER_WIDTH = 300;
const DEFAULT_INSPECTOR_WIDTH = 320;
const COLLAPSE_SIDEBAR_THRESHOLD = 220;
const MAX_SIDEBAR_WIDTH = 520;
const INSPECTOR_AUTO_COLLAPSE_WIDTH = 960;

interface ResizableSidebar {
  collapseSidebar: () => void;
  contentId: string;
  expandSidebar: () => void;
  handleResizeEnd: (width: number) => void;
  handleResizeStart: () => void;
  handleWidthChange: (width: number) => void;
  isSidebarCollapsed: boolean;
  isSidebarResizing: boolean;
  resizeRef: RefObject<HTMLDivElement | null>;
  resetSidebar: () => void;
  toggleRef: RefObject<HTMLButtonElement | null>;
  toggleSidebar: () => void;
  visibleWidth: number;
  overlayWidth: number;
}

const clampWidth = (width: number) => Math.min(MAX_SIDEBAR_WIDTH, Math.max(0, width));

const useResizableSidebar = (defaultWidth: number, storageKey: string): ResizableSidebar => {
  const [initialPreference] = useState(() => readSidebarLayoutPreference(storageKey, defaultWidth, MAX_SIDEBAR_WIDTH));
  const [width, setWidth] = useState(initialPreference.width);
  const [lastExpandedWidth, setLastExpandedWidth] = useState(initialPreference.lastExpandedWidth);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(initialPreference.collapsed);
  const [isSidebarResizing, setIsSidebarResizing] = useState(false);
  const contentId = useId();
  const resizeRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const widthRef = useRef(width);

  useEffect(() => {
    widthRef.current = width;
    if (isSidebarResizing) return;
    writeSidebarLayoutPreference(storageKey, { collapsed: isSidebarCollapsed, lastExpandedWidth, width });
  }, [isSidebarCollapsed, isSidebarResizing, lastExpandedWidth, storageKey, width]);

  const collapseSidebar = useCallback(() => {
    if (resizeRef.current && resizeRef.current === document.activeElement) {
      toggleRef.current?.focus({ preventScroll: true });
    }
    if (widthRef.current > COLLAPSE_SIDEBAR_THRESHOLD) setLastExpandedWidth(widthRef.current);
    setIsSidebarCollapsed(true);
  }, []);

  const expandSidebar = useCallback(() => {
    setWidth(Math.min(MAX_SIDEBAR_WIDTH, Math.max(defaultWidth, lastExpandedWidth)));
    setIsSidebarCollapsed(false);
  }, [defaultWidth, lastExpandedWidth]);

  const toggleSidebar = useCallback(() => {
    if (isSidebarCollapsed) {
      expandSidebar();
    } else {
      collapseSidebar();
    }
  }, [collapseSidebar, expandSidebar, isSidebarCollapsed]);

  const handleWidthChange = useCallback((nextWidth: number) => {
    const clampedWidth = clampWidth(nextWidth);
    setWidth(clampedWidth);
    setIsSidebarCollapsed(clampedWidth === 0);

    if (clampedWidth > COLLAPSE_SIDEBAR_THRESHOLD) {
      setLastExpandedWidth(clampedWidth);
    }
  }, []);

  const handleResizeEnd = useCallback(
    (finalWidth: number) => {
      const clampedWidth = clampWidth(finalWidth);
      setIsSidebarResizing(false);
      setWidth(clampedWidth);

      if (clampedWidth <= COLLAPSE_SIDEBAR_THRESHOLD) {
        collapseSidebar();
        return;
      }

      setLastExpandedWidth(clampedWidth);
      setIsSidebarCollapsed(false);
    },
    [collapseSidebar],
  );

  const handleResizeStart = useCallback(() => setIsSidebarResizing(true), []);

  const resetSidebar = useCallback(() => {
    setWidth(defaultWidth);
    setLastExpandedWidth(defaultWidth);
    setIsSidebarCollapsed(false);
  }, [defaultWidth]);

  useEffect(() => {
    const reset = () => resetSidebar();
    window.addEventListener(RESET_LAYOUT_EVENT, reset);
    return () => window.removeEventListener(RESET_LAYOUT_EVENT, reset);
  }, [resetSidebar]);

  return {
    collapseSidebar,
    contentId,
    expandSidebar,
    handleResizeEnd,
    handleResizeStart,
    handleWidthChange,
    isSidebarCollapsed,
    isSidebarResizing,
    resizeRef,
    resetSidebar,
    toggleRef,
    toggleSidebar,
    visibleWidth: isSidebarCollapsed ? 0 : width,
    overlayWidth: isSidebarCollapsed ? lastExpandedWidth : width,
  };
};

type InspectorSidebarControls = Pick<
  ResizableSidebar,
  "contentId" | "isSidebarCollapsed" | "toggleRef" | "toggleSidebar"
>;

const InspectorSidebarContext = createContext<ResizableSidebar | null>(null);

export const useInspectorSidebarControls = (): InspectorSidebarControls => {
  const context = useContext(InspectorSidebarContext);
  if (!context) {
    throw new Error("useInspectorSidebarControls must be used within InspectorSidebarProvider");
  }

  return context;
};

export const LeftSidebar = ({ className, children, style, ...props }: ComponentProps<"div">) => {
  const { activateResource } = usePaneTabActivation();
  const sidebar = useResizableSidebar(DEFAULT_EXPLORER_WIDTH, EXPLORER_LAYOUT_STORAGE_KEY);
  const placement = useSidebarPlacement();
  const isExplorerOnRight = placement === "explorer-right";
  const { focused, revealed, close } = useFocusModeBar(isExplorerOnRight ? "right" : "left");
  const collapsed = sidebar.isSidebarCollapsed && !focused;
  const currentWorkspaceItem = useAtomValue(currentWorkspaceItemAtom);
  const openWorkspaceItemsByKey = useAtomValue(openWorkspaceItemsByKeyAtom);
  const taskBoardOpen = Object.values(openWorkspaceItemsByKey).some(isTaskBoardWorkspaceItem);
  const taskBoardActive = isTaskBoardWorkspaceItem(currentWorkspaceItem);
  const calendarOpen = Object.values(openWorkspaceItemsByKey).some(isCalendarWorkspaceItem);
  const calendarActive = isCalendarWorkspaceItem(currentWorkspaceItem);
  const versionHistoryOpenRequest = useAtomValue(versionHistoryOpenRequestAtom);
  const [activeView, setActiveView] = useState<"files" | "source-control">("files");
  const [sourceControlMounted, setSourceControlMounted] = useState(false);
  const handledVersionHistoryOpenRequest = useRef(versionHistoryOpenRequest);

  const showView = useCallback(
    (view: "files" | "source-control") => {
      if (view === "source-control") setSourceControlMounted(true);
      setActiveView(view);
      sidebar.expandSidebar();
    },
    [sidebar.expandSidebar],
  );

  useEffect(() => {
    if (versionHistoryOpenRequest === handledVersionHistoryOpenRequest.current) return;
    handledVersionHistoryOpenRequest.current = versionHistoryOpenRequest;
    showView("source-control");
  }, [showView, versionHistoryOpenRequest]);

  const activateTodoList = useCallback(() => {
    const resource = createTaskBoardWorkspaceItem();
    activateResource(resource.key, { item: resource });
  }, [activateResource]);

  const activateCalendar = useCallback(() => {
    const resource = createCalendarWorkspaceItem();
    activateResource(resource.key, { item: openWorkspaceItemsByKey[resource.key] ?? resource });
  }, [activateResource, openWorkspaceItemsByKey]);

  const shellStyle = {
    ...style,
    width: collapsed
      ? "var(--sidebar-action-rail-width)"
      : `calc(${focused ? sidebar.overlayWidth : sidebar.visibleWidth}px + var(--sidebar-action-rail-width))`,
  } satisfies CSSProperties;

  return (
    <div
      className={cn("sidebar-shell", className)}
      data-side={isExplorerOnRight ? "right" : "left"}
      style={shellStyle}
      {...props}
      data-focus-revealed={revealed || undefined}
      inert={focused && !revealed}
      aria-hidden={(focused && !revealed) || undefined}
    >
      <div className="sidebar-actions-pane bg-sidebar">
        <div className="sidebar-actions-group">
          <Button
            ref={sidebar.toggleRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className="motion-panel-toggle"
            onClick={focused ? close : sidebar.toggleSidebar}
            aria-controls={sidebar.contentId}
            aria-expanded={!collapsed}
            aria-label={
              focused ? "Close sidebar" : sidebar.isSidebarCollapsed ? "Expand left sidebar" : "Collapse left sidebar"
            }
            title={
              focused ? "Close sidebar" : sidebar.isSidebarCollapsed ? "Expand left sidebar" : "Collapse left sidebar"
            }
          >
            <span className={cn("inline-flex", isExplorerOnRight && "-scale-x-100")}>
              {collapsed ? <IconSidebarLeftOpen size={16} /> : <IconSidebarLeft size={16} />}
            </span>
          </Button>
          <Separator className="my-2" />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="sidebar-view-button"
            onClick={() => showView("files")}
            aria-label="Files"
            aria-pressed={activeView === "files"}
            title="Files sidebar"
          >
            <IconFolders size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="sidebar-view-button"
            onClick={() => showView("source-control")}
            aria-label="Version History"
            aria-pressed={activeView === "source-control"}
            title="Version History"
          >
            <IconGitBranch size={16} />
          </Button>
        </div>
        <div className="sidebar-actions-group sidebar-workspace-actions-group">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="sidebar-workspace-launcher"
            onClick={activateTodoList}
            aria-label={taskBoardOpen ? "Show Task Board in workspace" : "Open Task Board in workspace"}
            aria-current={taskBoardActive ? "page" : undefined}
            title={taskBoardOpen ? "Show Task Board in workspace" : "Open Task Board in workspace"}
          >
            <IconTaskBoard size={16} />
            {taskBoardOpen ? (
              <span className="sidebar-workspace-open-indicator" data-current={taskBoardActive} aria-hidden="true" />
            ) : null}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="sidebar-workspace-launcher"
            onClick={activateCalendar}
            aria-label={calendarOpen ? "Show Calendar in workspace" : "Open Calendar in workspace"}
            aria-current={calendarActive ? "page" : undefined}
            title={calendarOpen ? "Show Calendar in workspace" : "Open Calendar in workspace"}
          >
            <IconCalendar size={16} />
            {calendarOpen ? (
              <span className="sidebar-workspace-open-indicator" data-current={calendarActive} aria-hidden="true" />
            ) : null}
          </Button>
        </div>
        <div className="sidebar-actions-group mt-auto">
          <Separator className="my-2" />
          <SettingsDialog />
        </div>
      </div>
      <div
        id={sidebar.contentId}
        className={cn("sidebar-inner", collapsed && "sidebar-inner-collapsed")}
        aria-hidden={collapsed}
        inert={collapsed}
      >
        <div
          className="sidebar-view-content"
          aria-hidden={activeView !== "files"}
          hidden={activeView !== "files"}
          inert={activeView !== "files"}
        >
          {children}
        </div>
        {sourceControlMounted ? (
          <div
            className="sidebar-view-content"
            aria-hidden={activeView !== "source-control"}
            hidden={activeView !== "source-control"}
            inert={activeView !== "source-control"}
          >
            <SourceControlView />
          </div>
        ) : null}
      </div>
      {!focused && (!sidebar.isSidebarCollapsed || sidebar.isSidebarResizing) && (
        <SidebarResizer
          ref={sidebar.resizeRef}
          aria-controls={sidebar.contentId}
          aria-label="Resize left sidebar"
          edge={isExplorerOnRight ? "left" : "right"}
          width={sidebar.visibleWidth}
          maxWidth={MAX_SIDEBAR_WIDTH}
          onWidthChange={sidebar.handleWidthChange}
          onResizeStart={sidebar.handleResizeStart}
          onResizeEnd={sidebar.handleResizeEnd}
          onReset={sidebar.resetSidebar}
        />
      )}
    </div>
  );
};

export const InspectorSidebarProvider = ({ children }: { children: ReactNode }) => {
  const sidebar = useResizableSidebar(DEFAULT_INSPECTOR_WIDTH, INSPECTOR_LAYOUT_STORAGE_KEY);
  const autoCollapsedRef = useRef(false);
  const sidebarRef = useRef(sidebar);

  useEffect(() => {
    sidebarRef.current = sidebar;
  });

  useEffect(() => {
    let previousNarrow: boolean | undefined;
    const syncResponsiveState = () => {
      const isNarrow = window.innerWidth < INSPECTOR_AUTO_COLLAPSE_WIDTH;
      // Only react to crossing the breakpoint. Manual opening and dragging within
      // a narrow window must not trigger another automatic collapse.
      if (isNarrow === previousNarrow) return;
      previousNarrow = isNarrow;
      const current = sidebarRef.current;
      if (isNarrow && !current.isSidebarCollapsed) {
        autoCollapsedRef.current = true;
        current.collapseSidebar();
      } else if (!isNarrow && autoCollapsedRef.current) {
        autoCollapsedRef.current = false;
        current.expandSidebar();
      }
    };

    syncResponsiveState();
    window.addEventListener("resize", syncResponsiveState);
    return () => window.removeEventListener("resize", syncResponsiveState);
  }, []);

  return <InspectorSidebarContext.Provider value={sidebar}>{children}</InspectorSidebarContext.Provider>;
};

export const InspectorSidebar = ({ className, children, style, ...props }: ComponentProps<"aside">) => {
  const sidebar = useContext(InspectorSidebarContext);
  const placement = useSidebarPlacement();
  const currentWorkspaceItem = useAtomValue(currentWorkspaceItemAtom);
  const { focused, revealed } = useFocusModeBar(placement === "explorer-right" ? "left" : "right");
  if (!sidebar) {
    throw new Error("InspectorSidebar must be used within InspectorSidebarProvider");
  }
  // Calendar provides its own day sidebar; preserve the global inspector preference.
  if (isCalendarWorkspaceItem(currentWorkspaceItem)) return null;
  const collapsed = sidebar.isSidebarCollapsed && !focused;

  return (
    <aside
      className={cn("right-sidebar-shell", className)}
      data-collapsed={collapsed ? "true" : undefined}
      data-side={placement === "explorer-right" ? "left" : "right"}
      style={{ ...style, width: `${focused ? sidebar.overlayWidth : sidebar.visibleWidth}px` }}
      {...props}
      data-focus-revealed={revealed || undefined}
      inert={focused && !revealed}
      aria-hidden={(focused && !revealed) || undefined}
    >
      {!focused && (!sidebar.isSidebarCollapsed || sidebar.isSidebarResizing) && (
        <SidebarResizer
          ref={sidebar.resizeRef}
          aria-controls={sidebar.contentId}
          aria-label="Resize file inspector"
          edge={placement === "explorer-right" ? "right" : "left"}
          width={sidebar.visibleWidth}
          maxWidth={MAX_SIDEBAR_WIDTH}
          onWidthChange={sidebar.handleWidthChange}
          onResizeStart={sidebar.handleResizeStart}
          onResizeEnd={sidebar.handleResizeEnd}
          onReset={sidebar.resetSidebar}
        />
      )}
      <div
        id={sidebar.contentId}
        className={cn(
          "right-sidebar-inner flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-sidebar",
          collapsed && "right-sidebar-inner-collapsed",
        )}
        aria-hidden={collapsed}
        inert={collapsed}
      >
        {children}
      </div>
    </aside>
  );
};
