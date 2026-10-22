import { useAtomValue } from "jotai";
import { useEffect, useMemo, useRef, useState } from "react";

import { workspaceFilesAtom } from "@renderer/store/fileExplorerStore";
import { openWorkspaceItemsByKeyAtom } from "@renderer/store/workspaceResourceStore";
import { isFileWorkspaceItem, type DailyNoteDayWorkspaceItem } from "@shared/workspace";
import { DailyNoteEmptyState } from "./DailyNoteEmptyState";
import { DailyNoteNavigation } from "./DailyNoteNavigation";
import { useDailyNoteOpen } from "./useDailyNoteOpen";
import "./DailyNoteDayView.css";

/** A real date in a regular tab, with no backing file or editable buffer until Create. */
export function DailyNoteDayView({
  item,
  paneId,
  tabId,
}: {
  item: DailyNoteDayWorkspaceItem;
  paneId: string;
  tabId?: string;
}) {
  const openDailyNote = useDailyNoteOpen();
  const files = useAtomValue(workspaceFilesAtom);
  const retainedItems = useAtomValue(openWorkspaceItemsByKeyAtom);
  const date = useMemo(() => new Date(`${item.date}T12:00:00`), [item.date]);
  const [pending, setPending] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const mounted = useRef(true);
  const currentKey = useRef(item.key);
  currentKey.current = item.key;
  const resolvedKey = useRef<string | null>(null);
  const hasFile =
    files.some((file) => !file.isDirectory && file.relativePath.replaceAll("\\", "/") === item.relativePath) ||
    Object.values(retainedItems).some(
      (retained) =>
        isFileWorkspaceItem(retained) && retained.file.relativePath.replaceAll("\\", "/") === item.relativePath,
    );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setError(null);
    resolvedKey.current = null;
  }, [item.key]);

  const move = async (next: Date, createIfMissing = false, replaceDateView = false) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setCreating(createIfMissing);
    setError(null);
    try {
      const opened = await openDailyNote(next, item.directory, {
        paneId,
        targetTabId: tabId,
        openInNewTab: false,
        createIfMissing,
        ...(createIfMissing || replaceDateView ? { skipHistoryPush: true } : {}),
      });
      if (!opened && createIfMissing && mounted.current && currentKey.current === item.key)
        setError("The daily note could not be created. Please try again.");
    } finally {
      pendingRef.current = false;
      if (mounted.current) {
        setPending(false);
        setCreating(false);
      }
    }
  };
  const moveRef = useRef(move);
  moveRef.current = move;
  // A file created in another view, or discovered after session restoration, uses the normal editor.
  useEffect(() => {
    if (!hasFile || pending || resolvedKey.current === item.key) return;
    resolvedKey.current = item.key;
    void moveRef.current(date, false, true);
  }, [date, hasFile, item.key, pending]);

  return (
    <section className="daily-note-day-view daily-note-editor" aria-label="Empty daily note day" aria-busy={pending}>
      <DailyNoteNavigation date={date} disabled={pending} onNavigate={(next) => void move(next)} />
      <DailyNoteEmptyState date={date} disabled={pending} creating={creating} onCreate={() => void move(date, true)} />
      {error && (
        <p className="daily-note-day-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
