import { atom, useAtomValue } from "jotai";

import { APP_CONFIG_CHANGED_EVENT, getDailyNoteCreationDirectory } from "@renderer/config";

const dailyNoteDirectoryAtom = atom<string | null>(null);

dailyNoteDirectoryAtom.onMount = (setDirectory) => {
  let revision = 0;
  const refresh = () => {
    const request = ++revision;
    void getDailyNoteCreationDirectory().then((value) => {
      if (request === revision) setDirectory(value);
    });
  };
  const onConfigChange = (event: Event) => {
    const detail = (event as CustomEvent<{ key?: string }>).detail;
    if (detail?.key === "dailyNoteCreationDirectory") refresh();
  };
  window.addEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
  refresh();
  return () => {
    revision += 1;
    window.removeEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
  };
};

export const useDailyNoteDirectory = () => useAtomValue(dailyNoteDirectoryAtom);
