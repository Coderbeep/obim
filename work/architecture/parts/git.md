# Git · `git`

[Map](../README.md) · [File index](../inventory.md) · [git reload](../flows.md#git-reload) · [switch](../flows.md#switch) · [Decisions](../simplification.md#git-refresh)

Own repository scope, status, history, local and remote changes and Git recovery. [files](files.md) serializes local effects. [buffers](buffers.md) must retain drafts even when Git changed disk. Git merge conflicts and note-save conflicts have different authorities.

## Start here

1. [`src/main/git-file-status-runtime.ts`](../../../src/main/git-file-status-runtime.ts) `registerGitFileStatusIpc`, `readStatus`, `ensureWatchers`, `runWithSyncOutcome`, `resetWorkspaceStatus` and `closeGitFileStatusRuntime` own runtime coordination.
2. [`src/main/git-file-status.ts`](../../../src/main/git-file-status.ts) Compare `readGitFileStatus`, `getMutableWorkspaceRepositoryLocation`, `getMutableWorkspaceRepository`, `pullGitRemote` and `abortGitRemoteReconciliation`.
3. [`src/renderer/src/features/git/SourceControlView.tsx`](../../../src/renderer/src/features/git/SourceControlView.tsx) Follow `revertBlockReason`, `reloadChangedBuffers` and `captureGitBuffer` to `reloadGitChangedFiles.ts`.
4. [`src/main/git-file-history.ts`](../../../src/main/git-file-history.ts) `readGitFileHistory`, `readGitFileRevision` and `restoreGitFileRevision` govern revision browsing and recovery.

`git-command.ts` (`runGit`) owns bounded subprocesses and execution policy. `git-watch-events.ts` classifies metadata and working paths. `git-sync-outcome.ts` sanitizes feedback. See `src/shared/git.ts`, `features/git/{FileHistoryView,GitConflictResolutionView,GitSyncOutcomeStatus,useFileHistoryOpen}*`, `app/{GitSettings,StatusBar}*`, [`useGitActionCommands.ts`](../../../src/renderer/src/features/git/useGitActionCommands.ts) and preload subscriptions.

## State and contracts

Status and history use [`git-paths.ts`](../../../src/main/git-paths.ts) to derive a prefix from canonical roots and convert repository paths to workspace paths. An empty prefix means the roots match. `null` means outside the scope. Preserve literal spaces and match whole path segments so a rename from a sibling never exposes its previous path. Source Control mutations still require an exact root match in `getMutableWorkspaceRepositoryLocation`.

Status is derived from Git worktree, index, history and refs. Runtime caches status and in-flight reads. Workspace mutation/config subscriptions and recursive watchers invalidate them. Generation and watcher identity protect delayed callbacks. Root changes abort active sync and reset timers, pending paths, initialization and watchers. Shutdown unsubscribes.

Manual and scheduled work share sync ownership. Destination consent is workspace-specific. Network waits permit local saves, local apply phases serialize. Scheduled failures back off and publish outcomes. Git reconciliation keeps `OBIM_RECONCILIATION_STATE` and baseline data in the Git directory. Conflict previews, explicit resolution and abort are separate from restoring a historical blob with a scoped token, expected version and recovery copy.

Remote refresh and local revert compare each open buffer with its pre-operation snapshot. A skipped deletion retains its save state. History restore and explicit discard use `captureGitBuffer` to recheck both the buffer and save state before replacing editor text. A conflict can arrive without a text change. Trace the removal loop in [`reloadGitChangedFiles.ts`](../../../src/renderer/src/features/git/reloadGitChangedFiles.ts).

The Git command hook owns all five Version history descriptors, eligibility and operations. It reads and subscribes only while the command list is open, clears the previous session snapshot, and accepts only the latest read in the live effect, including failures. Leaving the list unsubscribes and invalidates pending reads. Mutations close the palette before awaiting and never write their result into a reopened palette. Stage still saves the active draft first. Discard confirms before closing and captures buffer ownership. Sync checks live dirty buffers after fetch and uses the existing changed-file reload path.

## Change guide

For new status invalidation, update `classifyGitWatchEvent` and runtime event tests before touching renderer subscribers. Leave Git command policy and restore tokens alone. For changed-file reload, coordinate the two views with [buffers](buffers.md) and cover writes during a slow response. Do not equate disk success with permission to replace a live editor.

## Verification

Git executable required for temporary repositories and local remotes. Check ancestor read-only state, abort during switch, no stale watchers, merge recovery and draft survival. Exercise late typing, closed buffers and skipped deletions in the sidebar and refresh tests. Do not use a personal repository or remote.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/git-file-status-runtime.test.ts tests/git-file-status.test.ts tests/git-watch-events.test.ts tests/git-sync-outcome.test.ts tests/git-conflict-resolution-view.vitest.tsx tests/file-history-view.vitest.tsx tests/store-lifecycle.test.ts tests/git-buffer-reload.vitest.ts tests/app-sidebars.vitest.tsx tests/action-runner.vitest.tsx
```
