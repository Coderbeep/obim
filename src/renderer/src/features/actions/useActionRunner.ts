import { useStore } from "jotai";
import { useCallback } from "react";

import { filterTopLevelItems } from "@renderer/features/files/fileTreeUtils";
import { actionRunnerRequestAtom } from "@renderer/store/actionRunnerStore";
import { isVisibleAtom } from "@renderer/store/SearchWindowStore";
import type { FileItem } from "@shared/file-item";

export const useActionRunner = () => {
  const store = useStore();

  const openMoveToFolder = useCallback(
    (targets: FileItem[], options?: { withPdfNotes?: boolean }) => {
      const topLevelTargets = filterTopLevelItems(targets);
      if (!topLevelTargets.length) return;
      store.set(isVisibleAtom, false);
      store.set(actionRunnerRequestAtom, {
        view: "move-to-folder",
        targets: topLevelTargets,
        returnToCommands: false,
        ...(options?.withPdfNotes ? { withPdfNotes: true } : {}),
      });
    },
    [store],
  );

  return { openMoveToFolder };
};
