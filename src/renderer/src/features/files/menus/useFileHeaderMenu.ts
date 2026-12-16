import { IconPencil } from "@pierre/icons";
import { useSetAtom } from "jotai";
import type { MouseEvent } from "react";

import type { ContextMenuEntry } from "@renderer/shared/contextMenu";
import { openContextMenuAtom } from "@renderer/store/contextMenuStore";
import { NotificationLevel, addNotificationAtom } from "@renderer/store/NotificationsStore";
import { ACTION_LABELS } from "@renderer/shared/actionLabels";
import type { FileItem } from "@shared/file-item";

import { useFileRename } from "../fileMoveActions";
import { openInDefaultApp, revealInSystemFileManager } from "../workspaceFileService";
import { isPdfFile } from "@shared/mime-types";
import { useNoteTabMenu } from "./useNoteTabMenu";

type TabLocation = { paneId: string; tabId: string };

export const useFileHeaderMenu = () => {
  const openContextMenu = useSetAtom(openContextMenuAtom);
  const addNotification = useSetAtom(addNotificationAtom);
  const { startRenaming } = useFileRename();
  const { getNoteTabMenuEntries } = useNoteTabMenu();

  const runPdfFileAction = async (file: FileItem, title: string, action: typeof openInDefaultApp) => {
    const result = await action(file.path);
    if (result.success) return;
    addNotification({
      id: crypto.randomUUID(),
      level: NotificationLevel.ERROR,
      title,
      message: result.error,
      path: file.path,
      timestamp: Date.now(),
    });
  };

  const openFileHeaderMenu = (event: MouseEvent<HTMLElement>, file: FileItem, location?: TabLocation) => {
    event.preventDefault();
    const anchorRect = event.currentTarget.getBoundingClientRect();
    const panePdfActions =
      location && !file.isDirectory && isPdfFile(file.mimeType, file.path)
        ? {
            open: () => void runPdfFileAction(file, "Could not open PDF", openInDefaultApp),
            reveal: () => void runPdfFileAction(file, "Could not show PDF", revealInSystemFileManager),
          }
        : undefined;
    const entries: ContextMenuEntry[] = [
      {
        kind: "action",
        id: "rename",
        label: ACTION_LABELS.rename,
        icon: IconPencil,
        onSelect: () => startRenaming(file.path, location ? "file-header" : "explorer"),
      },
      ...getNoteTabMenuEntries(file, panePdfActions),
    ];

    openContextMenu({
      key: `file-header:${file.path}:${location?.paneId ?? "hover"}:${location?.tabId ?? "window"}`,
      anchor: event.currentTarget,
      position: { x: anchorRect.right, y: anchorRect.bottom, alignX: "right" },
      toggleOnRepeat: true,
      entries,
    });
  };

  return { openFileHeaderMenu };
};
