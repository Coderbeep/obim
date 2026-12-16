# Settings and persistence · `settings`

[Map](../README.md) · [File index](../inventory.md) · [switch](../flows.md#switch) · [daily note](../flows.md#daily-note) · [Decisions](../simplification.md#directory)

Own preference scope, defaults, validation, migration and propagation. [workspace](workspace.md) owns session snapshots. Task, Git and provider code own the semantics of their settings.

## Start here

1. [`src/shared/config.ts`](../../../src/shared/config.ts) Start at `AppConfig`, default constants and normalization functions.
2. [`src/main/app-config.ts`](../../../src/main/app-config.ts) `ConfigManager` selects the root, exposes dedicated actions and detects changed keys. Compare `renderer-config.ts` allowlists.
3. [`src/renderer/src/config.ts`](../../../src/renderer/src/config.ts) `updateConfig` dispatches `APP_CONFIG_CHANGED_EVENT` after persistence. `app/SettingsDialog.tsx` and individual settings panels consume these APIs.

Follow `config-persistence.ts`, `workspace-migrations.ts`, `src/preload/index.ts` (`config`), `app/{theme,sidebarPlacement,layoutPreferences,useFocusModeLayout}.ts`, `store/explorerSortStore.ts`, `features/files/notePdfPreferences.ts`. `SettingsPrimitives` and dropdowns are presentation. Dedicated panels delegate to [agent](agent.md), [calendar](calendar.md), [reminders](reminders.md), [commands](commands.md) and [git](git.md).

## State and contracts

`userData/config.json` holds device settings and root selection, including up to six recent paths on selection. `mutateConfiguration` queues read/modify/replace, backs up the previous object to `.bak` and renames a synced temporary. Reads try committed primary then backup, default only on both missing, preserve double failure. `ConfigManager.onConfigChange` is main-local. Its generation advances on `mainDirectory` change. `selectRecentWorkspace` checks membership and availability. Selection and startup remove obsolete `.obim/fields.json` with directory symlink checks. Startup also removes deprecated sources settings.

`assertRendererConfigKey` and `validateRendererConfigUpdate` distinguish read-only keys from updates. Device defaults include `Tasks`, root daily directory, all panes and empty shortcut overrides. `readCreationDirectory` falls back on invalid or failed reads. Renderer custom events are window-local, keyboard changes also have preload events. Theme reads synchronous config with legacy localStorage fallback. Layout, explorer sort and export have localStorage paths. Workspace `.obim/bookmarks.json`, `.todo/taskboard.json`, hashed session files and provider checkpoints have different owners and lifetimes.

## Change guide

To change a default daily folder, start with the shared constant and normalization tests. Check `ConfigManager.getDefaultConfigValue`, `readCreationDirectory`, settings and the mounted directory subscriber. Preserve explicit root values. For a new writable key, add its validator to the `validators` object in `renderer-config.ts` and check consumer refresh. Only own keys with validators permit generic writes. Root and recent-workspace reads stay explicit. Never route a root change through generic update.

## Verification

Exercise absent, invalid and backed-up values, failure propagation, updates while mounted and switching roots. Mocked config tests do not establish OS crash durability.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/app-config.test.ts tests/app-config-persistence.test.ts tests/renderer-config.test.ts tests/workspace-migrations.test.ts tests/focus-mode-settings.vitest.tsx tests/theme.test.ts
```
