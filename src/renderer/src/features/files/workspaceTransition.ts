import type { useStore } from "jotai";
import type { WorkspaceSelectionResult } from "@shared/config";
import { fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { flushWorkspaceSessionAtom } from "@renderer/store/workspaceViewStateStore";
import {
  beginWorkspaceTransition,
  waitForWorkspaceActivity,
  type WorkspaceTransitionLease,
  WORKSPACE_TRANSITION_MESSAGE,
} from "@renderer/store/workspaceTransitionStore";
import { hasPendingFileSaves, saveDirtyFileBuffers, waitForPendingFileSaves } from "./dirtyFileBuffers";
import { saveFile } from "./workspaceFileService";

type Store = ReturnType<typeof useStore>;

// Switching freezes edits under a lease. Closing stays editable until the last check.
const drainWorkspaceWrites = async (store: Store, lease?: WorkspaceTransitionLease) => {
  await window.api.cancelGitSync?.();
  for (const wait of [waitForWorkspaceActivity, waitForPendingFileSaves]) {
    if (lease) {
      await Promise.race([wait(), lease.cancellation]);
      if (lease.cancelled) return;
    } else await wait();
  }
  const saved = await saveDirtyFileBuffers(
    store,
    undefined,
    lease ? (path, content, version) => saveFile(path, content, version, lease) : undefined,
  );
  if (!lease || saved.success) await waitForPendingFileSaves();
  return saved;
};

const workspaceIsSaved = (store: Store) =>
  !hasPendingFileSaves() &&
  Object.values(store.get(fileBuffersByPathAtom)).every((buffer) => buffer.savedText === buffer.editorText);

export const prepareWorkspaceClose = async (store: Store) => {
  const saved = await drainWorkspaceWrites(store);
  await store
    .get(flushWorkspaceSessionAtom)?.()
    .catch((error) => console.error("Could not save reading positions before close:", error));
  return Boolean(saved?.success && workspaceIsSaved(store));
};

export const switchWorkspaceSafely = async (
  store: Store,
  selectWorkspace: () => Promise<WorkspaceSelectionResult>,
  onSelected: () => void,
  retainUntilReload = true,
): Promise<WorkspaceSelectionResult> => {
  // Save the departing root's locations before the transition freezes writes or selects another root.
  const flushSession = store.get(flushWorkspaceSessionAtom);
  if (flushSession)
    await flushSession().catch((error) =>
      console.error("Could not save reading positions before workspace switch:", error),
    );
  const lease = beginWorkspaceTransition(store, "Switching workspace…");
  if (!lease) return { status: "error", error: WORKSPACE_TRANSITION_MESSAGE };
  let selected = false;
  try {
    const saved = await drainWorkspaceWrites(store, lease);
    if (!saved) return { status: "cancelled" };
    if (!saved.success) return { status: "error", error: saved.error };
    if (!workspaceIsSaved(store)) {
      return { status: "error", error: "There are unsaved changes. Save them before switching workspaces." };
    }
    if (!lease.commit()) return { status: "cancelled" };
    const result = await selectWorkspace();
    if (result.status === "selected") {
      selected = true;
      onSelected();
    }
    return result;
  } catch (error) {
    return { status: "error", error: error instanceof Error ? error.message : String(error) };
  } finally {
    // Once the root is committed, the old renderer must never accept another write.
    if (!selected || !retainUntilReload) lease.release();
  }
};
