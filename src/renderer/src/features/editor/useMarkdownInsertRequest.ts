import { revealPdfCitation } from "../files/revealPdfCitation";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import { useAtom, useStore } from "jotai";
import { useCallback, useEffect, type RefObject } from "react";
import { pdfLinkEditGateAtom } from "@renderer/store/workspaceTransitionStore";
import { markdownInsertRequestAtom } from "@renderer/store/markdownInsertStore";
import type { EditorView } from "@obim/editor/codemirror-view";
import { insertMarkdown } from "@obim/editor/markdownInsert";

export function useMarkdownInsertRequest(
  filePath: string,
  paneId: string,
  isMarkdown: boolean,
  viewRef: RefObject<EditorView | null>,
) {
  const store = useStore();
  const [request, setRequest] = useAtom(markdownInsertRequestAtom);
  const consume = useCallback(
    (view: EditorView) => {
      if (
        !request ||
        store.get(markdownInsertRequestAtom) !== request ||
        request.filePath !== filePath ||
        request.paneId !== paneId
      )
        return;
      // Consume even when a transition made this editor read-only since the menu opened.
      setRequest((current) => (current === request ? null : current));
      if (!isMarkdown) return;
      if ("citation" in request) {
        try {
          revealPdfCitation(view, request.citation);
        } catch (error) {
          store.set(addNotificationAtom, {
            id: crypto.randomUUID(),
            level: NotificationLevel.ERROR,
            title: "PDF citation",
            message: error instanceof Error ? error.message : String(error),
            timestamp: Date.now(),
            path: filePath,
          });
        }
      } else if (!store.get(pdfLinkEditGateAtom)) insertMarkdown(view, request.id);
    },
    [filePath, isMarkdown, paneId, request, setRequest, store],
  );
  useEffect(() => {
    if (viewRef.current) consume(viewRef.current);
  }, [consume, viewRef]);
  return consume;
}
