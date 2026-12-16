# Indexing and search · `search`

[Map](../README.md) · [File index](../inventory.md) · [index refresh](../flows.md#index-refresh) · [external edit](../flows.md#external-edit) · [Decisions](../simplification.md#boundaries)

Own disposable indexing, invalidation and query composition, file ranking, match presentation and navigation. [buffers](buffers.md) reconciles open text. The editor and PDF engine search the document independently.

## Start here

1. [`src/main/workspace-index-runtime.ts`](../../../src/main/workspace-index-runtime.ts) `getWorkspaceIndex` opens a root-keyed index and checks mutation revision. `WorkspaceIndexWatcher` in `workspace-index-watcher.ts` batches filesystem signals.
2. [`src/main/workspace-index.ts`](../../../src/main/workspace-index.ts) `WorkspaceIndex.sync`, `refreshPath`, `searchText`, `queryProperty`, `readDocuments` and `queryPdfReferences` back IPC in `src/main/index.ts`.
3. [`src/renderer/src/features/workspace/workspaceIndexOverlay.ts`](../../../src/renderer/src/features/workspace/workspaceIndexOverlay.ts) `loadCurrentWorkspaceDocuments`, `loadCurrentWorkspacePropertySuggestions` and `loadCurrentWorkspaceFrontmatterFields` merge eligible Markdown buffers.
4. [`src/renderer/src/features/search/useFileSearch.tsx`](../../../src/renderer/src/features/search/useFileSearch.tsx) `queryContents` combines `rankFiles` with `searchWorkspaceText` for `SearchWindow` and eligible overlay scopes.

`src/shared/{workspace-index,workspace-change,workspace-entry}.ts`, `src/main/{async-pool,node-sqlite.d}.ts` and `app/useWorkspaceFileChanges.ts` connect runtime to reload revision. `features/search/{fileRanking,searchHighlight,useLinkSections,useSearchTaskStatuses,useListKeyboardNavigation,useSearchWindow,SearchUi,EditorSearchOverlay}*`, `store/{SearchWindowStore,editorOverlayStore}.ts` and `shared/ui/command-surface.css` are renderer surfaces. PDF citations use their own buffer overlay.

## State and contracts

Indexing parses frontmatter once for projection and [task eligibility](../../../src/shared/task-candidate.ts). Main keeps `userData/workspace-<root hash>.sqlite` via `node:sqlite`. Schema 11 holds documents, frontmatter keys/values and PDF links/aliases. Schema replacement and reconciliation rebuild derived state. A root change on index access closes the previous pair. Watcher batches 150 ms, refreshes Markdown paths, reconciles unknown or qualifying directory changes, broadcasts `.todo/taskboard.json` separately from hidden-path indexing. Broadcast precedes the asynchronous refresh call. Queries and refresh use the workspace queue. On watcher error, degradation signals unknown changes and focus can resync.

Property reads page via `WORKSPACE_INDEX_PAGE_SIZE`. `readIndexedDocuments` deduplicates paths and batches reads for document overlays and the PDF fallback. The PDF owner interprets the returned citations. Open Markdown overrides stale indexed observations. Full-text matches and excerpts come from saved text. With **Hide completed tasks** enabled, [`useSearchTaskStatuses`](../../../src/renderer/src/features/search/useSearchTaskStatuses.ts) supplies completion overrides for unsaved or stale buffers. Both filename ranking and SQLite apply that visibility before their result limits. Closing a task hides it immediately. Reopening it or removing the task type restores eligibility without a save. Other paths retain indexed status. Filename results arrive first. At three trimmed characters, eligible content requests merge direct filename hits, indexed matches and weaker fuzzy hits by path. Latest request wins. Failure can leave filename results with a warning. Links and images skip content. In-note Find uses package `createEditorFindPanel`. PDF uses `DocumentFindBar` with `pdfSearch.ts`.

## Change guide

For stronger filename-prefix ranking adjust `fileRanking.ts` and check `queryContents` ordering. Do not rebuild SQLite or alter in-document Find. Changing property semantics needs [notes](notes.md), [tasks](tasks.md), schema version and overlay parity. For citations include [pdf](pdf.md).

## Verification

Check rename, unknown events, malformed candidates, paging, unsaved removal, late query and partial failures. Native recursive watching and SQLite availability depend on runtime. Event delivery alone is not proof of index freshness.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/workspace-index.vitest.ts tests/workspace-properties.test.ts tests/file-ranking.test.ts tests/file-search.vitest.tsx tests/search-window.vitest.tsx tests/search-task-statuses.vitest.tsx tests/editor-search-overlay.vitest.tsx tests/document-find-bar.vitest.tsx tests/workspace-file-changes.vitest.tsx
```
