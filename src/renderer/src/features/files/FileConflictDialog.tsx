import { Alert, AlertDescription } from "@renderer/shared/ui/alert";
import { IconCheck, IconClockArrow, IconCopy, IconDiffUnified, IconFileText, IconRefresh } from "@pierre/icons";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@renderer/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/shared/ui/dialog";
import { markFileBufferSavedAtom } from "@renderer/store/fileLifecycleStore";
import { fileBufferIdentitiesAtom, fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import { fileConflictReviewRequestAtom, fileSaveStatesByPathAtom } from "@renderer/store/fileSaveStore";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import { workspaceFileVersionsEqual, type WorkspaceFileVersion } from "@shared/file-item";
import { basename, getExt, getPathWithoutFilename, stripLastExt } from "@shared/pathUtils";

import { clearFileConflictNotification } from "./fileReconciliation";
import { getWorkspaceTransitionGeneration } from "@renderer/store/workspaceTransitionStore";
import { notifyFileSaveFailure, runFileOperation, saveFileTracked } from "./dirtyFileBuffers";
import { createFile, readTextFile } from "./workspaceFileService";

const MarkdownConflictDiff = lazy(() => import("./MarkdownConflictDiff"));

class ConflictDiffBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

type DiskVersion = {
  content: string;
  version?: WorkspaceFileVersion;
};

const conflictCopyName = (path: string, attempt: number) => {
  const filename = basename(path);
  const extension = getExt(filename);
  const base = stripLastExt(filename);
  const suffix = attempt === 1 ? "" : ` ${attempt}`;
  return `${base} — conflict copy${suffix}${extension}`;
};

export const FileConflictDialog = () => {
  const store = useStore();
  const [request, setRequest] = useAtom(fileConflictReviewRequestAtom);
  const buffers = useAtomValue(fileBuffersByPathAtom);
  const setSaveStates = useSetAtom(fileSaveStatesByPathAtom);
  const requestReload = useSetAtom(reloadRevisionAtom);
  const notify = useSetAtom(addNotificationAtom);
  const loadRevision = useRef(0);
  const [diskReadState, setDiskReadState] = useState<"loading" | "missing" | "unreadable" | "loaded">("loading");
  const [diskVersion, setDiskVersion] = useState<DiskVersion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"keep" | "reload" | "copy" | null>(null);
  const path = request?.path ?? "";
  const editorText = path ? (buffers[path]?.editorText ?? "") : "";

  const close = useCallback(() => {
    loadRevision.current++;
    setRequest(null);
    setDiskVersion(null);
    setError(null);
    setBusyAction(null);
  }, [setRequest]);

  const loadDiskVersion = useCallback(async () => {
    if (!path) return;
    const revision = ++loadRevision.current;
    const identity = store.get(fileBufferIdentitiesAtom)[path];
    const generation = getWorkspaceTransitionGeneration();
    setDiskVersion(null);
    setDiskReadState("loading");
    setError(null);
    const result = await readTextFile(path);
    if (
      revision !== loadRevision.current ||
      store.get(fileConflictReviewRequestAtom) !== request ||
      store.get(fileBufferIdentitiesAtom)[path] !== identity ||
      generation !== getWorkspaceTransitionGeneration()
    )
      return;
    if (!result.success) {
      setDiskReadState(/ENOENT|no such file|file not found/i.test(result.error) ? "missing" : "unreadable");
      setError(result.error);
      return;
    }
    setDiskReadState("loaded");
    setDiskVersion({ content: result.content, version: result.version });
  }, [path, request, store]);

  useEffect(() => {
    if (path) void loadDiskVersion();
  }, [loadDiskVersion, path]);

  const applyDiskVersion = (snapshot: DiskVersion) => {
    const buffer = store.get(fileBuffersByPathAtom)[path];
    if (!path || !buffer || buffer.editorText !== editorText || store.get(fileConflictReviewRequestAtom) !== request)
      return false;
    store.set(fileBuffersByPathAtom, (current) => ({
      ...current,
      [path]: {
        savedText: snapshot.content,
        editorText: snapshot.content,
        ...(snapshot.version ? { version: snapshot.version } : {}),
      },
    }));
    setSaveStates((states) => ({ ...states, [path]: { phase: "saved", savedAt: Date.now() } }));
    clearFileConflictNotification(store, path);
    return true;
  };

  const keepEditorVersion = async () => {
    if (!path || !diskVersion?.version) return;
    setBusyAction("keep");
    const identity = store.get(fileBufferIdentitiesAtom)[path];
    const generation = getWorkspaceTransitionGeneration();
    await runFileOperation(path, async () => {
      if (store.get(fileConflictReviewRequestAtom) !== request || generation !== getWorkspaceTransitionGeneration())
        return;
      const result = await saveFileTracked(path, editorText, diskVersion.version);
      if (!result.success) {
        notifyFileSaveFailure(store, path, result);
        setError(result.error);
        if (result.errorCode === "conflict") await loadDiskVersion();
        return;
      }
      if (store.get(fileBufferIdentitiesAtom)[path] !== identity || generation !== getWorkspaceTransitionGeneration())
        return;
      store.set(markFileBufferSavedAtom, path, editorText, result.version);
      clearFileConflictNotification(store, path);
      if (store.get(fileConflictReviewRequestAtom) === request) close();
    });
    setBusyAction(null);
  };

  const reloadDiskVersion = async () => {
    if (!diskVersion) return;
    setBusyAction("reload");
    const generation = getWorkspaceTransitionGeneration();
    const identity = store.get(fileBufferIdentitiesAtom)[path];
    await runFileOperation(path, async () => {
      const fresh = await readTextFile(path);
      if (
        store.get(fileConflictReviewRequestAtom) !== request ||
        generation !== getWorkspaceTransitionGeneration() ||
        store.get(fileBufferIdentitiesAtom)[path] !== identity
      )
        return;
      if (!fresh.success) {
        setError(fresh.error);
        return;
      }
      if (
        fresh.content !== diskVersion.content ||
        (diskVersion.version && !workspaceFileVersionsEqual(fresh.version, diskVersion.version))
      ) {
        setDiskVersion({ content: fresh.content, version: fresh.version });
        setError("The disk version changed during review. Review the latest version before choosing again.");
        return;
      }
      if (applyDiskVersion(fresh)) close();
      else setError("Your draft changed during review. Review it before choosing again.");
    });
    setBusyAction(null);
  };

  const saveCopyAndReload = async () => {
    if (!path || !buffers[path]) return;
    setBusyAction("copy");
    const identity = store.get(fileBufferIdentitiesAtom)[path];
    const generation = getWorkspaceTransitionGeneration();
    const directory = getPathWithoutFilename(path);
    let result = await createFile(directory, conflictCopyName(path, 1), editorText);
    let attempt = 2;
    while (!result.success && result.error === "Destination file already exists" && attempt <= 50) {
      result = await createFile(directory, conflictCopyName(path, attempt), editorText);
      attempt += 1;
    }
    if (!result.success) {
      setError(result.error);
      setBusyAction(null);
      return;
    }

    requestReload((revision) => revision + 1);
    const fresh = await readTextFile(path);
    const applied =
      fresh.success &&
      store.get(fileBufferIdentitiesAtom)[path] === identity &&
      generation === getWorkspaceTransitionGeneration() &&
      applyDiskVersion(fresh);
    notify({
      id: crypto.randomUUID(),
      level: NotificationLevel.INFO,
      title: "Saved a conflict copy",
      message: `${result.file.relativePath || result.file.path} contains your edits.${
        applied ? " The original now shows the disk version." : " The original draft remains available in the editor."
      }`,
      timestamp: Date.now(),
    });
    if (store.get(fileConflictReviewRequestAtom) === request) close();
  };

  const plainVersions = (
    <div className="grid min-h-[18rem] grid-cols-1 gap-3 md:grid-cols-2">
      <section className="flex min-h-0 flex-col border border-[var(--border)] bg-[var(--background)]">
        <h3 className="border-b border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-ui-control font-semibold">
          Your edits
        </h3>
        <pre className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap p-3 text-ui-body leading-5">
          {editorText}
        </pre>
      </section>
      <section className="flex min-h-0 flex-col border border-[var(--border)] bg-[var(--background)]">
        <h3 className="border-b border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-ui-control font-semibold">
          Version on disk
        </h3>
        <pre className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap p-3 text-ui-body leading-5">
          {diskVersion?.content ??
            (diskReadState === "missing"
              ? "The original file is missing."
              : diskReadState === "unreadable"
                ? "The disk version could not be read. You can still save your edits as a copy."
                : "Loading the disk version…")}
        </pre>
      </section>
    </div>
  );

  return (
    <Dialog open={Boolean(request)} onOpenChange={(open) => !open && close()}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] max-h-[min(42rem,90vh)] max-w-[min(58rem,94vw)] gap-0 overflow-hidden p-0">
        <DialogHeader className="gap-3 border-b border-[var(--border)] px-5 py-4 pr-12">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-muted)] text-[var(--primary)]">
              <IconDiffUnified size={18} aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <DialogTitle>Review external changes</DialogTitle>
              <DialogDescription>
                {diskReadState === "missing"
                  ? "This note was moved or deleted. Save your draft as a copy to keep it."
                  : "Your draft and the disk version overlap. Both are safe until you choose."}
              </DialogDescription>
            </div>
          </div>
          <div className="flex min-w-0 items-center gap-2 text-ui-meta">
            <IconFileText size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="shrink-0 font-semibold">{basename(path)}</span>
            <span className="min-w-0 truncate text-muted-foreground" title={path}>
              {getPathWithoutFilename(path)}
            </span>
          </div>
        </DialogHeader>

        <div className="min-h-0 overflow-y-auto px-5 py-4">
          {error ? (
            <Alert variant="destructive" className="mb-4">
              <AlertDescription>
                <div className="flex w-full items-center justify-between gap-4">
                  <span>{error}</span>
                  <Button type="button" size="xs" variant="outline" onClick={() => void loadDiskVersion()}>
                    Retry
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          ) : null}

          {diskVersion ? (
            <ConflictDiffBoundary key={path} fallback={plainVersions}>
              <Suspense fallback={plainVersions}>
                <MarkdownConflictDiff path={path} editorText={editorText} diskText={diskVersion.content} />
              </Suspense>
            </ConflictDiffBoundary>
          ) : (
            plainVersions
          )}
        </div>

        <DialogFooter className="flex-col gap-2 border-t border-[var(--border)] bg-[var(--muted)] px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <Button type="button" variant="ghost" onClick={close} disabled={Boolean(busyAction)}>
            <IconClockArrow aria-hidden="true" />
            Decide later
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              onClick={() => void saveCopyAndReload()}
              disabled={!buffers[path] || Boolean(busyAction)}
            >
              <IconCopy aria-hidden="true" />
              {busyAction === "copy" ? "Saving copy…" : "Save my edits as a copy"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => void reloadDiskVersion()}
              disabled={!diskVersion || Boolean(busyAction)}
            >
              <IconRefresh aria-hidden="true" />
              Use disk version
            </Button>
            <Button
              type="button"
              onClick={() => void keepEditorVersion()}
              disabled={!diskVersion?.version || Boolean(busyAction)}
            >
              <IconCheck aria-hidden="true" />
              {busyAction === "keep" ? "Saving…" : "Keep my edits"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
