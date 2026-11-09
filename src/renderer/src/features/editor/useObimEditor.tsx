import { saveDirtyFileBuffer } from "@renderer/features/files/dirtyFileBuffers";
import { waitForBackgroundWorkspaceOperation } from "@renderer/store/workspaceTransitionStore";
import { fileBufferIdentitiesAtom, fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { fileSaveStatesByPathAtom } from "@renderer/store/fileSaveStore";
import { useStore } from "jotai";
import debounce from "lodash/debounce";
import { useCallback, useEffect, useMemo } from "react";

const AUTOSAVE_DELAY_MS = 2000;
const AUTOSAVE_MAX_WAIT_MS = 10000;

export const useObimEditor = (filePath?: string) => {
  const store = useStore();
  const debouncedSave = useMemo(
    () =>
      debounce(
        async (path: string, content: string) => {
          const identity = store.get(fileBufferIdentitiesAtom)[path] ?? {};
          store.set(fileBufferIdentitiesAtom, (identities) => ({ ...identities, [path]: identity }));
          if (await waitForBackgroundWorkspaceOperation()) {
            const currentPath = Object.entries(store.get(fileBufferIdentitiesAtom)).find(
              ([, value]) => value === identity,
            )?.[0];
            if (!currentPath) return;
            path = currentPath;
            content = store.get(fileBuffersByPathAtom)[path]?.editorText ?? content;
          }
          const buffer = store.get(fileBuffersByPathAtom)[path];
          if (!buffer || buffer.editorText !== content || buffer.savedText === content) return;
          await saveDirtyFileBuffer(store, path, content, undefined, true);
        },
        AUTOSAVE_DELAY_MS,
        { maxWait: AUTOSAVE_MAX_WAIT_MS },
      ),
    [store],
  );

  useEffect(() => {
    if (!filePath) return;
    const schedule = () => {
      const buffer = store.get(fileBuffersByPathAtom)[filePath];
      const phase = store.get(fileSaveStatesByPathAtom)[filePath]?.phase;
      if (
        buffer &&
        buffer.editorText !== buffer.savedText &&
        phase !== "conflict" &&
        phase !== "error" &&
        phase !== "saving"
      )
        debouncedSave(filePath, buffer.editorText);
    };
    schedule();
    const unsubscribeBuffer = store.sub(fileBuffersByPathAtom, schedule);
    const unsubscribeStatus = store.sub(fileSaveStatesByPathAtom, schedule);
    return () => {
      unsubscribeBuffer();
      unsubscribeStatus();
    };
  }, [store, filePath, debouncedSave]);

  useEffect(
    () => () => {
      debouncedSave.flush();
      debouncedSave.cancel();
    },
    [debouncedSave],
  );

  const queueAutoSave = useCallback((path: string, content: string) => debouncedSave(path, content), [debouncedSave]);
  return { queueAutoSave };
};
