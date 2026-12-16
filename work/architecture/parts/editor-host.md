# Editor host and document identity · `editor-host`

[Map](../README.md) · [File index](../inventory.md) · [editor input](../flows.md#editor-input) · [external edit](../flows.md#external-edit) · [Decisions](../simplification.md#adapters)

Own the mapping between a live editor instance and an Obim resource, injected navigation, overlay routing, native clipboard/image services, controlled updates and autosave scheduling. [editor](editor.md) owns what an extension does. [buffers](buffers.md) decides if an edit can persist.

## Start here

1. [`src/renderer/src/app/workspaceItemViews.tsx`](../../../src/renderer/src/app/workspaceItemViews.tsx) Follow the file resolver to `LazyObimEditor` via `editorLoader.ts`. Also inspect `TaskNoteHoverWindow.tsx` for board and calendar hover editors.
2. [`src/renderer/src/features/editor/ObimEditor.tsx`](../../../src/renderer/src/features/editor/ObimEditor.tsx) Read `owner`, `historyCompartment`, overlay and link services, `handleUpdate`, controlled `value` and the file ID effect.
3. [`src/renderer/src/features/editor/setup.ts`](../../../src/renderer/src/features/editor/setup.ts) `createEditorExtensions` supplies `editorHost`, `createEditorPasteHost`, `fileDropExtension`, image URL and cache scope.
4. [`src/renderer/src/features/editor/externalEditorChanges.ts`](../../../src/renderer/src/features/editor/externalEditorChanges.ts) `externalEditorChanges` maps remote controlled updates. `useObimEditor.tsx` owns debounced saves.

`editorViewPosition`, `headingNavigation`, `useMarkdownInsertRequest`, `editorFindPanel`, `editorInput`, `warmEditor`, `json/*` and `LargeFilePreview` adapt view operations. `editorAssetHost.ts` and `useEditorImages.tsx` call [media](media.md). `extensions/NoteHeaderExtension.tsx`, `inspector/*` and `note-details/*` concern [notes](notes.md).

## State and contracts

`editorLoader` caches the dynamic import and schedules warming. A pane or task hover owns the view. Owner combines instance, pane and path so `editorOverlayStore` can route open/close/hotkeys. `editorHost` reads current shortcuts and transition blocking, registers composition and delegates window focus. Image cache scope reads root. Workspace drag is injected, distinct from native paste.

History is installed explicitly, reset on file ID change. `ExternalChange` transactions use `textEdits`, mapped scroll effects and `Transaction.addToHistory.of(false)`. Publish local edits through the CodeMirror update listener. Supplying the wrapper’s additional `onChange` callback enables delayed value replay, which can overwrite the next keystroke. External updates still refresh position and JSON diagnostics and never schedule a save. If a link operation commits buffer text while the view rejects edits, reconcile the latest accepted text at transition release. Cancel that listener when the path, text or mounted view changes. Local changes update path buffers and queue autosave with 2 s delay and 10 s maximum wait. Recheck identity after background moves. Closing or switching explicitly drains through the workspace instead of assuming a timer will run. Position capture is per tab. Service subscriptions and view-specific effects must end when the view changes.

## Change guide

To change save delay edit `useObimEditor` and check its pending-work and cleanup paths. Leave CodeMirror preview and main writes untouched. A change to view identity also needs pane and hover checks, history reset, overlay ownership, link subscription and async resource cancellation.

## Verification

Check undo isolation, selection and scroll on external changes, no stale overlay, independent hover owners, focus and rename during autosave. Browser IME and real clipboard behavior remain manual.

For isolated formatting and paste tests, call the package factories with `isShortcut` and `createEditorPasteHost` respectively. The full editor tests exercise `createEditorExtensions` with both services wired in.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/obim-editor-lifecycle.vitest.tsx tests/obim-editor-controlled.vitest.tsx tests/editor-setup.vitest.ts tests/editor-loader.vitest.ts tests/editor-warmup.vitest.ts tests/external-editor-changes.vitest.ts tests/editor-session-position.vitest.ts tests/editor-overlay.vitest.ts tests/task-note-hover-window.vitest.tsx
pnpm exec vitest run tests/keyboard-shortcut-settings.vitest.tsx tests/cm-extension-interactions.vitest.ts tests/editor-input-release.vitest.ts
```
