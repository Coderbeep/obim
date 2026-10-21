import { useStore } from "jotai";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { saveWorkspaceViewPositionAtom, saveWorkspaceSessionViewPositionAtom } from "@renderer/store/editorTabStore";
import {
  workspaceViewPositionsAtom,
  workspaceSessionViewPositionsAtom,
  type WorkspaceViewPosition,
} from "@renderer/store/workspaceViewStateStore";
import type { WorkspaceSessionViewPosition } from "@shared/workspace-session";

export const CAPTURE_WORKSPACE_VIEW_POSITIONS = "obim:capture-workspace-view-positions";

/** Capture mounted views before the close guard saves its final session snapshot. */
export const captureWorkspaceViewPositions = () => window.dispatchEvent(new Event(CAPTURE_WORKSPACE_VIEW_POSITIONS));

export const useWorkspaceViewPositionCapture = (capture: () => void) => {
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleCapture = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      captureRef.current();
    }, 200);
  }, []);
  useEffect(() => {
    const captureNow = () => captureRef.current();
    window.addEventListener(CAPTURE_WORKSPACE_VIEW_POSITIONS, captureNow);
    return () => {
      window.removeEventListener(CAPTURE_WORKSPACE_VIEW_POSITIONS, captureNow);
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, []);
  return scheduleCapture;
};

export const useWorkspaceViewPosition = (tabId: string | undefined, resourceKey: string) => {
  const store = useStore();
  // Restoration is a mount-time snapshot; saving must not make a mounted viewer jump.
  const initialPosition = useMemo(
    () => (tabId ? store.get(workspaceViewPositionsAtom)[tabId]?.[resourceKey] : undefined),
    [store, tabId, resourceKey],
  );
  const initialSessionPosition = useMemo(
    () => (tabId ? store.get(workspaceSessionViewPositionsAtom)[tabId]?.[resourceKey] : undefined),
    [store, tabId, resourceKey],
  );
  const savePosition = useCallback(
    (position: WorkspaceViewPosition) => {
      if (tabId) store.set(saveWorkspaceViewPositionAtom, { tabId, resourceKey, position });
    },
    [store, tabId, resourceKey],
  );
  const saveSessionPosition = useCallback(
    (position: WorkspaceSessionViewPosition) => {
      if (tabId) store.set(saveWorkspaceSessionViewPositionAtom, { tabId, resourceKey, position });
    },
    [store, tabId, resourceKey],
  );
  return { initialPosition, initialSessionPosition, savePosition, saveSessionPosition };
};
