# Dependency directions

[Map](README.md) · [Flows](flows.md) · [Decisions and data ownership](../ddd-analysis/20261213-202104/README.md)

An arrow here means **imports**. To follow calls over IPC, subscriptions, worker messages or callbacks, use the flows. For instance, a task update can cross processes while the renderer imports no main code.

## What belongs on each side

| Importer | Observed direction and rule for new code |
|---|---|
| [Shared](../../src/shared/) | Owns cross-process data, validation and transformations. Keep independent of main, preload, renderer and platform APIs. Narrow editor syntax exports such as [frontmatter](../../src/shared/frontmatter.ts) are used on both sides. Avoid loading the editor UI here. |
| [Main](../../src/main/index.ts) | Main → main, shared and platform libraries. Validate calls at [trusted IPC](../../src/main/trusted-ipc.ts) and check each operation's workspace and data in its handler. Avoid imports of preload or renderer. |
| [Preload](../../src/preload/index.ts) | Preload → Electron and shared types. Expose bounded operations. Do not import implementations from main or renderer. Check [renderer declarations](../../src/renderer/src/env.d.ts) alongside the bridge. |
| [Renderer](../../src/renderer/src/main.tsx) | Renderer → renderer, shared and browser-compatible dependencies. Use the exposed bridge for OS services. The [design catalog](../../src/renderer/src/design-graph/) consumes app components, with no production import back into the catalog. |
| [Renderer stores](../../src/renderer/src/store/) | Store → other stores, Jotai, shared types and helpers. Keep React, feature imports and direct preload calls out. The [calendar](../../src/renderer/src/store/calendarStore.ts) and [daily directory](../../src/renderer/src/store/dailyNoteDirectoryStore.ts) atoms already observe settings through renderer config. Preserve unsubscribe and stale-read handling. |

These process boundaries hold for direct local imports, including type-only references. The [TypeScript projects](../../tsconfig.json) and [Electron build](../../electron.vite.config.ts) have different alias sets. Resolve `@renderer/*` to `src/renderer/src/*`, `@shared/*` to `src/shared/*`, and `@/*` to `src/main/*` in the Node and test TypeScript projects. Vite does not supply that last alias.

## Coupling inside the renderer

Do not treat directory-level arrows as proof of cyclic module loading. [Task hover](../../src/renderer/src/features/task-board/TaskNoteHoverWindow.tsx) imports the editor loader while [document inspection](../../src/renderer/src/features/editor/inspector/DocumentInspector.tsx) imports the board inspector. The paths do not close a runtime loop. Similarly, [file glyphs](../../src/renderer/src/shared/icons/FileGlyphs.tsx) read note type state while [context menus](../../src/renderer/src/store/contextMenuStore.ts) consume a navigation helper. Renderer `shared/` contains UI and stateful consumers. Only `src/shared/` is the cross-process layer.

## Baseline and checks

At the start of this pass on `a9674bd` with the external editor checkout changes, a TypeScript syntax scan of 444 files under `src/` resolved local import and re-export declarations and literal dynamic imports with the test aliases. No renderer runtime cycles appeared. The [geometry](../../src/renderer/src/features/files/pdfGeometry.ts) reference to [search](../../src/renderer/src/features/files/pdfSearch.ts) is type-only. Worker URLs, CSS, third-party packages and indirect calls sit outside this graph.

The one runtime cycle at intake was in main. Reminders list and section state imported each other's raw readers. Their dynamic imports for preference ordering extended the loop through the Apple bridge and request scope. Protect native request ordering, mutual exclusion of connection modes and unreadable checkpoint errors when changing this path. Exercise [state](../../tests/reminders-sync-state.test.ts) and [workspace scope](../../tests/reminders-workspace-scope.test.ts).

[ESLint](../../eslint.config.mjs) restricts atom creation outside stores and direct dependencies inside stores. It cannot prove transitive independence. Check process crossings on resolved paths, and distinguish runtime import cycles from type references. Keep behavior checks for [IPC](../../tests/trusted-ipc.test.ts), [store lifetime](../../tests/store-lifecycle.test.ts) and [workspace switching](../../tests/workspace-transition.vitest.ts) alongside import checks.

## Current enforcement

Both checkpoint writers and request validation now depend on [raw checkpoint reads](../../src/main/reminders-state-files.ts). The [architecture test](../../tests/architecture.test.ts) runs under `pnpm run verify` and independently with `pnpm exec vitest run tests/architecture.test.ts`. It resolves direct TypeScript imports, re-exports and literal dynamic imports under `src/`. A cross-process import fails even when declared type-only. Explicit type imports are excluded from cycle detection. Runtime imports of Node built-ins or Electron from shared or renderer code are also rejected.

The same runtime graph enforces transitive file-operation boundaries, including literal dynamic imports. `useFileOpen` and `linkedFileNavigation` cannot reach `fileActions`, `fileMoveActions`, `optimisticFileMove`, `bookmarkPersistence` or `taskBoardConfig`. Mutation entrypoints `fileActions` and `fileMoveActions` cannot reach navigation or note creation. `useFileCreate` imports `useFileOpen` directly. Callers and mocks import their actual owners without a forwarding barrel. Guards assert both entrypoints and forbidden owners exist, so a missing module cannot silently weaken enforcement.

The command runner imports the Git command hook as its only direct Git feature dependency. The hook imports `ActionCommand` only as a type and cannot transitively load the actions feature at runtime. The resolved graph enforces both rules so Git eligibility and operation helpers stay with their feature owner.

The PDF viewer composes `PDFPage`, `usePdfDocument`, `usePdfNavigation`, `usePdfAnnotations`, `usePdfReferenceInteractions`, `usePdfViewport` and `usePdfReadingPosition`. Their shared viewer contracts are type-only. The resolved graph prevents these extracted owners from reaching `PDFViewer` at runtime and prevents the loading, search, annotation and interaction owners from reaching page rendering, workspace features, viewport-position state or PDF deep-link navigation. Viewer callbacks apply adoption and reset decisions without importing the view into these owners. `pdfReferenceKeys` contains locator keys; page viewport access is passed to the interaction owner as a stable callback. Only the annotation owner reaches the existing annotation mutation service; interaction code supplies measured references and consumes committed marks. The viewport owner cannot load page rendering, viewer, workspace persistence or deep-link navigation at runtime. The reading-position adapter alone among the new owners reaches workspace persistence; it receives a lazy position reader and publishes it only at commit. Page callbacks and scrolling operations stay in the viewport owner, while explicit destination policy belongs to `usePdfNavigation`, which composes `usePdfSearch` and may reach the deep-link broker. The navigation owner cannot reach page/viewer rendering, workspace features or position persistence at runtime. Other extracted owners cannot reach the navigation owner; narrow type-only hook contracts and supplied viewport commands keep the direction explicit.

`pdfCitationProjection` owns pure citation indexing, selection grouping and reference, panel, backlink and hover projections. It imports citation/viewer/hover contracts only as types and reuses locator keys, geometry equality and highlight fill. Its transitive runtime guard forbids viewer/page rendering, PDF hooks, deep-link navigation, workspace features and stores. The viewer owns memoization, measurement state and interaction composition.

To repair a failure, follow the reported path. Put portable values or contracts with their shared owner and pass host operations at composition time. Keep process-specific state on its own side. This check does not evaluate generated imports, dependency internals, runtime message ordering or CSS.
