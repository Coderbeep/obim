# Design and styling · `design`

[Map](../README.md) · [File index](../inventory.md) · [menu](../flows.md#menu) · [Decisions](../simplification.md#boundaries)

Own visual defaults, shared controls and the design catalog. Feature owners choose actions and state. A menu request needs the actual rendered control first. The installed ui-sdk and its declared CSS layer do not imply these menus use it.

## Start here

1. [`src/renderer/src/styles/menus.css`](../../../src/renderer/src/styles/menus.css) `.menu-surface` paints the shell. `.menu-option` applies `ui-menu-item` with hover, focus, density, danger and disabled rules. Selected variants follow.
2. [`src/renderer/src/shared/ui/MenuOption.tsx`](../../../src/renderer/src/shared/ui/MenuOption.tsx) The button forwards props and maps data attributes. Compare `dropdown-menu.tsx` for separately styled Radix portals and items.
3. [`src/renderer/src/styles/index.ts`](../../../src/renderer/src/styles/index.ts) Imports package CSS first. `index.css` declares the ui-sdk layer, Tailwind, tokens, controls and feature CSS. `globals.css` defines root/dark variables, `@theme inline` and type.
4. [`src/renderer/src/features/context-menu/ContextMenuHost.tsx`](../../../src/renderer/src/features/context-menu/ContextMenuHost.tsx) `positionMenu` measures a fixed surface. `ContextMenuItems.tsx` positions submenus and renders `MenuOption`.

`shared/ui/*`, `shared/classNames.ts`, `styles/{controls,find,scrollbars,motion,dnd}.css` provide recipes. `shared/icons/*` includes file glyph sprite and tree markup. `app/theme.ts` toggles `.dark` and follows system changes. `design-graph/{DesignGraph,SettingsSpecimens,ButtonScheme*,designGraphIndex,buttonInventory}*` and sibling HTML pages showcase controls. `@obim/editor/styles.css` styles CodeMirror. `resources/brand` contains separate fonts and artwork. Local imports include `CalendarEventEditor.css`, `GitSyncOutcomeStatus.css`, `NotePdfDocument.css` and catalog CSS.

## State and contracts

`--popover`, `--popover-foreground`, `--accent`, `--control-height` and `--text-ui-item` flow into menus. `MenuOption` also serves task filters, sort, note suggestions and image actions. `ExplorerSortMenu`, `PaneTabs` and settings use Radix available-height/trigger-width variables and feature overrides. `TaskBoardTaskEditor` uses both families. Search and ActionRunner use `shared/ui/command-surface.css`. `.workspace-search-panel` only repositions workspace search.

CSS is behavioral at overflow and focus boundaries. Keep sticky headers and `.menu-list` scrolling, menu viewport clamping, `menu-navigation.ts` role and disabled filters, no-drag buttons and text selection. `FocusMode.css` hides inactive content, `shared/dnd/{geometry,autoScroll}.ts` depends on bounds and scroll ancestors, tree DOM bridges shadow styling, and `PDFViewer.css` must align text and annotation layers. System-theme media listeners are replaced on changes.

For mutually exclusive settings, inspect [SegmentedControl](../../../src/renderer/src/shared/ui/segmented-control.tsx) and its call sites. The former Radix toggle and toggle-group files had no consumers and were removed. The [design catalog](../../../src/renderer/src/design-graph/) has multiple HTML entry points, so include all of them when checking shared controls.

## Change guide

For compact shared menu row spacing, inspect the caller’s import, then adjust the density branch in `ui-menu-item`. Check actual context and task rows. Leave command handlers, Radix and global type tokens alone unless requested across families. For new states coordinate `MenuOption`, its callers and [commands](commands.md). For editor metrics coordinate [editor](editor.md) and [editor-host](editor-host.md).

## Verification

After a build, visually inspect light/dark and narrow/wide, long labels, keyboard reach, submenu edges, dismissal, reduced motion and focus return. `pnpm run design-graph` is a browser aid with mock data. jsdom cannot prove contrast or real geometry. Follow README UI scope, avoid cosmetic assertions.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/file-explorer/context-menu.vitest.tsx tests/file-explorer/sort-menu.vitest.tsx tests/tag-picker-menu.vitest.tsx tests/action-runner.vitest.tsx tests/search-window.vitest.tsx tests/theme.test.ts tests/app-dnd.vitest.tsx
```
