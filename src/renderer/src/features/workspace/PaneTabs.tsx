import { IconCheck, IconChevron, IconClockArrow, IconFileText, IconX } from "@pierre/icons";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, DragEvent, ReactNode } from "react";
import { createPortal } from "react-dom";

import { Button } from "@renderer/shared/ui/button";
import { useFileOpen } from "@renderer/features/files/fileActions";
import { fileTreeAtom, workspaceFilesAtom } from "@renderer/store/fileExplorerStore";
import { getPdfNotesGroups } from "@shared/explorer-pdf-notes";
import { isMarkdownFile } from "@shared/mime-types";
import { isPathWithinBase } from "@shared/pathUtils";
import type { FileItem } from "@shared/file-item";
import { getFileGlyph } from "@renderer/shared/icons/FileGlyphs";
import { useFileSavePresentation } from "@renderer/features/files/FileSaveStatus";
import type { ContextMenuEntry } from "@renderer/shared/contextMenu";
import { VerticalInsertionLine } from "@renderer/shared/dnd/DropIndicator";
import { getHorizontalInsertIndex } from "@renderer/shared/dnd/geometry";
import { useAppDropZone } from "@renderer/shared/dnd/useAppDropZone";
import { useAppDraggable } from "@renderer/shared/dnd/useAppDraggable";
import type { WorkspacePaneState } from "@renderer/store/editorPaneStore";
import { pdfTabPreviewAtom, type WorkspaceTabState } from "@renderer/store/editorTabStore";
import { openContextMenuAtom } from "@renderer/store/contextMenuStore";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import {
  getWorkspaceFilePath,
  isCalendarWorkspaceItem,
  isFileWorkspaceItem,
  type WorkspaceItem,
} from "@shared/workspace";

import type { WorkspaceItemResolver } from "./workspaceItemOperations";
import {
  getWorkspaceItemTitle,
  getWorkspaceItemView,
  type WorkspaceItemView,
  type WorkspaceItemViewMap,
} from "./workspaceItemView";
import { isAppWorkspaceItem } from "@shared/workspace";

interface PaneTabsProps {
  activateTab: (paneId: string, tabId: string) => void;
  closeTab: (paneId: string, tabId: string) => void;
  closeOtherTabs: (paneId: string, keepTabId: string) => void;
  canReopenClosedTab: boolean;
  isActive: boolean;
  movePane: (paneId: string, direction: "left" | "right") => boolean;
  moveTab: (sourcePaneId: string, targetPaneId: string, tabId: string, targetIndex?: number) => void;
  moveTabToNewPane: (sourcePaneId: string, targetPaneId: string, tabId: string, side: "left" | "right") => boolean;
  tabBarEndContent?: ReactNode;
  tabBarStartContent?: ReactNode;
  onPaneDragOver: (event: DragEvent<HTMLElement>) => void;
  onPaneDrop: (event: DragEvent<HTMLElement>, paneId: string, targetIndex?: number) => void;
  onTabDragStart: (event: DragEvent<HTMLElement>, paneId: string, tabId: string) => void;
  openWorkspaceItemsByKey: Record<string, WorkspaceItem>;
  pane: WorkspacePaneState;
  panes: WorkspacePaneState[];
  reopenLastClosedTab: () => void;
  resolveWorkspaceItem: WorkspaceItemResolver;
  tabsById: Record<string, WorkspaceTabState>;
  views: WorkspaceItemViewMap;
}

interface PaneTabProps {
  activateTab: (paneId: string, tabId: string) => void;
  closeTab: (paneId: string, tabId: string) => void;
  menuEntries: ContextMenuEntry[];
  dragInsertIndex: number | null;
  freezeTabWidths: (target: HTMLElement, pointer: { x: number; y: number }) => void;
  index: number;
  isActive: boolean;
  item: WorkspaceItem | null;
  onTabDragStart: (event: DragEvent<HTMLElement>, paneId: string, tabId: string) => void;
  paneId: string;
  pathContext?: string;
  parentPdf?: FileItem;
  openParentPdf: (pdf: FileItem) => void;
  pinnedApp?: boolean;
  showEndMarker: boolean;
  tabCount: number;
  tabId: string;
  title: string;
  view: WorkspaceItemView | null;
}

const PaneTab = ({
  activateTab,
  closeTab,
  menuEntries,
  dragInsertIndex,
  freezeTabWidths,
  index,
  isActive,
  item,
  onTabDragStart,
  paneId,
  pathContext,
  parentPdf,
  openParentPdf,
  pinnedApp = false,
  showEndMarker,
  tabCount,
  tabId,
  title,
  view,
}: PaneTabProps) => {
  const [preview, setPreview] = useAtom(pdfTabPreviewAtom);
  const previewOpen = Boolean(parentPdf && preview?.tabId === tabId && preview.path === parentPdf.path);
  const [previewVisible, setPreviewVisible] = useState(false);
  useLayoutEffect(() => {
    if (previewOpen) setPreviewVisible(true);
    else if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) setPreviewVisible(false);
  }, [previewOpen]);
  const previewBackground = isActive ? "var(--surface-1)" : "var(--surface-2)";
  const [overlayStyle, setOverlayStyle] = useState<CSSProperties>({ position: "fixed", top: 0, left: 0, width: 0 });
  const tabLabelRef = useRef<HTMLButtonElement>(null);
  const parentButtonRef = useRef<HTMLButtonElement>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPreviewTimer = () => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
  };
  const revealParent = () => {
    cancelPreviewTimer();
    if (parentPdf && !document.documentElement.hasAttribute("data-app-drag-kind")) {
      setPreview({ tabId, path: parentPdf.path });
    }
  };
  const hideParent = () => {
    cancelPreviewTimer();
    setPreview((current) => (current?.tabId === tabId ? null : current));
  };
  const leavePreview = () => {
    cancelPreviewTimer();
    previewTimer.current = setTimeout(hideParent, 60);
  };
  useEffect(
    () => () => {
      if (previewTimer.current) clearTimeout(previewTimer.current);
      setPreview((current) => (current?.tabId === tabId ? null : current));
    },
    [tabId, parentPdf?.path, setPreview],
  );
  useEffect(() => {
    if (!previewOpen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      tabLabelRef.current?.focus();
      setPreview((current) => (current?.tabId === tabId ? null : current));
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [previewOpen, tabId, setPreview]);
  useLayoutEffect(() => {
    if (!previewOpen || !tabLabelRef.current) return;
    const label = tabLabelRef.current;
    const tab = label.closest<HTMLElement>(".pane-tab")!;
    const position = () => {
      const rect = tab.getBoundingClientRect();
      setOverlayStyle({
        position: "fixed",
        top: rect.top,
        left: rect.left,
        width: rect.width,
        "--pdf-preview-background": previewBackground,
        font: getComputedStyle(label).font,
        "--pane-tab-height": `${label.getBoundingClientRect().height}px`,
      } as CSSProperties);
    };
    const dismiss = () => setPreview((current) => (current?.tabId === tabId ? null : current));
    position();
    window.addEventListener("resize", position);
    document.addEventListener("scroll", dismiss, true);
    return () => {
      window.removeEventListener("resize", position);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [previewOpen, previewBackground, tabId, setPreview]);
  const openContextMenu = useSetAtom(openContextMenuAtom);
  const savePresentation = useFileSavePresentation(isCalendarWorkspaceItem(item) ? null : getWorkspaceFilePath(item));
  const TabIcon = item ? view?.getTabIcon?.(item) : null;
  const descriptiveTitle = pathContext ? `${title} — ${pathContext}` : title;
  const showBeforeSeparator = index > 0;
  const dragProps = useAppDraggable<HTMLButtonElement>({
    entity: { kind: "workspace-tab", id: tabId, sourcePaneId: paneId },
    preview: {
      icon: item ? view?.getDragIcon?.(item) : undefined,
      text: title,
    },
    onDragStart: (event) => onTabDragStart(event, paneId, tabId),
  });

  return (
    <div
      onMouseEnter={() => {
        cancelPreviewTimer();
        if (parentPdf) previewTimer.current = setTimeout(revealParent, 50);
      }}
      onMouseLeave={leavePreview}
      onFocus={revealParent}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) leavePreview();
      }}
      onDragStartCapture={hideParent}
      data-pdf-expanded={previewOpen || undefined}
      style={previewVisible ? { backgroundColor: previewBackground } : undefined}
      className={`pane-tab${parentPdf ? " pane-tab-pdf-note" : ""}${pinnedApp ? " pane-tab-app" : ""} ${isActive ? "pane-tab-active" : ""}`}
      onContextMenu={(event) => {
        event.preventDefault();
        openContextMenu({
          key: `workspace-tab:${paneId}:${tabId}`,
          anchor: event.currentTarget,
          position: { x: event.clientX, y: event.clientY },
          entries: menuEntries,
        });
      }}
      data-tab-id={tabId}
      data-tab-index={index}
    >
      <div className="pane-tab-main">
        {!pinnedApp ? (
          <>
            <span
              className={`pane-tab-separator pane-tab-separator-before ${
                showBeforeSeparator ? "" : "pane-tab-separator-hidden"
              }`}
              aria-hidden="true"
            />
            <VerticalInsertionLine side="before" active={dragInsertIndex === index} />
            {showEndMarker ? <VerticalInsertionLine side="after" active={dragInsertIndex === tabCount} /> : null}
          </>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          type="button"
          ref={tabLabelRef}
          className="pane-tab-label"
          aria-keyshortcuts={parentPdf ? "ArrowDown" : undefined}
          aria-description={parentPdf ? "Press ArrowDown to focus the parent PDF" : undefined}
          onKeyDown={(event) => {
            if (parentPdf && event.key === "ArrowDown") {
              event.preventDefault();
              revealParent();
              requestAnimationFrame(() => parentButtonRef.current?.focus());
            }
          }}
          {...(!pinnedApp ? { "data-app-drag-handle": true, ...dragProps } : {})}
          title={
            pinnedApp
              ? `${title}${savePresentation ? ` — ${savePresentation.label}` : ""}`
              : `${descriptiveTitle}${savePresentation ? ` — ${savePresentation.label}` : ""} — drag to reorder or move`
          }
          aria-label={`${descriptiveTitle}${parentPdf ? `, note in ${parentPdf.filename}` : ""}${savePresentation ? `, ${savePresentation.label}` : ""}`}
          aria-selected={isActive}
          role="tab"
          tabIndex={isActive ? 0 : -1}
          onPointerDown={(event) => {
            if (event.button > 0) return;
            activateTab(paneId, tabId);
          }}
          onClick={(event) => {
            if (event.detail === 0) activateTab(paneId, tabId);
          }}
          onMouseUp={(event) => {
            if (event.button !== 1) return;
            event.preventDefault();
            if (!pinnedApp)
              freezeTabWidths(event.currentTarget, {
                x: event.clientX,
                y: event.clientY,
              });
            closeTab(paneId, tabId);
          }}
        >
          <span className="pane-title-with-icon">
            {TabIcon ? <TabIcon size={pinnedApp ? 16 : 14} /> : null}
            {!pinnedApp ? <span className="pane-tab-title">{title}</span> : null}
            {parentPdf ? (
              <span className="pane-tab-pdf-badge" aria-hidden="true">
                PDF
              </span>
            ) : null}
            {savePresentation && savePresentation.phase !== "saved" ? (
              <span className="pane-tab-save-indicator" data-save-phase={savePresentation.phase} aria-hidden="true" />
            ) : null}
          </span>
        </Button>
        {!pinnedApp ? (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            className="pane-tab-close"
            onClick={(event) => {
              event.stopPropagation();
              freezeTabWidths(event.currentTarget, {
                x: event.clientX,
                y: event.clientY,
              });
              closeTab(paneId, tabId);
            }}
            aria-label={`Close ${descriptiveTitle}`}
          >
            <IconX size={14} />
          </Button>
        ) : null}
      </div>
      {parentPdf
        ? createPortal(
            <div
              className="pane-tab-pdf-preview"
              style={overlayStyle}
              data-expanded={previewOpen}
              onTransitionEnd={(event) => {
                if (
                  event.target === event.currentTarget &&
                  event.propertyName === "grid-template-rows" &&
                  !previewOpen
                ) {
                  setPreviewVisible(false);
                }
              }}
              role="group"
              aria-label="Parent PDF"
              aria-hidden={!previewOpen}
              inert={!previewOpen}
              onMouseEnter={cancelPreviewTimer}
              onMouseLeave={leavePreview}
              onFocus={revealParent}
            >
              <div className="pane-tab-pdf-clip">
                <Button
                  variant="ghost"
                  size="sm"
                  type="button"
                  ref={parentButtonRef}
                  className="pane-tab-label pane-tab-pdf-parent"
                  title={parentPdf.relativePath || parentPdf.path}
                  aria-label={`Open parent PDF ${parentPdf.filename}`}
                  onClick={() => {
                    hideParent();
                    openParentPdf(parentPdf);
                  }}
                >
                  <span className="pane-title-with-icon">
                    {getFileGlyph(parentPdf.path)}
                    <span className="pane-tab-title">{parentPdf.filename}</span>
                  </span>
                </Button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
};

/** Renders a pane's tab bar and manages its local insertion and close-button layout state. */
export const PaneTabs = ({
  activateTab,
  closeTab,
  closeOtherTabs,
  canReopenClosedTab,
  isActive,
  onTabDragStart,
  openWorkspaceItemsByKey,
  pane,
  panes,
  reopenLastClosedTab,
  onPaneDragOver,
  onPaneDrop,
  resolveWorkspaceItem,
  tabBarEndContent,
  tabBarStartContent,
  tabsById,
  views,
}: PaneTabsProps) => {
  const fileTree = useAtomValue(fileTreeAtom);
  const workspaceFiles = useAtomValue(workspaceFilesAtom);
  const { open } = useFileOpen();
  const pdfGroups = useMemo(
    () => getPdfNotesGroups(fileTree).sort((a, b) => b.notesDirectoryPath.length - a.notesDirectoryPath.length),
    [fileTree],
  );
  const openParentPdf = (pdf: FileItem) => {
    for (const candidate of panes) {
      const tabId = candidate.tabs.find((id) => {
        const key = tabsById[id]?.currentResourceKey;
        return key && getWorkspaceFilePath(resolveWorkspaceItem(key, openWorkspaceItemsByKey)) === pdf.path;
      });
      if (tabId) {
        activateTab(candidate.id, tabId);
        return;
      }
    }
    void open(pdf, { paneId: pane.id, openInNewTab: true });
  };
  const [frozenTabWidth, setFrozenTabWidth] = useState<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);

  const clearFreeze = () => {
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    setFrozenTabWidth(null);
  };
  const pointerIsOverTab = (x: number, y: number) => {
    const element = document.elementFromPoint(x, y);
    return Boolean(
      rowRef.current && element instanceof Element && rowRef.current.contains(element) && element.closest(".pane-tab"),
    );
  };
  const freezeTabWidths = (target: HTMLElement, pointer: { x: number; y: number }) => {
    const width = Math.round(target.closest<HTMLElement>(".pane-tab")?.getBoundingClientRect().width ?? 0);
    if (width > 0) setFrozenTabWidth(width);
    if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      if (!pointerIsOverTab(pointer.x, pointer.y)) clearFreeze();
    });
  };

  useEffect(
    () => () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const revealActiveTab = () =>
      row.querySelector<HTMLElement>(".pane-tab-active")?.scrollIntoView?.({
        block: "nearest",
        inline: "nearest",
      });
    revealActiveTab();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(revealActiveTab);
    observer.observe(row);
    return () => observer.disconnect();
  }, [pane.activeTabId, pane.tabs.length]);

  const paneIndex = panes.findIndex((candidate) => candidate.id === pane.id);
  const entriesForTab = (tabId: string, item: WorkspaceItem | null, view: WorkspaceItemView | null) => {
    const entries: ContextMenuEntry[] = [
      {
        kind: "action",
        id: "close-tab",
        label: "Close tab",
        icon: IconX,
        onSelect: () => closeTab(pane.id, tabId),
      },
    ];
    const itemEntries =
      item && view?.getTabMenuEntries
        ? view
            .getTabMenuEntries(item, { paneId: pane.id, tabId })
            .filter((entry) => entry.kind === "action" && entry.icon)
        : [];
    return itemEntries.length ? [...entries, { kind: "separator" as const }, ...itemEntries] : entries;
  };
  const resolvedTabs = pane.tabs.flatMap((tabId, index) => {
    const workspaceItemKey = tabsById[tabId]?.currentResourceKey;
    if (!workspaceItemKey) return [];
    const item = resolveWorkspaceItem(workspaceItemKey, openWorkspaceItemsByKey);
    const view = getWorkspaceItemView(views, item);
    return [
      {
        index,
        item,
        tabId,
        title: getWorkspaceItemTitle(views, item, workspaceItemKey),
        view,
      },
    ];
  });
  const titleCounts = new Map<string, number>();
  for (const { title } of resolvedTabs) titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
  const getPathContext = (item: WorkspaceItem | null, title: string) =>
    (titleCounts.get(title) ?? 0) > 1 && isFileWorkspaceItem(item)
      ? item.file.relativePath || item.file.path
      : undefined;
  const pinnedAppTabs = resolvedTabs.filter(({ item }) => isAppWorkspaceItem(item));
  const documentTabs = resolvedTabs.filter(({ item }) => !isAppWorkspaceItem(item));
  const tabZone = useAppDropZone<HTMLDivElement, number>({
    accepts: (entity) => entity.kind === "workspace-tab",
    resolve: (event) => {
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>(".pane-tab")];
      const localIndex = getHorizontalInsertIndex(items, event.clientX);
      const index = documentTabs[localIndex]?.index ?? pane.tabs.length;
      return {
        key: `workspace-tab:${pane.id}:${index}`,
        valid: true,
        label: `pane tab position ${index + 1}`,
        operation: index,
      };
    },
    onHover: onPaneDragOver,
    onDrop: (event, index) => onPaneDrop(event, pane.id, index),
  });
  const renderTab = ({ index, item, tabId, title, view }: (typeof resolvedTabs)[number], pinnedApp = false) => (
    <PaneTab
      key={tabId}
      activateTab={activateTab}
      closeTab={closeTab}
      menuEntries={entriesForTab(tabId, item, view)}
      dragInsertIndex={tabZone.intent}
      freezeTabWidths={freezeTabWidths}
      index={index}
      isActive={pane.activeTabId === tabId}
      item={item}
      onTabDragStart={onTabDragStart}
      paneId={pane.id}
      pathContext={getPathContext(item, title)}
      parentPdf={
        isFileWorkspaceItem(item) && isMarkdownFile(item.file.mimeType, item.file.path)
          ? workspaceFiles.find(
              (file) =>
                file.path ===
                pdfGroups.find((group) => isPathWithinBase(item.file.path, group.notesDirectoryPath))?.pdfPath,
            )
          : undefined
      }
      openParentPdf={openParentPdf}
      pinnedApp={pinnedApp}
      showEndMarker={!pinnedApp && documentTabs[documentTabs.length - 1]?.tabId === tabId}
      tabCount={pane.tabs.length}
      tabId={tabId}
      title={title}
      view={view}
    />
  );

  return (
    <div
      className={`pane-tabs-group ${isActive ? "pane-tabs-group-active" : ""}`}
      onDragOver={onPaneDragOver}
      onDrop={(event) => {
        onPaneDrop(event, pane.id);
      }}
    >
      {tabBarStartContent ? <div className="pane-tabs-start">{tabBarStartContent}</div> : null}
      <div role="tablist" aria-label={`Pane ${paneIndex + 1} tabs`} className="pane-tabs-tablist">
        {pinnedAppTabs.length ? (
          <div className="pane-tabs-apps">{pinnedAppTabs.map((tab) => renderTab(tab, true))}</div>
        ) : null}
        <div
          ref={rowRef}
          className={`pane-tabs-row ${frozenTabWidth ? "pane-tabs-row-freeze" : ""}`}
          style={
            frozenTabWidth
              ? ({
                  "--pane-tab-frozen-width": `${frozenTabWidth}px`,
                } as CSSProperties)
              : undefined
          }
          {...tabZone.handlers}
          onBlur={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && event.currentTarget.contains(next)) return;
            clearFreeze();
          }}
          onMouseMove={(event) => {
            if (frozenTabWidth && !pointerIsOverTab(event.clientX, event.clientY)) clearFreeze();
          }}
          onMouseLeave={() => {
            tabZone.clearHover();
            clearFreeze();
          }}
          onWheel={(event) => {
            if (event.currentTarget.scrollWidth <= event.currentTarget.clientWidth) return;
            if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
            event.preventDefault();
            event.currentTarget.scrollLeft += event.deltaY;
          }}
        >
          {pane.tabs.length === 0 ? <div className="pane-empty-tabs">No open tabs</div> : null}
          {documentTabs.length === 0 ? (
            <VerticalInsertionLine side="before" active={tabZone.intent === pane.tabs.length} />
          ) : null}
          {documentTabs.map((tab) => renderTab(tab))}
        </div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="pane-tabs-overflow"
            aria-label="Show all tabs and tab actions"
            title="All tabs"
          >
            <IconChevron data-icon="inline-start" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64 max-w-[calc(100vw-1rem)]">
          <DropdownMenuLabel>Open tabs</DropdownMenuLabel>
          <DropdownMenuGroup>
            {pane.tabs.map((tabId) => {
              const key = tabsById[tabId]?.currentResourceKey;
              const item = key ? resolveWorkspaceItem(key, openWorkspaceItemsByKey) : null;
              const title = getWorkspaceItemTitle(views, item, key);
              const pathContext = getPathContext(item, title);
              const view = getWorkspaceItemView(views, item);
              const TabIcon = item ? view?.getTabIcon?.(item) : null;
              return (
                <DropdownMenuItem
                  key={tabId}

                  aria-current={pane.activeTabId === tabId ? "page" : undefined}
                  onSelect={() => activateTab(pane.id, tabId)}
                >
                  <span
                    className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
                    aria-hidden="true"
                  >
                    {TabIcon ? (
                      <TabIcon size={16} />
                    ) : isFileWorkspaceItem(item) ? (
                      getFileGlyph(item.file.path)
                    ) : (
                      <IconFileText size={16} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1" title={pathContext ?? title}>
                    <span className="block truncate">{title}</span>
                    {pathContext ? (
                      <span className="block truncate text-ui-meta text-muted-foreground">{pathContext}</span>
                    ) : null}
                  </span>
                  {pane.activeTabId === tabId ? (
                    <IconCheck size={14} className="text-muted-foreground" aria-hidden="true" />
                  ) : null}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem disabled={!canReopenClosedTab} onSelect={reopenLastClosedTab}>
              <IconClockArrow size={16} className="text-muted-foreground" aria-hidden="true" />
              Reopen closed tab
              <DropdownMenuShortcut aria-hidden="true">
                {window.config?.isMacOS ? "⌘⇧T" : "Ctrl+Shift+T"}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            {pane.activeTabId && pane.tabs.length > 1 ? (
              <DropdownMenuItem onSelect={() => closeOtherTabs(pane.id, pane.activeTabId!)}>
                <IconX size={16} className="text-muted-foreground" aria-hidden="true" />
                Close other tabs
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {tabBarEndContent ? <div className="pane-tabs-end">{tabBarEndContent}</div> : null}
    </div>
  );
};
