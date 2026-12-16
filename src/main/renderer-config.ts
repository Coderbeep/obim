import {
  isAppTheme,
  isAppleCalendarPreferences,
  isFocusModeLayout,
  isSidebarPlacement,
  isTaskBoardHideCompletedAfterDays,
  normalizeCreationDirectory,
  normalizeZoomFactor,
  type ConfigKey,
} from "@shared/config";
import { isShortcutOverrides } from "@shared/keyboard-shortcuts";

const isCreationDirectory = (value: unknown) => normalizeCreationDirectory(value) !== null;
const isBoolean = (value: unknown) => typeof value === "boolean";

// A key becomes writable only when it has its own validator.
const validators = {
  dailyNoteCreationDirectory: isCreationDirectory,
  taskCreationDirectory: isCreationDirectory,
  appleCalendarEnabled: isBoolean,
  appleCalendarPreferences: isAppleCalendarPreferences,
  keyboardShortcuts: isShortcutOverrides,
  focusModeLayout: isFocusModeLayout,
  taskBoardOpenMode: (value) => value === "tab" || value === "hover",
  taskBoardHideCompletedAfterDays: isTaskBoardHideCompletedAfterDays,
  showWindowControls: isBoolean,
  theme: isAppTheme,
  sidebarPlacement: isSidebarPlacement,
  zoomFactor: (value) => normalizeZoomFactor(value) !== null,
} satisfies Partial<Record<ConfigKey, (value: unknown) => boolean>>;

const isWritableKey = (key: unknown): key is keyof typeof validators =>
  typeof key === "string" && Object.hasOwn(validators, key);

export function assertRendererConfigKey(key: unknown): asserts key is ConfigKey {
  if (key !== "mainDirectory" && key !== "recentWorkspaces" && !isWritableKey(key))
    throw new TypeError("This setting is not exposed to the renderer.");
}

export function validateRendererConfigUpdate(key: unknown, value: unknown): ConfigKey {
  if (!isWritableKey(key)) throw new TypeError("This setting must use its dedicated application action.");
  if (!validators[key](value)) throw new TypeError("Invalid setting value.");
  return key;
}
