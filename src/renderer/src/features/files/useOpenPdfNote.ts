import { activateWorkspaceTabAtom } from "@renderer/store/workspaceActionStore";
import { useStore } from "jotai";
import { createFileWorkspaceItemKey } from "@shared/workspace";
import type { FileItem } from "@shared/file-item";
import { activePaneIdAtom, workspacePanesAtom } from "@renderer/store/editorPaneStore";
import { workspaceTabsByIdAtom } from "@renderer/store/editorTabStore";
import { markdownInsertRequestAtom } from "@renderer/store/markdownInsertStore";
import { useFileOpen } from "./useFileOpen";
import { useFileOpenInNewPane } from "./useFileOpenInNewPane";
import type { IndexedPdfReference } from "@shared/workspace-index";

export function useOpenPdfNote() {
  const store = useStore();
  const { open } = useFileOpen();
  const openBeside = useFileOpenInNewPane();
  return async (note: FileItem, citation: IndexedPdfReference) => {
    const key = createFileWorkspaceItemKey(note.path);
    const panes = store.get(workspacePanesAtom);
    const tabs = store.get(workspaceTabsByIdAtom);
    const existing = panes.find((pane) => pane.tabs.some((id) => tabs[id]?.currentResourceKey === key));
    const targetTabId = existing?.tabs.find((id) => tabs[id]?.currentResourceKey === key);
    if (existing && targetTabId) {
      store.set(activateWorkspaceTabAtom, { paneId: existing.id, tabId: targetTabId });
      store.set(markdownInsertRequestAtom, { filePath: note.path, paneId: existing.id, citation });
      return true;
    }
    const other = panes.find((pane) => pane.id !== store.get(activePaneIdAtom));
    const availableWidth =
      document.querySelector(".pane-column-active")?.getBoundingClientRect().width || window.innerWidth;
    const opened =
      !other && availableWidth >= 680
        ? await openBeside(note)
        : await open(note, { paneId: other?.id, openInNewTab: true, focusEditor: true });
    if (!opened) return false;
    const pane = store.get(workspacePanesAtom).find((p) => p.id === store.get(activePaneIdAtom));
    if (!pane?.activeTabId || store.get(workspaceTabsByIdAtom)[pane.activeTabId]?.currentResourceKey !== key)
      return false;
    store.set(markdownInsertRequestAtom, { filePath: note.path, paneId: pane.id, citation });
    return true;
  };
}
