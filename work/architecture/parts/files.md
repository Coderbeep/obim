# Files, explorer and disk authority · `files`

[Map](../README.md) · [File index](../inventory.md) · [move](../flows.md#move) · [daily note](../flows.md#daily-note) · [Later work](../simplification.md#creation)

Own explorer behavior, file commands, path admission, disk operations and backups. The renderer can predict a move, but main decides the actual destination. [buffers](buffers.md) decides whether open text can travel and [notes](notes.md) defines which references change.

## Start here

1. [`src/renderer/src/features/files/explorer/FileExplorerTree.tsx`](../../../src/renderer/src/features/files/explorer/FileExplorerTree.tsx) Follow selection through `useFileExplorerModel`, `useFileExplorerDnd`, clipboard and file menus.
2. [`src/renderer/src/features/files/fileActions.ts`](../../../src/renderer/src/features/files/fileActions.ts) Choose `useFileOpen`, `useFileCreate`, `useFileRename`, `useFileMove` or `useFileRemove`. `withSavedLinkBuffers` coordinates saves and projection.
3. [`src/renderer/src/features/files/workspaceFileService.ts`](../../../src/renderer/src/features/files/workspaceFileService.ts) Inspect the matching operation and `workspaceMutationApi.ts` before following the preload channel to `src/main/index.ts`.
4. [`src/main/workspace-mutations.ts`](../../../src/main/workspace-mutations.ts) Compare `queueWorkspaceRead`, `queueWorkspaceMutation`, `createWorkspaceFile` and `overwriteWorkspaceFileIfVersion`. Moves with links enter `workspace-linked-move.ts`.

`explorer/tree/*` bridges Pierre tree DOM, styles and drag, `fileTreeUtils.ts`, `explorer/*Sort*`, `store/fileExplorerStore.ts` and `explorerSortStore.ts` project tree and sort state. `menus/*`, `useFileClipboard`, `FileBreadcrumbTitle` and `useRevealInFileExplorer` initiate actions. `src/shared/{file-item,file-operations,pathUtils,workspace-entry,mime-types,large-files}.ts` define data. Main `workspace-files`, `large-file`, `file-import`, `clipboard-files`, `workspace-publication`, `workspace-exclusive-move` and `workspace-backup` have distinct I/O responsibilities. PDF note grouping goes through [pdf](pdf.md).

## State and contracts

`resolveWorkspacePath` checks containment and lstat of existing components below root. `toFileItem` keeps a slash-normalized absolute path and a workspace-relative path. Device/inode ID falls back to path hash for items. Versions use optional stable ID, mtime and size. Do not equate any of these with a tab or buffer identity.

Main serializes participating reads and mutations on a shared promise tail. Resolved mutations advance revision and notify listeners. Explorer snapshots, optimistic paths and recent items are copies. Reconcile results through `remapFileReferencesAtom` or `removeFileReferencesAtom`, including descendant tabs, history, selections and bookmarks. Task order repair is separate. `createMarkdownFile` saves current content and requests a reload. Only opted-in calls number collisions. `upsert-file` bypasses normal note version semantics.

Dropped files can be path or buffer sources. Staging and `publishStagedWorkspaceItem` protect other entries during publication. `ConfigManager.exportWorkspaceBackup` selects an outside destination. `createWorkspaceBackup` resolves real roots, rejects nested destinations and symlinks in copied data, excludes `.git`, stages then publishes a unique folder, cleans staging in finally. This is a disk copy, not recovery of live drafts.

## Change guide

For a new explorer sort, edit `fileExplorerSorting.ts`, `ExplorerSortMenu.tsx` and preference parsing. Keep file identity, disk ordering and shared mutation queues unchanged. For changed collision policy involve [tasks](tasks.md), [agent](agent.md) and [daily](daily.md) before changing error text. Coordinate multi-root moves with [pdf](pdf.md) and [workspace](workspace.md).

## Verification

Check sorting without identity loss, foreign paths, symlink rejection, rollback, occupied destinations and independent backup. `pnpm run test:file-explorer` is a broader focused script. Native drag, case sensitivity and shell trash need platform checks.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/file-explorer/sorting.integration.vitest.tsx tests/file-explorer/optimistic-move.test.ts tests/file-import-publication.test.ts tests/workspace-paths.test.ts tests/workspace-linked-move.test.ts tests/workspace-case-rename.test.ts tests/workspace-backup.test.ts tests/store-lifecycle.test.ts
```
