# Commands and feedback · `commands`

[Map](../README.md) · [File index](../inventory.md) · [menu](../flows.md#menu) · [daily note](../flows.md#daily-note) · [Later work](../simplification.md#boundaries)

Own command discoverability, input routing, context requests and feedback delivery. Each feature owns whether its action is valid and how failure is recovered. [design](design.md) owns shared paint.

## Start here

1. [`src/shared/keyboard-shortcuts.ts`](../../../src/shared/keyboard-shortcuts.ts) `SHORTCUT_COMMANDS`, `matchesShortcut` and `shortcutBindingError` define bindings. `shared/keyboardShortcuts.ts` in renderer publishes overrides.
2. [`src/renderer/src/app/useGlobalShortcuts.ts`](../../../src/renderer/src/app/useGlobalShortcuts.ts) Follow capture and bubble and the editable-target guard. Main `app-window.ts` intercepts tab and zoom input separately.
3. [`src/renderer/src/features/actions/actionCommands.ts`](../../../src/renderer/src/features/actions/actionCommands.ts) `createActionCommands` and `rankActionCommands` build results. `ActionRunner.tsx` dispatches with current context.
4. [`src/renderer/src/features/context-menu/ContextMenuHost.tsx`](../../../src/renderer/src/features/context-menu/ContextMenuHost.tsx) `run` clears captured state before invoking. `features/notifications/NotificationHost.tsx` handles feedback.

See `store/{actionRunnerStore,contextMenuStore,NotificationsStore,markdownInsertStore,SearchWindowStore,editorOverlayStore}.ts`, `shared/{contextMenu,actionLabels,markdownInsertOptions}.ts`, `features/actions/{useActionRunner,moveToFolder,CreateTaskAction,ImportArticleAction}*`, `features/files/menus/*`, `app/{KeyboardShortcutSettings,ShortcutHelpCard,StatusBar,AppErrorBoundary}*`. `src/shared/{tab-shortcuts,zoom-shortcuts}.ts` supply contracts. [search](search.md) owns queries and editor suggestions.

## State and contracts

Shortcut changes go through saved overrides and `keyboard-shortcuts-changed`. `useGlobalShortcuts` records already-owned Escapes during capture. Two eligible Escapes within 600 ms can exit focus. Unmount removes both listeners. Main routes focused PDF zoom separately from persisted window zoom. CodeMirror receives an injected matcher. Avoid double handling.

`contextMenuRequestAtom` holds position, origin and callbacks only while open. `shared/ui/menu-navigation.ts` scopes item focus to the nearest menu. `NotificationLevel.ERROR` uses alert, other messages status. `addNotificationAtom` and `updateNotificationAtom` feed a host that clears timers on unmount, retains zero-timeout notices and dismisses actions in finally. Failed actions need their own error reporting. Render failures use `AppErrorBoundary` and reload, a different recovery path.

## Change guide

For another alias for Today, change the relevant command metadata and ranking test. Keep `openDailyNote` and file creation unchanged. A new keyboard binding also crosses the shared command table, validation, settings display and one input owner. Native interception requires matching preload events. For retry notifications keep callbacks current after moves.

## Verification

Check disabled contexts, nested Escape, editing text, focus return, exactly one dispatch and clearing stale callbacks. Browser simulations cannot guarantee native accelerator precedence.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/action-runner.vitest.tsx tests/global-shortcuts.vitest.tsx tests/keyboard-shortcut-settings.vitest.tsx tests/focus-escape-interactions.vitest.tsx tests/file-explorer/context-menu.vitest.tsx tests/notification-host.vitest.tsx tests/tab-shortcuts.test.ts tests/zoom-shortcuts.test.ts
```
