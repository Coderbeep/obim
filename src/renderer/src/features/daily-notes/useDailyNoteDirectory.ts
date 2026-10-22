import { useEffect, useState } from "react";

import { APP_CONFIG_CHANGED_EVENT, getDailyNoteCreationDirectory } from "@renderer/config";

/** Follow the configured directory without allowing stale reads to replace a newer setting. */
export const useDailyNoteDirectory = (): string | null => {
  const [directory, setDirectory] = useState<string | null>(null);

  useEffect(() => {
    let revision = 0;
    let disposed = false;
    const refresh = () => {
      const request = ++revision;
      void getDailyNoteCreationDirectory().then((value) => {
        if (!disposed && request === revision) setDirectory(value);
      });
    };
    const onConfigChange = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key === "dailyNoteCreationDirectory") refresh();
    };
    window.addEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
    refresh();
    return () => {
      disposed = true;
      revision += 1;
      window.removeEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
    };
  }, []);

  return directory;
};
