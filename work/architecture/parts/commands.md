# Commands and feedback · `commands`

[Map](../README.md) · [File index](../inventory.md) · [menu](../flows.md#menu) · [daily note](../flows.md#daily-note) · [Decisions](../simplification.md#boundaries)

Own command discoverability, input routing, context requests and feedback delivery. Each feature owns whether its action is valid and how failure is recovered. [design](design.md) owns shared paint.

## Start here

1. [`src/shared/keyboard-shortcuts.ts`](../../../src/shared/keyboard-shortcuts.ts) `SHORTCUT_COMMANDS`, `matchesShortcut` and `shortcutBindingError` define bindings. `shared/keyboardShortcuts.ts` in renderer publishes overrides.
2. [`src/renderer/src/app/useGlobalShortcuts.ts`](../../../src/renderer/src/app/useGlobalShortcuts.ts) Follow capture and bubble and the editable-target guard. Main `app-window.ts` intercepts tab and zoom input separately.
3. [`src/renderer/src/features/actions/actionCommands.ts`](../../../src/renderer/src/features/actions/actionCommands.ts) `createActionCommands` and `rankActionCommands` build results. `ActionRunner.tsx` dispatches with current context and composes the Git-owned descriptors from [`useGitActionCommands.ts`](../../../src/renderer/src/features/git/useGitActionCommands.ts).
4. [`src/renderer/src/features/context-menu/ContextMenuHost.tsx`](../../../src/renderer/src/features/context-menu/ContextMenuHost.tsx) `run` clears captured state before invoking. `features/notifications/NotificationHost.tsx` handles feedback.

See `store/{actionRunnerStore,contextMenuStore,NotificationsStore,markdownInsertStore,SearchWindowStore,editorOverlayStore}.ts`, `shared/{contextMenu,actionLabels,markdownInsertOptions}.ts`, `features/actions/{useActionRunner,moveToFolder,CreateTaskAction,ImportArticleAction}*`, `features/files/menus/*`, `app/{KeyboardShortcutSettings,ShortcutHelpCard,StatusBar,AppErrorBoundary}*`. `src/shared/{tab-shortcuts,zoom-shortcuts}.ts` supply contracts. [search](search.md) owns queries and editor suggestions.

## State and contracts

Shortcut changes go through saved overrides and `keyboard-shortcuts-changed`. `useGlobalShortcuts` records already-owned Escapes during capture. Two eligible Escapes within 600 ms can exit focus. Unmount removes both listeners. Main routes focused PDF zoom separately from persisted window zoom. CodeMirror receives an injected matcher. Avoid double handling.

`contextMenuRequestAtom` holds position, origin and callbacks only while open. `shared/ui/menu-navigation.ts` scopes item focus to the nearest menu. `NotificationLevel.ERROR` uses alert, other messages status. `addNotificationAtom` and `updateNotificationAtom` feed a host that clears timers on unmount, retains zero-timeout notices and dismisses actions in finally. Failed actions need their own error reporting. Render failures use `AppErrorBoundary` and reload, a different recovery path.

Git command eligibility, descriptions and operations belong to the Git hook. The runner supplies the active file, whether the command list is open, and its close callback. Other palette views do not read or watch Git status. Closing before asynchronous work preserves focus handoff. Operation feedback remains available through notifications.

## Change guide

Change actions shared by note tabs and headers in [`useNoteTabMenu.ts`](../../../src/renderer/src/features/files/menus/useNoteTabMenu.ts). [`useFileHeaderMenu.ts`](../../../src/renderer/src/features/files/menus/useFileHeaderMenu.ts) adds rename, positions the menu and supplies PDF open and reveal callbacks only for pane headers. Explorer multi-selection and grouped PDF moves stay in `useFileMenu.ts`. Pure [`fileMenuEntries.ts`](../../../src/renderer/src/features/files/menus/fileMenuEntries.ts) builds copy, single bookmark toggle and batch bookmark entries. Hooks retain target resolution and menu ordering. Batch counts and callbacks preserve file duplicates and order after excluding directories. Single toggles retain the original target and pane metadata.

File menus call `openMoveToFolder` from `useActionRunner.ts`. Escape closes that picker. Moves from the palette set `returnToCommands` in `ActionRunner.tsx` so Escape returns to the command list.

For another alias for Today, change the relevant command metadata and ranking test. Keep `openDailyNote` and file creation unchanged. A new keyboard binding also crosses the shared command table, validation, settings display and one input owner. Native interception requires matching preload events. For retry notifications keep callbacks current after moves.

## Verification

Check disabled contexts, nested Escape, editing text, focus return, exactly one dispatch and clearing stale callbacks. Browser simulations cannot guarantee native accelerator precedence.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/action-runner.vitest.tsx tests/global-shortcuts.vitest.tsx tests/keyboard-shortcut-settings.vitest.tsx tests/focus-escape-interactions.vitest.tsx tests/file-explorer/context-menu.vitest.tsx tests/file-explorer/file-menus.vitest.tsx tests/notification-host.vitest.tsx tests/tab-shortcuts.test.ts tests/zoom-shortcuts.test.ts
```
