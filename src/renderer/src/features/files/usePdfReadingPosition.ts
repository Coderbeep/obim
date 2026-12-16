import { useLayoutEffect, useRef } from "react";
import {
  useWorkspaceViewPosition,
  useWorkspaceViewPositionCapture,
} from "@renderer/features/workspace/useWorkspaceViewPosition";
import type { PdfViewPosition } from "@renderer/store/workspaceViewStateStore";
import { createFileWorkspaceItemKey } from "@shared/workspace";

export interface PdfRestoration {
  restoredPage: number | undefined;
  restoredView: Partial<Pick<PdfViewPosition, "scale" | "spreadMode" | "zoomMode">> | undefined;
  savedPosition: PdfViewPosition | undefined;
  initialPage: number | undefined;
}
interface Options {
  tabId: string | undefined;
  path: string;
  initialPage: number | undefined;
  initialViewState: PdfRestoration["restoredView"];
  readPosition: () => PdfViewPosition | undefined;
}
export const usePdfReadingPosition = ({ tabId, path, initialPage, initialViewState, readPosition }: Options) => {
  const { initialPosition, initialSessionPosition, savePosition, saveSessionPosition } = useWorkspaceViewPosition(
    tabId,
    createFileWorkspaceItemKey(path),
  );
  const savedPosition =
    initialPosition?.kind === "pdf"
      ? initialPosition
      : initialSessionPosition?.kind === "pdf"
        ? initialSessionPosition
        : undefined;
  const record = { readPosition, savePosition, saveSessionPosition };
  const committed = useRef<typeof record | null>(null);
  const capture = (entry: typeof record | null) => {
    const position = entry?.readPosition();
    if (!position || !entry) return;
    entry.savePosition(position);
    const clamp = (value: number) => Math.min(1, Math.max(0, value));
    entry.saveSessionPosition({
      ...position,
      anchor: { ...position.anchor, pageX: clamp(position.anchor.pageX), pageY: clamp(position.anchor.pageY) },
    });
  };
  // Cleanup runs before publishing the next committed reader and matching writers.
  useLayoutEffect(() => {
    return () => capture(committed.current);
  }, [savePosition, saveSessionPosition]);
  useLayoutEffect(() => {
    committed.current = record;
  });
  const scheduleCapture = useWorkspaceViewPositionCapture(() => capture(committed.current));
  return {
    restoration: {
      restoredPage: initialPage ?? savedPosition?.anchor.pageNumber ?? savedPosition?.page,
      restoredView: initialViewState ?? savedPosition,
      savedPosition,
      initialPage,
    },
    scheduleCapture,
  };
};
