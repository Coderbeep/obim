import { IconBookmark, IconCopy, IconLink, IconSignpost } from "@pierre/icons";

import type { ContextMenuAction, ContextMenuEntry } from "@renderer/shared/contextMenu";
import type { FileItem } from "@shared/file-item";

import { ACTION_LABELS, addBookmarksLabel, removeBookmarksLabel } from "@renderer/shared/actionLabels";
import { IconBookmarkX } from "../icons/IconBookmarkX";

export const createCopyMenuEntry = (
  targets: FileItem[],
  copyItems: (items: FileItem[]) => unknown,
  copyAbsolutePaths: (items: FileItem[]) => unknown,
  copyRelativePaths: (items: FileItem[]) => unknown,
): ContextMenuAction => ({
  kind: "action",
  id: "copy-menu",
  label: "Copy",
  icon: IconCopy,
  onSelect: () => undefined,
  children: [
    {
      kind: "action",
      id: "copy",
      label: targets.length > 1 ? `${targets.length} items` : "Item",
      icon: IconCopy,
      onSelect: () => {
        copyItems(targets);
      },
    },
    {
      kind: "action",
      id: "copy-path",
      label: targets.length > 1 ? `${targets.length} absolute paths` : "Absolute path",
      icon: IconSignpost,
      onSelect: () => {
        copyAbsolutePaths(targets);
      },
    },
    {
      kind: "action",
      id: "copy-relative-path",
      label: targets.length > 1 ? `${targets.length} relative paths` : "Relative path",
      icon: IconLink,
      onSelect: () => {
        copyRelativePaths(targets);
      },
    },
  ],
});

export const createBookmarkMenuEntry = (
  target: FileItem,
  bookmarked: boolean,
  addBookmark: (file: FileItem) => Promise<void>,
  removeBookmark: (file: FileItem) => Promise<void>,
): ContextMenuAction =>
  bookmarked
    ? {
        kind: "action",
        id: "remove-bookmark",
        label: ACTION_LABELS.removeBookmark,
        icon: IconBookmarkX,
        onSelect: () => removeBookmark(target),
      }
    : {
        kind: "action",
        id: "add-bookmark",
        label: ACTION_LABELS.addBookmark,
        icon: IconBookmark,
        onSelect: () => addBookmark(target),
      };

export const createBatchBookmarkMenuEntries = (
  targets: FileItem[],
  addBookmarks: (files: FileItem[]) => Promise<void>,
  removeBookmarks: (files: FileItem[]) => Promise<void>,
): ContextMenuEntry[] => {
  const files = targets.filter((file) => !file.isDirectory);
  if (files.length === 0) return [];
  return [
    {
      kind: "action",
      id: "add-bookmarks",
      label: addBookmarksLabel(files.length),
      icon: IconBookmark,
      onSelect: () => addBookmarks(files),
    },
    {
      kind: "action",
      id: "remove-bookmarks",
      label: removeBookmarksLabel(files.length),
      icon: IconBookmarkX,
      onSelect: () => removeBookmarks(files),
    },
    { kind: "separator" },
  ];
};
