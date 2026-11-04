import { useEffect, useState } from "react";
import { APP_CONFIG_CHANGED_EVENT, getTaskBoardHideCompletedAfterDays } from "@renderer/config";
import type { TaskBoardHideCompletedAfterDays } from "@shared/config";

export const useTaskBoardHideCompletedAfterDays = () => {
  const [days, setDays] = useState<TaskBoardHideCompletedAfterDays>(0);
  useEffect(() => {
    let revision = 0;
    let disposed = false;
    const refresh = () => {
      const request = ++revision;
      void getTaskBoardHideCompletedAfterDays().then((value) => {
        if (!disposed && request === revision) setDays(value);
      });
    };
    const onConfigChange = (event: Event) => {
      if ((event as CustomEvent<{ key?: string }>).detail?.key === "taskBoardHideCompletedAfterDays") refresh();
    };
    window.addEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
    refresh();
    return () => {
      disposed = true;
      window.removeEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
    };
  }, []);
  return days;
};
