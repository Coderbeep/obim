import { atom } from "jotai";
import { APP_CONFIG_CHANGED_EVENT, getAppleCalendarEnabled, getAppleCalendarPreferences } from "@renderer/config";
import { isAppleCalendarPreferences, type ConfigKey } from "@shared/config";

function calendarConfigAtom<T>(key: ConfigKey, read: () => Promise<T>, accepts: (value: unknown) => value is T) {
  const setting = atom<T | undefined>(undefined);
  setting.onMount = (setValue) => {
    let applyInitialValue = true;
    const onConfigChange = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: unknown }>).detail;
      if (detail?.key !== key || !accepts(detail.value)) return;
      applyInitialValue = false;
      setValue(detail.value);
    };
    window.addEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
    void read().then((value) => {
      if (applyInitialValue) setValue(value);
    });
    return () => {
      applyInitialValue = false;
      window.removeEventListener(APP_CONFIG_CHANGED_EVENT, onConfigChange);
    };
  };
  return setting;
}

export const appleCalendarEnabledAtom = calendarConfigAtom(
  "appleCalendarEnabled",
  getAppleCalendarEnabled,
  (v): v is boolean => typeof v === "boolean",
);
export const appleCalendarPreferencesAtom = calendarConfigAtom(
  "appleCalendarPreferences",
  getAppleCalendarPreferences,
  isAppleCalendarPreferences,
);

/** Keep inspector browsing through host remounts without persisting it across restarts. */
export const inspectorCalendarViewAtom = atom<{
  workspacePath: string;
  selectedDate: Date;
} | null>(null);
