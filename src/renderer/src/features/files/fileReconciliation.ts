import type { useStore } from "jotai";
import { parseFrontmatter } from "@shared/frontmatter";
import { mergeText } from "@shared/text-reconciliation";
import { basename } from "@shared/pathUtils";
import { parseTaskMarkdown } from "@renderer/features/task-board/taskBoardFiles";
import type { WorkspaceTextFile } from "@shared/file-operations";
import { fileBuffersByPathAtom, hasPdfLinkConflicts } from "@renderer/store/fileBufferStore";
import { fileConflictReviewRequestAtom, fileSaveStatesByPathAtom } from "@renderer/store/fileSaveStore";
import { addNotificationAtom, notificationsAtom, NotificationLevel } from "@renderer/store/NotificationsStore";

type Store = ReturnType<typeof useStore>;
export const validReconciledText = (path: string, text: string, base?: string) => {
  if (parseFrontmatter(text).kind === "invalid") return false;
  const file = {
    id: path,
    path,
    relativePath: path,
    filename: basename(path),
    isDirectory: false as const,
    mimeType: "text/markdown",
  };
  const task = parseTaskMarkdown(text, file);
  return !task?.metadataIssues.length && (!base || !parseTaskMarkdown(base, file) || Boolean(task));
};

export const FILE_CONFLICT_MESSAGE =
  "This note has overlapping changes. Your draft and the disk version are preserved.";
const notificationId = (path: string) => `file-conflict:${path}`;

export const clearFileConflictNotification = (store: Store, path: string) => {
  store.set(notificationsAtom, (items) => items.filter((item) => item.id !== notificationId(path)));
};

export const recordFileConflict = (store: Store, path: string, message: string, remote?: WorkspaceTextFile) => {
  store.set(fileSaveStatesByPathAtom, (states) => ({
    ...states,
    [path]: { ...states[path], phase: "conflict", message, ...(remote ? { remote } : {}) },
  }));
  if (store.get(notificationsAtom).some((item) => item.id === notificationId(path))) return;
  store.set(addNotificationAtom, {
    id: notificationId(path),
    level: NotificationLevel.WARNING,
    title: remote ? "Note changed on disk" : "Open note is unavailable",
    path,
    message,
    timestamp: Date.now(),
    timeout: 0,
    action: { label: "Review conflict", onClick: () => store.set(fileConflictReviewRequestAtom, { path }) },
  });
};

/** Called synchronously against the latest draft, after a guarded disk read or failed save. */
export const reconcileFileBuffer = (store: Store, path: string, remote: WorkspaceTextFile) => {
  const buffer = store.get(fileBuffersByPathAtom)[path];
  if (!buffer) return "closed" as const;
  const merged = mergeText(buffer.savedText, buffer.editorText, remote.content);
  const changedBoth = buffer.editorText !== buffer.savedText && remote.content !== buffer.savedText;
  if (
    merged === null ||
    (changedBoth && (hasPdfLinkConflicts(buffer) || !validReconciledText(path, merged, buffer.savedText)))
  ) {
    recordFileConflict(store, path, FILE_CONFLICT_MESSAGE, remote);
    return "conflict" as const;
  }
  store.set(fileBuffersByPathAtom, (buffers) => ({
    ...buffers,
    [path]: { ...buffer, savedText: remote.content, editorText: merged, version: remote.version },
  }));
  const dirty = merged !== remote.content;
  // Metadata-only echoes should not invent a new save status.
  if (buffer.savedText !== remote.content || store.get(fileSaveStatesByPathAtom)[path]?.phase === "conflict")
    store.set(fileSaveStatesByPathAtom, (states) => ({
      ...states,
      [path]: dirty ? { phase: "dirty" } : { phase: "saved", savedAt: Date.now() },
    }));
  clearFileConflictNotification(store, path);
  return dirty ? (merged === buffer.editorText ? ("dirty" as const) : ("merged" as const)) : ("clean" as const);
};
