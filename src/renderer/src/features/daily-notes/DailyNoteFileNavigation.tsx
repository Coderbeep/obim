import { isSameDay } from "date-fns";
import { useEffect, useRef, useState } from "react";

import { DailyNoteNavigation } from "./DailyNoteNavigation";
import { useDailyNoteOpen } from "./useDailyNoteOpen";

export function DailyNoteFileNavigation({
  date,
  directory,
  paneId,
  tabId,
}: {
  date: Date;
  directory: string;
  paneId: string;
  tabId?: string;
}) {
  const openDailyNote = useDailyNoteOpen();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const navigate = async (next: Date) => {
    if (pendingRef.current || isSameDay(date, next)) return;
    pendingRef.current = true;
    setPending(true);
    try {
      await openDailyNote(next, directory, { paneId, targetTabId: tabId, openInNewTab: false });
    } finally {
      pendingRef.current = false;
      if (mounted.current) setPending(false);
    }
  };

  return <DailyNoteNavigation date={date} disabled={pending} onNavigate={(next) => void navigate(next)} />;
}
