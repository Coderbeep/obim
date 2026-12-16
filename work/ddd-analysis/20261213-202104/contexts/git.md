# Git history and exchange

**Current** · [Map](../README.md) · [Review](../review.md)

Which changes become a revision, restore or upload?

**Read first**  [`registerGitFileStatusIpc`](../../../../src/main/git-file-status-runtime.ts#L342) → [`autoSyncGitRemote`](../../../../src/main/git-file-status.ts#L2246) → [`restoreGitFileRevision`](../../../../src/main/git-file-history.ts#L326) → [`reloadGitChangedFiles`](../../../../src/renderer/src/features/git/reloadGitChangedFiles.ts#L14)

## Rules and authoritative data

Repository references, index stages, historical blobs and worktree contents define Git state. The status cache and last sync outcome report observations. A clean working file, a local commit and an uploaded revision are distinct. [`completedGitSyncOutcome`](../../../../src/main/git-sync-outcome.ts#L21) tracks the latter outcomes separately.

Manual staging and commits check unresolved conflicts. A simple pull refuses divergence. Explicit reconciliation or automatic sync can use [`resolveGitConflict`](../../../../src/main/git-file-status.ts#L1666). Scheduled work is bound to an authorized destination and checks local history and destination again. Active sync is aborted and status reset on root change. This does not establish that an earlier remote write was reversed.

History restore verifies the selected blob and scope. A workspace inside a parent repository cannot use this restore. The file service [`restoreWorkspaceFileWithRecovery`](../../../../src/main/workspace-mutations.ts#L234) checks the expected version and can preserve prior contents separately. The restored file is a new local change. Later revisions remain in Git.

## Callers and limits

Source Control, history and conflict views, Settings and the scheduler call this model. A Git reload compares before-buffer identity and skips replacements for changed buffers. [Drafts](drafts.md) own text overlap. [Navigation](navigation.md) owns the tab. [Backup](files.md) excludes Git internals. Real remote behavior was outside scope.

**Tests**  [git-file-status.test.ts](../../../../tests/git-file-status.test.ts) · [git-file-status-runtime.test.ts](../../../../tests/git-file-status-runtime.test.ts) · [git-sync-outcome.test.ts](../../../../tests/git-sync-outcome.test.ts) · [git-conflict-resolution-view.vitest.tsx](../../../../tests/git-conflict-resolution-view.vitest.tsx) · [file-history-view.vitest.tsx](../../../../tests/file-history-view.vitest.tsx) · [workspace-backup-git.test.ts](../../../../tests/workspace-backup-git.test.ts)

**Evidence**  [L18](../evidence/language.md#l18) [C19](../evidence/capabilities.md#c19) [A17](../evidence/authority.md#a17) [S18](../evidence/structure.md#s18) [B18](../evidence/behavior.md#b18)
