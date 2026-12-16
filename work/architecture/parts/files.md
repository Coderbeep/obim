# Files, explorer and disk authority · `files`

[Map](../README.md) · [File index](../inventory.md) · [move](../flows.md#move) · [daily note](../flows.md#daily-note) · [Decisions](../simplification.md#creation)

Own explorer behavior, file commands, path admission, disk operations and backups. The renderer can predict a move, but main decides the actual destination. [buffers](buffers.md) decides whether open text can travel and [notes](notes.md) defines which references change.

## Start here

1. [`src/renderer/src/features/files/explorer/FileExplorerTree.tsx`](../../../src/renderer/src/features/files/explorer/FileExplorerTree.tsx) Follow selection through `useFileExplorerModel`, `useFileExplorerDnd`, clipboard and file menus.
2. [`src/renderer/src/features/files/fileMoveActions.ts`](../../../src/renderer/src/features/files/fileMoveActions.ts) Owns `useFileRename`, `useFileMove`, the move queue, composition waits, `withSavedLinkBuffers`, projection and grouped PDF recovery. Successful ordinary rename/move share the link-update handoff. Grouped PDF recovery stays separate.
3. [`src/renderer/src/features/files/useFileOpen.ts`](../../../src/renderer/src/features/files/useFileOpen.ts) Owns navigation, live tab-history saves, store-scoped competing-open guards and existing PDF reader selection. [`linkedFileNavigation.ts`](../../../src/renderer/src/features/files/linkedFileNavigation.ts) owns literal filename precedence, PDF ambiguity and heading/deep-link dispatch.
4. [`src/renderer/src/features/files/useFileCreate.ts`](../../../src/renderer/src/features/files/useFileCreate.ts) Owns note creation and its captured current-document save. Directory creation, removal, copying, imports and bookmark commands remain in [`fileActions.ts`](../../../src/renderer/src/features/files/fileActions.ts).
5. [`src/renderer/src/features/files/workspaceFileService.ts`](../../../src/renderer/src/features/files/workspaceFileService.ts) Inspect the matching operation and `workspaceMutationApi.ts` before following the preload channel to `src/main/index.ts`.
6. [`src/main/workspace-mutations.ts`](../../../src/main/workspace-mutations.ts) Compare `queueWorkspaceRead`, `queueWorkspaceMutation`, `createWorkspaceFile` and `overwriteWorkspaceFileIfVersion`.
7. [`src/main/workspace-linked-move.ts`](../../../src/main/workspace-linked-move.ts) Both `rename-file` and `move-file` use `moveWorkspaceItemWithLinks`. For an occupied destination, `rename-file` translates the helper’s `null` into an error. `move-file` opts into numbered names and reports the actual path in `output`.

`explorer/tree/*` bridges Pierre tree DOM, styles and drag, `fileTreeUtils.ts`, `explorer/*Sort*`, `store/fileExplorerStore.ts` and `explorerSortStore.ts` project tree and sort state. `menus/*`, `useFileClipboard`, `FileBreadcrumbTitle` and `useRevealInFileExplorer` initiate actions. `src/shared/{file-item,file-operations,pathUtils,workspace-entry,mime-types,large-files}.ts` define data. Main `workspace-files`, `large-file`, `file-import`, `clipboard-files`, `workspace-publication`, `workspace-exclusive-move` and `workspace-backup` have distinct I/O responsibilities. PDF note grouping goes through [pdf](pdf.md).

## State and contracts

`resolveWorkspacePath` checks containment and lstat of existing components below root. `toFileItem` keeps a slash-normalized absolute path and a workspace-relative path. Device/inode ID falls back to path hash for items. Versions use optional stable ID, mtime and size. Do not equate any of these with a tab or buffer identity.

`workspaceFileService.saveFile` publishes the previous and returned versions to `subscribeFileSaves` after a successful checked text save. [Agent access](agent.md) uses this to follow atomic replacement. A listener failure cannot reverse a completed save.

Main serializes participating reads and mutations on a shared promise tail. Resolved mutations advance revision and notify listeners. Explorer snapshots, optimistic paths and recent items are copies. Reconcile results through `remapFileReferencesAtom` or `removeFileReferencesAtom`, including descendant tabs, history, selections and bookmarks. Task order repair is separate. `useFileCreate.createMarkdownFile` saves the captured current document, requests a reload and returns a successfully created file even if opening it fails. Creation opens with `skipSave` after that prerequisite save. Only opted-in calls number collisions. `upsert-file` bypasses normal note version semantics.

Dropped files can be path or buffer sources. Staging and `publishStagedWorkspaceItem` protect other entries during publication. `ConfigManager.exportWorkspaceBackup` selects an outside destination. `createWorkspaceBackup` resolves real roots, rejects nested destinations and symlinks in copied data, excludes `.git`, stages then publishes a unique folder, cleans staging in finally. This is a disk copy, not recovery of live drafts.

## Change guide

For a new explorer sort, edit `fileExplorerSorting.ts`, `ExplorerSortMenu.tsx` and preference parsing. Keep file identity, disk ordering and shared mutation queues unchanged. For changed collision policy involve [tasks](tasks.md), [agent](agent.md) and [daily](daily.md) before changing error text. Coordinate multi-root moves with [pdf](pdf.md) and [workspace](workspace.md).

`fileOperationNotifications.ts` shares notification formatting without importing file, navigation or board owners. `bookmarkPersistence.persistCurrentBookmarks` logs and swallows persistence failures only for best-effort repair after successful mutations. Explicit bookmark commands still await `saveBookmarks` and propagate failures. Their hook-local update normalizes files by path, retaining the last candidate at its first position. Add preserves existing objects and appends unknown paths. Remove preserves survivor order. Empty, directory-only and unchanged requests do not write. State publishes only after persistence succeeds.

## Verification

Check competing opens from separate hooks in one store, failed-save refusal and explicit `skipSave` in `tests/workspace-navigation.vitest.tsx`. Keep `tests/file-actions.vitest.tsx`, `tests/workspace-file-resolver.test.ts` and `tests/file-explorer/pdf-notes-actions.vitest.tsx` for creation, literal link resolution, projected paths, partial recovery and reload/notification behavior.

Check sorting without identity loss, foreign paths, symlink rejection, rollback, occupied destinations and independent backup. `pnpm run test:file-explorer` is a broader focused script. Native drag, case sensitivity and shell trash need platform checks.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/file-explorer/sorting.integration.vitest.tsx tests/file-explorer/optimistic-move.test.ts tests/file-import-publication.test.ts tests/workspace-paths.test.ts tests/workspace-mutations.test.ts tests/workspace-linked-move.test.ts tests/workspace-case-rename.test.ts tests/workspace-backup.test.ts tests/store-lifecycle.test.ts
```
