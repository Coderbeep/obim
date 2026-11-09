import { useEffect } from "react";
import { useStore } from "jotai";
import { readTextFile } from "@renderer/features/files/workspaceFileService";
import {
  runFileOperation,
  saveDirtyFileBuffer,
  waitForPendingFileSaves,
} from "@renderer/features/files/dirtyFileBuffers";
import { reconcileFileBuffer, recordFileConflict } from "@renderer/features/files/fileReconciliation";
import { fileBufferIdentitiesAtom, fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import {
  getWorkspaceTransitionGeneration,
  waitForEditorCompositions,
  waitForWorkspaceTransition,
} from "@renderer/store/workspaceTransitionStore";
import { isPathWithinBase } from "@shared/pathUtils";
import type { WorkspaceFileChange } from "@shared/workspace-change";

const matchesChange = (filePath: string, change: WorkspaceFileChange) =>
  !change.path || filePath === change.path || (change.kind === "rename" && isPathWithinBase(filePath, change.path));

export const useWorkspaceFileChanges = (enabled: boolean) => {
  const store = useStore();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let running = 0;
    const requested = new Map<string, { generation: number; identity: object }>();
    const inFlight = new Set<string>();
    const workspace = window.config?.getMainDirectoryPathSync?.();
    let cancel!: () => void;
    const cancellation = new Promise<void>((resolve) => {
      cancel = resolve;
    });
    const currentWorkspace = () => active && workspace === window.config?.getMainDirectoryPathSync?.();

    const pump = () => {
      for (const [path, request] of requested) {
        if (running >= 4) break;
        if (inFlight.has(path)) continue;
        running++;
        inFlight.add(path);
        void (async () => {
          await waitForWorkspaceTransition();
          await waitForEditorCompositions(cancellation);
          await waitForPendingFileSaves(path);
          if (!currentWorkspace() || store.get(fileBufferIdentitiesAtom)[path] !== request.identity) return;
          const transition = getWorkspaceTransitionGeneration();
          let merged = false;
          await runFileOperation(path, async () => {
            const valid = () =>
              currentWorkspace() &&
              requested.get(path) === request &&
              store.get(fileBufferIdentitiesAtom)[path] === request.identity &&
              transition === getWorkspaceTransitionGeneration();
            if (!valid()) return;
            // Atomic replacement and an in-place writer can briefly make a read unavailable.
            let result = await readTextFile(path);
            if (!result.success && valid()) result = await readTextFile(path);
            if (!valid()) return;
            if (!result.success) {
              recordFileConflict(
                store,
                path,
                "This open note is unavailable. Its editor content is preserved. " + result.error,
              );
              return;
            }
            const outcome = reconcileFileBuffer(store, path, result);
            merged = outcome === "merged";
          });
          if (merged && currentWorkspace()) {
            const buffer = store.get(fileBuffersByPathAtom)[path];
            if (buffer) await saveDirtyFileBuffer(store, path, buffer.editorText, undefined, true);
          }
        })()
          .catch((error) => {
            if (currentWorkspace() && store.get(fileBufferIdentitiesAtom)[path] === request.identity)
              recordFileConflict(store, path, String(error));
          })
          .finally(() => {
            if (requested.get(path) === request) requested.delete(path);
            inFlight.delete(path);
            running--;
            if (active) pump();
          });
      }
    };
    const enqueue = (paths: string[]) => {
      for (const path of paths) {
        const identity = store.get(fileBufferIdentitiesAtom)[path] ?? {};
        store.set(fileBufferIdentitiesAtom, (identities) => ({ ...identities, [path]: identity }));
        requested.set(path, { generation: (requested.get(path)?.generation ?? 0) + 1, identity });
      }
      pump();
    };
    const refresh = () => {
      store.set(reloadRevisionAtom, (revision) => revision + 1);
      enqueue(Object.keys(store.get(fileBuffersByPathAtom)));
    };
    const unsubscribe = window.api.onWorkspaceFilesChanged((changes) => {
      store.set(reloadRevisionAtom, (revision) => revision + 1);
      enqueue(
        Object.keys(store.get(fileBuffersByPathAtom)).filter((path) =>
          changes.some((change) => matchesChange(path, change)),
        ),
      );
    });
    window.addEventListener("focus", refresh);
    const visible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      cancel();
      requested.clear();
      unsubscribe();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [enabled, store]);
};
