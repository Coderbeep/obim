import { useAtomValue, useSetAtom, useStore } from "jotai";
import { useEffect, useMemo, useState } from "react";
import { getWorkspacePath } from "@renderer/config";
import type { ActionCommand } from "@renderer/features/actions/actionCommands";
import { saveDirtyFileBuffers } from "@renderer/features/files/dirtyFileBuffers";
import { workspaceMutationApi } from "@renderer/features/files/workspaceMutationApi";
import { ACTION_LABELS } from "@renderer/shared/actionLabels";
import { IconGitBranch } from "@renderer/shared/icons/IconGitBranch";
import { versionHistoryOpenRequestAtom } from "@renderer/store/appSessionStore";
import { fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { fileTreeAtom, reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import type { FileItem } from "@shared/file-item";
import type { GitFileStatusSnapshot, GitRemoteSyncOperationResult } from "@shared/git";
import { isGitChangeRevertible } from "@shared/git";
import { getRelativePathFromPath } from "@shared/pathUtils";
import { captureGitBuffer, reloadGitChangedFiles } from "./reloadGitChangedFiles";
import { useFileHistoryOpen } from "./useFileHistoryOpen";

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const useGitActionCommands = ({
  activeFile,
  enabled,
  close,
}: {
  activeFile: FileItem | null;
  enabled: boolean;
  close: () => void;
}): readonly ActionCommand[] => {
  const store = useStore();
  const notify = useSetAtom(addNotificationAtom);
  const fileBuffers = useAtomValue(fileBuffersByPathAtom);
  const fileTree = useAtomValue(fileTreeAtom);
  const workspacePath = getWorkspacePath();
  const [gitSnapshot, setGitSnapshot] = useState<GitFileStatusSnapshot | null>(null);
  const { openFileHistory } = useFileHistoryOpen();
  useEffect(() => {
    setGitSnapshot(null);
    if (!enabled) return;
    const api = window.api as Partial<Window["api"]>;
    if (typeof api?.getGitFileStatus !== "function") return;

    let disposed = false;
    let latestRead = 0;
    const refreshGitStatus = () => {
      if (disposed) return;
      const read = ++latestRead;
      void api.getGitFileStatus?.().then(
        (snapshot) => {
          if (!disposed && read === latestRead) setGitSnapshot(snapshot);
        },
        (error: unknown) => {
          if (!disposed && read === latestRead) {
            setGitSnapshot({ status: "unavailable", changes: [], error: errorMessage(error) });
          }
        },
      );
    };
    refreshGitStatus();
    const unsubscribe =
      typeof api.onGitFileStatusChanged === "function" ? api.onGitFileStatusChanged(refreshGitStatus) : undefined;
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [enabled]);

  const activeRelativePath = useMemo(() => {
    if (!activeFile) return null;
    try {
      return getRelativePathFromPath(activeFile.path, workspacePath).replaceAll("\\", "/");
    } catch {
      return null;
    }
  }, [activeFile, workspacePath]);
  const readyGitSnapshot = gitSnapshot?.status === "ready" ? gitSnapshot : null;
  const activeGitChange = useMemo(
    () =>
      activeRelativePath
        ? readyGitSnapshot?.changes.find(
            (change) => change.path === activeRelativePath || change.originalPath === activeRelativePath,
          )
        : undefined,
    [activeRelativePath, readyGitSnapshot],
  );
  const activeBuffer = activeFile ? fileBuffers[activeFile.path] : undefined;
  const activeBufferIsDirty = Boolean(activeBuffer && activeBuffer.editorText !== activeBuffer.savedText);
  const writableGitReady = readyGitSnapshot?.repositoryScope === "workspace";
  const gitOperationBlocked = Boolean(readyGitSnapshot?.mergeInProgress);
  const canStageCurrentFile = Boolean(
    activeFile &&
    !activeFile.isDirectory &&
    activeRelativePath &&
    writableGitReady &&
    !gitOperationBlocked &&
    !activeGitChange?.conflicted &&
    (activeBufferIsDirty || activeGitChange?.workingTreeChanged),
  );
  const discardBlockedByRename = Boolean(activeGitChange?.originalPath && activeBuffer);
  const canDiscardActiveFileChanges = Boolean(
    activeFile &&
    !activeFile.isDirectory &&
    writableGitReady &&
    !gitOperationBlocked &&
    (activeBufferIsDirty || activeGitChange) &&
    (!activeGitChange || isGitChangeRevertible(activeGitChange)) &&
    !discardBlockedByRename,
  );
  const canSyncNow = Boolean(writableGitReady && !gitOperationBlocked);

  const unavailableGitDescription = useMemo(() => {
    if (!gitSnapshot) return "Checking version history…";
    if (gitSnapshot.status === "not-repository") return "Start version history to use this action";
    if (gitSnapshot.status === "unavailable") return gitSnapshot.error;
    if (gitSnapshot.repositoryScope === "ancestor") return "Available only from the repository workspace";
    if (gitSnapshot.mergeInProgress) return "Finish or cancel reconciliation first";
    return null;
  }, [gitSnapshot]);
  const stageCurrentFileDescription = canStageCurrentFile
    ? activeFile!.relativePath
    : (unavailableGitDescription ??
      (activeGitChange?.conflicted
        ? "Resolve this file's conflict first"
        : activeFile
          ? "The active file has no unstaged changes"
          : "Open a file to use this action"));
  const discardActiveFileChangesDescription = canDiscardActiveFileChanges
    ? activeFile!.relativePath
    : (unavailableGitDescription ??
      (discardBlockedByRename
        ? "Close this renamed file before discarding changes"
        : activeGitChange && !isGitChangeRevertible(activeGitChange)
          ? "No committed version is available for this new file"
          : activeFile
            ? "The active file has no changes to discard"
            : "Open a file to use this action"));
  const syncNowDescription = canSyncNow
    ? "Fetch, then safely pull or push committed versions"
    : (unavailableGitDescription ?? "Sync is unavailable");

  const showGitNotification = (level: NotificationLevel, title: string, message: string, path?: string) => {
    notify({ id: crypto.randomUUID(), level, title, message, path, timestamp: Date.now() });
  };
  const requestVersionHistory = () => {
    store.set(versionHistoryOpenRequestAtom, (requestNumber) => requestNumber + 1);
  };

  const stageCurrentFile = async () => {
    if (!canStageCurrentFile || !activeFile || !activeRelativePath) return;
    close();
    try {
      const saved = await saveDirtyFileBuffers(store, (path) => path === activeFile.path);
      if (!saved.success) {
        showGitNotification(NotificationLevel.ERROR, "Could not stage file", saved.error, activeFile.path);
        return;
      }
      const result = await workspaceMutationApi.stageGitPaths([activeGitChange?.path ?? activeRelativePath]);
      if (result.status === "failed") {
        showGitNotification(NotificationLevel.ERROR, "Could not stage file", result.error, activeFile.path);
        return;
      }

      showGitNotification(
        NotificationLevel.INFO,
        "File staged",
        `${activeFile.filename} is ready for the next commit.`,
        activeFile.path,
      );
    } catch (error) {
      showGitNotification(NotificationLevel.ERROR, "Could not stage file", errorMessage(error), activeFile.path);
    }
  };

  const discardActiveFileChanges = async () => {
    if (!canDiscardActiveFileChanges || !activeFile) return;
    const restoresCommit = Boolean(activeGitChange);
    const confirmed = window.confirm(
      `Discard all changes to ${activeFile.filename}? This restores the last ${restoresCommit ? "committed" : "saved"} version and cannot be undone.`,
    );
    if (!confirmed) return;

    close();
    const target = captureGitBuffer(store, activeFile.path);
    try {
      if (activeGitChange) {
        const result = await workspaceMutationApi.revertGitPaths([activeGitChange.path]);
        if (result.status === "failed") {
          showGitNotification(NotificationLevel.ERROR, "Could not discard changes", result.error, activeFile.path);
          return;
        }

        store.set(reloadRevisionAtom, (revision) => revision + 1);
      }

      if (target.buffer) {
        const restored = activeGitChange && target.isCurrent() ? await window.api.openTextFile(activeFile.path) : null;
        const replacement = restored
          ? { editorText: restored.content, savedText: restored.content, version: restored.version }
          : { ...target.buffer, editorText: target.buffer.savedText };
        if (!target.replace(replacement)) {
          showGitNotification(
            NotificationLevel.WARNING,
            "Editor changed during discard",
            "Review your latest edits before saving.",
            activeFile.path,
          );
          return;
        }
      }
      showGitNotification(
        NotificationLevel.INFO,
        "Changes discarded",
        `${activeFile.filename} was restored to its last ${restoresCommit ? "committed" : "saved"} version.`,
        activeFile.path,
      );
    } catch (error) {
      showGitNotification(NotificationLevel.ERROR, "Could not discard changes", errorMessage(error), activeFile.path);
    }
  };

  const syncNow = async () => {
    if (!canSyncNow) return;
    close();
    try {
      const fetched = await workspaceMutationApi.fetchGitRemote();
      if (fetched.status === "failed") {
        showGitNotification(NotificationLevel.ERROR, "Could not sync", fetched.error);
        return;
      }

      const { sync } = fetched;

      if (sync.state === "up-to-date") {
        showGitNotification(
          NotificationLevel.INFO,
          "Already in sync",
          "Local and remote version history are up to date.",
        );
        return;
      }
      if (sync.state === "no-local-commits") {
        showGitNotification(
          NotificationLevel.WARNING,
          "Nothing to sync",
          "Create a local commit before syncing this workspace.",
        );
        return;
      }
      if (sync.state === "branch-missing") {
        requestVersionHistory();
        showGitNotification(
          NotificationLevel.WARNING,
          "Remote branch needs attention",
          `Open Version History to review the missing ${sync.branch} branch.`,
        );
        return;
      }
      if (sync.state === "diverged") {
        requestVersionHistory();
        showGitNotification(
          NotificationLevel.WARNING,
          "Review version differences",
          "Local and remote history both changed. Version History is open so you can review them safely.",
        );
        return;
      }

      let result: GitRemoteSyncOperationResult;
      if (sync.state === "behind") {
        const hasDirtyEditor = Object.values(store.get(fileBuffersByPathAtom)).some(
          (buffer) => buffer.editorText !== buffer.savedText,
        );
        if (hasDirtyEditor) {
          showGitNotification(
            NotificationLevel.ERROR,
            "Save or discard editor changes",
            "Open editor changes must be resolved before pulling remote versions.",
          );
          return;
        }
        if (
          !window.confirm(
            "Pull remote commits into this workspace? Obim will proceed only with a clean fast-forward and will not overwrite local changes.",
          )
        ) {
          return;
        }
        const buffersBeforePull = store.get(fileBuffersByPathAtom);
        result = await workspaceMutationApi.pullGitRemote();
        if (result.status === "succeeded" && result.action === "pulled") {
          const skipped = await reloadGitChangedFiles({
            buffersBeforeOperation: buffersBeforePull,
            changes: result.changedPaths ?? [],
            fileTree,
            store,
            workspacePath,
          });
          if (skipped > 0) {
            showGitNotification(
              NotificationLevel.WARNING,
              "Remote versions pulled",
              `${skipped} open ${skipped === 1 ? "file changed" : "files changed"} during sync and should be reviewed.`,
            );
            return;
          }
        }
      } else {
        if (
          sync.state === "unpublished" &&
          !window.confirm(
            `Publish the current ${sync.branch} branch to origin? Only committed versions will be uploaded.`,
          )
        ) {
          return;
        }
        result = await workspaceMutationApi.pushGitRemote();
      }

      if (result.status === "failed") {
        showGitNotification(NotificationLevel.ERROR, "Could not sync", result.error);
        return;
      }

      showGitNotification(
        NotificationLevel.INFO,
        "Sync complete",
        result.action === "pulled"
          ? "Remote committed versions were pulled into this workspace."
          : result.action === "pushed"
            ? "Local committed versions were pushed to origin."
            : "Local and remote version history are up to date.",
      );
    } catch (error) {
      showGitNotification(NotificationLevel.ERROR, "Could not sync", errorMessage(error));
    }
  };

  const openVersionHistory = () => {
    close();
    requestVersionHistory();
  };

  const activeDescription = activeFile ? activeFile.relativePath : "Open a file to use this action";
  const hasActiveFile = Boolean(activeFile && !activeFile.isDirectory);
  if (!enabled) return [];
  return [
    {
      id: "open-version-history",
      label: ACTION_LABELS.openVersionHistory,
      description: "Show workspace changes, saved versions, and remote status",
      icon: IconGitBranch,
      purpose: "Version history",
      keywords: ["git", "source control", "changes", "sidebar", "sync"],
      perform: openVersionHistory,
    },
    {
      id: "file-history",
      label: ACTION_LABELS.fileHistory,
      description: activeDescription,
      icon: IconGitBranch,
      purpose: "Version history",
      keywords: ["version", "git", "changes", "open file history", "sync"],
      disabled: !hasActiveFile,
      perform: () => {
        if (activeFile && !activeFile.isDirectory) {
          close();
          openFileHistory(activeFile);
        }
      },
    },
    {
      id: "stage-current-file",
      label: ACTION_LABELS.stageFile,
      description: stageCurrentFileDescription,
      icon: IconGitBranch,
      purpose: "Version history",
      keywords: ["git", "add", "prepare", "commit", "version control", "current file", "sync"],
      disabled: !canStageCurrentFile,
      perform: stageCurrentFile,
    },
    {
      id: "sync-now",
      label: ACTION_LABELS.syncNow,
      description: syncNowDescription,
      icon: IconGitBranch,
      purpose: "Version history",
      keywords: ["git", "fetch", "pull", "push", "origin", "remote", "sync now"],
      disabled: !canSyncNow,
      perform: syncNow,
    },
    {
      id: "discard-active-file-changes",
      label: ACTION_LABELS.discardFileChanges,
      description: discardActiveFileChangesDescription,
      icon: IconGitBranch,
      purpose: "Version history",
      keywords: ["git", "revert", "restore", "undo", "changes", "active file", "sync"],
      disabled: !canDiscardActiveFileChanges,
      perform: discardActiveFileChanges,
    },
  ];
};
