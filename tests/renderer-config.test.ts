import { expect, it } from "vitest";
import { assertRendererConfigKey, validateRendererConfigUpdate } from "../src/main/renderer-config";
import { DEFAULT_APPLE_CALENDAR_PREFERENCES as prefs } from "../src/shared/config";
it.each([
  "mainDirectory",
  "recentWorkspaces",
  "gitAutoSyncByWorkspace",
  "gitSyncOutcomesByWorkspace",
  "gitAutoSyncIntervalMinutes",
  "__proto__",
  "unknown",
])("does not let generic renderer writes change %s", (key) =>
  expect(() => validateRendererConfigUpdate(key, {})).toThrow(),
);
it.each(["gitAutoSyncByWorkspace", "gitSyncOutcomesByWorkspace", "constructor", "unknown"])(
  "hides internal configuration key %s",
  (key) => expect(() => assertRendererConfigKey(key)).toThrow(),
);
it.each([
  ["keyboardShortcuts", { "new-note": ["Mod+Alt+N"], bold: [] }],
  ["theme", "dark"],
  ["focusModeLayout", "all-panes"],
  ["focusModeLayout", "active-pane"],
  ["taskBoardHideCompletedAfterDays", 0],
  ["taskBoardHideCompletedAfterDays", 1],
  ["taskBoardHideCompletedAfterDays", 7],
  ["taskBoardHideCompletedAfterDays", 30],
  ["appleCalendarEnabled", true],
  ["appleCalendarEnabled", false],
  ["appleCalendarPreferences", prefs],
  ["appleCalendarPreferences", { ...prefs, visibleCalendarIds: [], allowEditing: false }],
  ["sidebarPlacement", "explorer-left"],
  ["zoomFactor", 1.5],
])("validates public setting %s", (key, value) => expect(validateRendererConfigUpdate(key, value)).toBe(key));
it.each([
  ["keyboardShortcuts", { "new-note": "Mod+N" }],
  ["keyboardShortcuts", { unknown: ["Mod+N"] }],
  ["theme", "execute"],
  ["focusModeLayout", "unknown"],
  ["focusModeLayout", null],
  ["taskBoardHideCompletedAfterDays", -1],
  ["taskBoardHideCompletedAfterDays", 14],
  ["taskBoardHideCompletedAfterDays", "7"],
  ["taskBoardHideCompletedAfterDays", null],
  ["taskCreationDirectory", "/outside"],
  ["zoomFactor", {}],
  ["showWindowControls", 1],
  ["appleCalendarEnabled", "false"],
  ["appleCalendarEnabled", 1],
  ["appleCalendarPreferences", { ...prefs, allowEditing: "false" }],
  ["appleCalendarPreferences", { ...prefs, visibleCalendarIds: ["same", "same"] }],
  ["appleCalendarPreferences", { ...prefs, defaultCalendarId: "" }],
])("rejects malformed setting %s", (key, value) => expect(() => validateRendererConfigUpdate(key, value)).toThrow());

it("exposes the persisted Apple Calendar switch to the renderer", () => {
  expect(() => assertRendererConfigKey("appleCalendarEnabled")).not.toThrow();
});

it("accepts only supported task opening modes", () => {
  expect(validateRendererConfigUpdate("taskBoardOpenMode", "tab")).toBe("taskBoardOpenMode");
  expect(validateRendererConfigUpdate("taskBoardOpenMode", "hover")).toBe("taskBoardOpenMode");
  expect(() => validateRendererConfigUpdate("taskBoardOpenMode", "external")).toThrow();
});

it.each(["taskCreationDirectory", "dailyNoteCreationDirectory"])("allows root and nested paths for %s", (key) => {
  for (const value of ["", "Notes/Work"]) expect(validateRendererConfigUpdate(key, value)).toBe(key);
  for (const value of ["../Notes", 1]) expect(() => validateRendererConfigUpdate(key, value)).toThrow();
});

it.each(["mainDirectory", "recentWorkspaces"])("keeps %s readable through the generic API", (key) => {
  expect(() => assertRendererConfigKey(key)).not.toThrow();
  expect(() => validateRendererConfigUpdate(key, 1)).toThrow();
});

it.each(["constructor", "toString", "__proto__"])("rejects object prototype key %s for reads and writes", (key) => {
  expect(() => assertRendererConfigKey(key)).toThrow();
  expect(() => validateRendererConfigUpdate(key, 1)).toThrow();
});
