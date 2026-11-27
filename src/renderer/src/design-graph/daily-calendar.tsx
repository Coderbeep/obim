import { IconCalendar, IconFileText, IconFolder, IconSearch } from "@pierre/icons";
import { createStore, Provider, useAtomValue } from "jotai";
import { Suspense, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import { createWorkspaceItemViews } from "@renderer/app/workspaceItemViews";
import { SidebarResizer } from "@renderer/app/SidebarResizer";
import { AppleCalendarSettings } from "@renderer/app/AppleCalendarSettings";
import "@renderer/app/SettingsDialog.css";
import { Dialog, DialogContent, DialogTitle } from "@renderer/shared/ui/dialog";
import { integrationsSettingsOpenRequestAtom } from "@renderer/store/appSessionStore";
import { DailyNotesCalendar } from "@renderer/features/daily-notes/DailyNotesCalendar";
import { useFileOpen } from "@renderer/features/files/fileActions";
import { activateWorkspaceTabAtom } from "@renderer/store/workspaceActionStore";
import { activePaneIdAtom, workspacePanesAtom } from "@renderer/store/editorPaneStore";
import { createEditorTab, workspaceTabsByIdAtom } from "@renderer/store/editorTabStore";
import { fileTreeAtom } from "@renderer/store/fileExplorerStore";
import { hydrateFileBufferAtom } from "@renderer/store/fileLifecycleStore";
import { openWorkspaceItemsByKeyAtom } from "@renderer/store/workspaceResourceStore";
import { FileGlyphSprite } from "@renderer/shared/icons/FileGlyphs";
import { IconTaskBoard } from "@renderer/shared/icons/IconTaskBoard";
import { Button } from "@renderer/shared/ui/button";
import type { FileItem, WorkspaceFileVersion } from "@shared/file-item";
import type { IndexedDocument } from "@shared/workspace-index";
import {
  createFileWorkspaceItem,
  resolveStoredWorkspaceItem,
} from "@shared/workspace";
import { ContextMenuHost } from "@renderer/features/context-menu/ContextMenuHost";
import { CalendarEventEditorHost } from "@renderer/features/daily-notes/CalendarEventEditor";
import { readPreviewCalendar } from "./calendarPreviewEvents";

import "../styles/index.css";
import "./daily-calendar.css";

// Every read and write in this specimen is scoped to an in-memory workspace.
const workspacePath = "/calendar-concept";
const initialDate = new Date(2026, 9, 22);
const store = createStore();
const sources = new Map<string, string>();
const versions = new Map<string, WorkspaceFileVersion>();
let files: FileItem[] = [];
let revision = 1;

const fileFor = (relativePath: string): Extract<FileItem, { isDirectory: false }> => ({
  id: `${workspacePath}/${relativePath}`,
  filename: relativePath.split("/").pop()!.replace(/\.md$/u, ""),
  path: `${workspacePath}/${relativePath}`,
  relativePath,
  isDirectory: false,
  mimeType: "text/markdown",
});
const seed = (relativePath: string, source: string) => {
  const file = fileFor(relativePath);
  const version = { mtimeMs: revision++, sizeBytes: source.length };
  sources.set(file.path, source);
  versions.set(file.path, version);
  files = [...files, file];
  store.set(hydrateFileBufferAtom, file.path, source, version);
  return file;
};
const todaysNote = seed(
  "Journal/2026-10-22.md",
  "## A little space to think\n\nToday is for finding the thread between the things I’m working on.\n\n- Finish the calendar concept\n- Read a paper and capture one useful idea\n- Leave room for a walk\n\n## Notes & observations\n\nA daily note can be a quiet home for unfinished thoughts, small discoveries, and whatever the day brings.\n",
);
seed("Journal/2026-10-21.md", "## Looking back\n\nA productive afternoon of reading and sketching.\n");
seed("Journal/2026-10-19.md", "The beginning of a new week.\n");
seed("Journal/2026-10-15.md", "A promising conversation about the next experiment.\n");
seed(
  "Tasks/Review calendar concept.md",
  "---\ntype: task\ntask-status: open\ntask-due: 2026-10-22\ntask-project: Obim\n---\n\nReview the daily notes concept and its navigation.\n",
);
seed(
  "Tasks/Read the new paper.md",
  "---\ntype: task\ntask-status: open\ntask-due: 2026-10-22\ntask-project: Research\n---\n\nCapture the main idea and one open question.\n",
);
const researchNote = seed(
  "Research/Ideas.md",
  "## Ideas worth keeping\n\nThis is an ordinary note, opened through the same file and editor flow as the daily notes.\n",
);
store.set(fileTreeAtom, files);
const initialItem = createFileWorkspaceItem(todaysNote);
store.set(openWorkspaceItemsByKeyAtom, { [initialItem.key]: initialItem });
store.set(workspaceTabsByIdAtom, { "calendar-preview-tab": createEditorTab("calendar-preview-tab", initialItem.key) });
store.set(workspacePanesAtom, [
  { id: "calendar-preview", tabs: ["calendar-preview-tab"], activeTabId: "calendar-preview-tab", size: 1 },
]);
store.set(activePaneIdAtom, "calendar-preview");

const normalizePath = (path: string) => (path.startsWith("/") ? path : `${workspacePath}/${path}`);
const documents = (): IndexedDocument[] =>
  files.flatMap((file) => (file.isDirectory ? [] : [{ file, source: sources.get(file.path) ?? "" }]));
const previewSettings = new Map<string, unknown>();
window.config = {
  isMacOS: true,
  getMainDirectoryPathSync: () => workspacePath,
  getConfigValue: async (key: string) =>
    key === "dailyNoteCreationDirectory"
      ? "Journal"
      : key === "taskCreationDirectory"
        ? "Tasks"
        : previewSettings.get(key),
  updateConfig: async (key: string, value: unknown) => {
    previewSettings.set(key, value);
  },
  getKeyboardShortcutsSync: () => ({}),
  getThemeSync: () => "dark",
} as unknown as Window["config"];
window.api = {
  appleCalendar: readPreviewCalendar,
  onAppleCalendarChanged: () => () => {},
  setAppleCalendarWatching: async () => {},
  focusAppWindow: () => undefined,
  openFile: async (path: string) => sources.get(normalizePath(path)) ?? "",
  openTextFile: async (path: string) => {
    const normalized = normalizePath(path);
    if (!sources.has(normalized)) throw new Error("This sample note does not exist.");
    return { content: sources.get(normalized)!, version: versions.get(normalized)! };
  },
  doesFileExist: async (path: string) => sources.has(normalizePath(path)),
  queryWorkspaceProperty: async () =>
    files
      .filter((file) => file.relativePath.startsWith("Tasks/"))
      .map((file) => ({ file, values: [{ type: "string", value: "task" }] })),
  listWorkspaceFrontmatterFields: async () => [],
  readIndexedDocuments: async (paths: string[]) => documents().filter(({ file }) => paths.includes(file.path)),
  createFile: async (path: string, content: string) => {
    if (sources.has(path)) return { success: false, error: "Destination file already exists" };
    const created = seed(path.slice(workspacePath.length + 1), content);
    store.set(fileTreeAtom, files);
    return { success: true, file: created };
  },
  saveFile: async (path: string, content: string) => {
    sources.set(path, content);
    const version = { mtimeMs: revision++, sizeBytes: content.length };
    versions.set(path, version);
    return { success: true, version };
  },
  openExternalLink: async () => ({ success: true }),
} as unknown as Window["api"];

function Preview() {
  const [dark, setDark] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(320);
  const settingsRequest = useAtomValue(integrationsSettingsOpenRequestAtom);
  const [dismissedSettings, setDismissedSettings] = useState(settingsRequest);
  const embedded = window.self !== window.top;
  useEffect(() => {
    const board = window.frameElement?.ownerDocument.documentElement;
    if (!board) return;
    const sync = () => {
      document.documentElement.classList.toggle("dark", board.classList.contains("dark"));
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(board, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  const panes = useAtomValue(workspacePanesAtom);
  const tabs = useAtomValue(workspaceTabsByIdAtom);
  const items = useAtomValue(openWorkspaceItemsByKeyAtom);
  const pane = panes[0];
  const activeTab = pane.activeTabId ? tabs[pane.activeTabId] : null;
  const activeItem = activeTab ? resolveStoredWorkspaceItem(activeTab.currentResourceKey, items) : null;
  const { open, openWorkspaceItem, openLinkedFile } = useFileOpen();
  const views = useMemo(
    () =>
      createWorkspaceItemViews({
        openWorkspaceItem,
        openLinkedFile: async (path, sourcePath) => {
          await openLinkedFile(path, sourcePath);
        },
        resolveWorkspaceItem: resolveStoredWorkspaceItem,
      }),
    [openWorkspaceItem, openLinkedFile],
  );
  return (
    <div className="calendar-concept-preview app-shell">
      <aside className="calendar-concept-navigation">
        <div className="calendar-concept-brand">
          <span>o</span> obim
        </div>
        <div className="calendar-concept-workspace">
          <IconFolder size={15} /> My workspace
        </div>
        <div className="calendar-concept-nav-search">
          <IconSearch size={15} /> Search anything <kbd>⌘ K</kbd>
        </div>
        <div className="calendar-concept-nav-label">APPS</div>
        <div className="calendar-concept-nav-item">
          <IconTaskBoard size={16} /> Task Board
        </div>
        <div className="calendar-concept-nav-label">NOTES</div>
        <div className="calendar-concept-nav-item">
          <IconFolder size={16} /> Journal <span>4</span>
        </div>
        <button
          type="button"
          className="calendar-concept-nav-item calendar-concept-nav-note"
          title="Open today's daily note"
          onClick={() => void open(todaysNote, { openInNewTab: true, focusEditor: true })}
        >
          <IconFileText size={16} /> October 22, 2026
        </button>
        <button
          type="button"
          className="calendar-concept-nav-item"
          title="Open ordinary research note"
          onClick={() => void open(researchNote, { openInNewTab: true, focusEditor: true })}
        >
          <IconFolder size={16} /> Research
        </button>
        <div className="calendar-concept-preview-caption">
          Daily notes concept
          <br />
          Changes stay in this preview.
        </div>
        {!embedded && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              const next = !dark;
              document.documentElement.classList.toggle("dark", next);
              setDark(next);
            }}
          >
            {dark ? "Light appearance" : "Dark appearance"}
          </Button>
        )}
      </aside>
      <main className="calendar-concept-workspace-main pane-column" data-workspace-pane-id={pane.id}>
        <div className="calendar-concept-tabs" role="tablist" aria-label="Workspace tabs">
          {pane.tabs.map((id) => {
            const tab = tabs[id];
            const item = tab && resolveStoredWorkspaceItem(tab.currentResourceKey, items);
            const view = item ? views[item.kind] : null;
            if (!item || !view) return null;
            const TabIcon = view.getTabIcon?.(item) ?? IconFileText;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={id === pane.activeTabId}
                className="calendar-concept-tab"
                data-tab-id={id}
                data-resource-key={tab.currentResourceKey}
                onClick={() => store.set(activateWorkspaceTabAtom, { paneId: pane.id, tabId: id })}
              >
                <TabIcon size={15} /> {view.getTitle(item)}
              </button>
            );
          })}
        </div>
        <div className="calendar-concept-active-view">
          <Suspense fallback={<p role="status">Opening note…</p>}>
            {activeItem && views[activeItem.kind]?.render(activeItem, pane.id, activeTab?.id)}
          </Suspense>
        </div>
      </main>
      <aside className="calendar-concept-inspector" aria-label="Calendar inspector" style={{ width: sidebarWidth }}>
        <SidebarResizer
          aria-label="Resize calendar sidebar"
          edge="left"
          width={sidebarWidth}
          minWidth={248}
          maxWidth={500}
          onWidthChange={setSidebarWidth}
          onReset={() => setSidebarWidth(320)}
        />
        <div className="calendar-concept-inspector-scroll">
          <h2>
            <IconCalendar size={15} />
            Calendar
          </h2>
          <DailyNotesCalendar initialMonth={initialDate} />
        </div>
      </aside>
      <CalendarEventEditorHost />
      <ContextMenuHost />
      <Dialog
        open={settingsRequest !== dismissedSettings}
        onOpenChange={(open) => {
          if (!open) setDismissedSettings(settingsRequest);
        }}
      >
        <DialogContent aria-describedby={undefined} className="max-h-[calc(100dvh-1rem)] overflow-y-auto">
          <DialogTitle>Integrations</DialogTitle>
          <AppleCalendarSettings />
        </DialogContent>
      </Dialog>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <Provider store={store}>
    <FileGlyphSprite />
    <Preview />
  </Provider>,
);
