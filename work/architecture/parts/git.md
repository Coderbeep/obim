# Git · `git`

[Map](../README.md) · [File index](../inventory.md) · [git reload](../flows.md#git-reload) · [switch](../flows.md#switch) · [Later work](../simplification.md#git-refresh)

Own repository scope, status, history, local and remote changes and Git recovery. [files](files.md) serializes local effects. [buffers](buffers.md) must retain drafts even when Git changed disk. Git merge conflicts and note-save conflicts have different authorities.

## Start here

1. [`src/main/git-file-status-runtime.ts`](../../../src/main/git-file-status-runtime.ts) `registerGitFileStatusIpc`, `readStatus`, `ensureWatchers`, `runWithSyncOutcome`, `resetWorkspaceStatus` and `closeGitFileStatusRuntime` own runtime coordination.
2. [`src/main/git-file-status.ts`](../../../src/main/git-file-status.ts) Compare `readGitFileStatus`, `getMutableWorkspaceRepositoryLocation`, `getMutableWorkspaceRepository`, `pullGitRemote` and `abortGitRemoteReconciliation`.
3. [`src/renderer/src/features/git/SourceControlView.tsx`](../../../src/renderer/src/features/git/SourceControlView.tsx) Follow `revertBlockReason`, `reloadRevertedBuffers` and `reloadRemoteChangedBuffers` to `reloadGitChangedFiles.ts`.
4. [`src/main/git-file-history.ts`](../../../src/main/git-file-history.ts) `readGitFileHistory`, `readGitFileRevision` and `restoreGitFileRevision` govern revision browsing and recovery.

`git-command.ts` (`runGit`) owns bounded subprocesses and execution policy. `git-watch-events.ts` classifies metadata and working paths. `git-sync-outcome.ts` sanitizes feedback. See `src/shared/git.ts`, `features/git/{FileHistoryView,GitConflictResolutionView,GitSyncOutcomeStatus,useFileHistoryOpen}*`, `app/{GitSettings,StatusBar}*`, `ActionRunner` and preload subscriptions.

## State and contracts

Status is derived from Git worktree, index, history and refs. Scope paths for an ancestor repository but disable Source Control mutations. Runtime caches status and in-flight reads. Workspace mutation/config subscriptions and recursive watchers invalidate them. Generation and watcher identity protect delayed callbacks. Root changes abort active sync and reset timers, pending paths, initialization and watchers. Shutdown unsubscribes.

Manual and scheduled work share sync ownership. Destination consent is workspace-specific. Network waits permit local saves, local apply phases serialize. Scheduled failures back off and publish outcomes. Git reconciliation keeps `OBIM_RECONCILIATION_STATE` and baseline data in the Git directory. Conflict previews, explicit resolution and abort are separate from restoring a historical blob with a scoped token, expected version and recovery copy.

Remote refresh compares before/current buffer objects. Local revert reload bypasses this check. Even the shared path clears save state for skipped deletions. See the [isolated evidence](../validation.md#git-probes).

## Change guide

For new status invalidation, update `classifyGitWatchEvent` and runtime event tests before touching renderer subscribers. Leave Git command policy and restore tokens alone. For changed-file reload, coordinate the two views with [buffers](buffers.md) and cover writes during a slow response. Do not equate disk success with permission to replace a live editor.

## Verification

Git executable required for temporary repositories and local remotes. Check ancestor read-only state, abort during switch, no stale watchers, merge recovery and draft survival. Existing tests do not establish safe late revert settlement. Do not use a personal repository or remote.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/git-file-status-runtime.test.ts tests/git-file-status.test.ts tests/git-watch-events.test.ts tests/git-sync-outcome.test.ts tests/git-conflict-resolution-view.vitest.tsx tests/file-history-view.vitest.tsx tests/store-lifecycle.test.ts
```
