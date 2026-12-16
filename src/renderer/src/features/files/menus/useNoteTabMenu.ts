import { IconArrowUpRight, IconClockArrow, IconFileExport, IconFolder, IconFolderOpen, IconTrash } from "@pierre/icons";
import { useAtomValue } from "jotai";
import type { ContextMenuEntry } from "@renderer/shared/contextMenu";
import { bookmarksAtom } from "@renderer/store/bookmarkStore";
import { ACTION_LABELS } from "@renderer/shared/actionLabels";
import type { FileItem } from "@shared/file-item";

import { useFileRemove, useManageFileBookmark } from "../fileActions";
import { revealInSystemFileManager } from "../workspaceFileService";
import { useFileHistoryOpen } from "@renderer/features/git/useFileHistoryOpen";
import { useActionRunner } from "@renderer/features/actions/useActionRunner";
import { isMarkdownFile } from "@shared/mime-types";
import { useNotePdfExport } from "../useNotePdfExport";

import { createBookmarkMenuEntry } from "./fileMenuEntries";

export const useNoteTabMenu = () => {
  const bookmarks = useAtomValue(bookmarksAtom);
  const { remove } = useFileRemove();
  const { addBookmark, removeBookmark } = useManageFileBookmark();
  const { openFileHistory } = useFileHistoryOpen();
  const { openMoveToFolder } = useActionRunner();
  const { openNotePdfExport } = useNotePdfExport();

  const getNoteTabMenuEntries = (
    file: FileItem,
    panePdfActions?: { open: () => void; reveal: () => void },
  ): ContextMenuEntry[] => {
    const bookmarked = bookmarks.some((bookmark) => bookmark.path === file.path);
    return [
      {
        kind: "action",
        id: "version-history",
        label: ACTION_LABELS.fileHistory,
        icon: IconClockArrow,
        onSelect: () => openFileHistory(file),
      },
      {
        kind: "action",
        id: "move-to-folder",
        label: ACTION_LABELS.moveToFolder,
        icon: IconFolder,
        onSelect: () => openMoveToFolder([file]),
      },
      ...(isMarkdownFile(file.mimeType, file.path)
        ? ([
            {
              kind: "action",
              id: "export-note-pdf",
              label: ACTION_LABELS.exportNotePdf,
              icon: IconFileExport,
              onSelect: () => openNotePdfExport(file),
            },
          ] satisfies ContextMenuEntry[])
        : []),
      { kind: "separator" },
      createBookmarkMenuEntry(file, bookmarked, addBookmark, removeBookmark),
      { kind: "separator" },
      ...(panePdfActions
        ? ([
            {
              kind: "action",
              id: "open-default-app",
              label: "Open in default app",
              icon: IconArrowUpRight,
              onSelect: panePdfActions.open,
            },
          ] satisfies ContextMenuEntry[])
        : []),
      {
        kind: "action",
        id: "reveal",
        label: ACTION_LABELS.showInFileManager,
        icon: IconFolderOpen,
        onSelect: panePdfActions?.reveal ?? (() => revealInSystemFileManager(file.path)),
      },
      { kind: "separator" },
      {
        kind: "action",
        id: "trash",
        label: ACTION_LABELS.moveToTrash,
        icon: IconTrash,
        danger: true,
        onSelect: () => remove(file),
      },
    ];
  };

  return { getNoteTabMenuEntries };
};
