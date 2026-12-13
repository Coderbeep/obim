# Document lifecycle and recovery · `buffers`

[Map](../README.md) · [File index](../inventory.md) · [external edit](../flows.md#external-edit) · [move](../flows.md#move) · [switch](../flows.md#switch) · [Later work](../simplification.md#drain)

Own unsaved text, hydration, versioned persistence, reconciliation and conflict choices. [files](files.md) owns disk paths and writes. [editor-host](editor-host.md) owns live views. [workspace](workspace.md) owns transitions and the recoverable session.

## Start here

1. [`src/renderer/src/store/fileBufferStore.ts`](../../../src/renderer/src/store/fileBufferStore.ts) Start with `FileBufferState`, `fileBuffersByPathAtom` and `fileBufferIdentitiesAtom`. Compare `fileLoadStore.ts`, `fileSaveStore.ts` and `fileLifecycleStore.ts`.
2. [`src/renderer/src/features/files/dirtyFileBuffers.ts`](../../../src/renderer/src/features/files/dirtyFileBuffers.ts) Follow `saveDirtyFileBuffer` through `runFileOperation`, `persistReconciledFile` and `saveFileTracked`.
3. [`src/renderer/src/app/useWorkspaceFileChanges.ts`](../../../src/renderer/src/app/useWorkspaceFileChanges.ts) Follow watcher or focus reads to `features/files/fileReconciliation.ts` and `src/shared/text-reconciliation.ts` (`mergeText`).
4. [`src/renderer/src/features/files/FileConflictDialog.tsx`](../../../src/renderer/src/features/files/FileConflictDialog.tsx) Review deliberately choosing disk, overwriting or saving a copy. `MarkdownConflictDiff` is lazy.

`FileBufferBoundary.tsx`, `FileSaveStatus.tsx` and `NotificationHost` present loading/saving/review. See `useObimEditor.tsx` for autosave, `fileActions.ts` for navigation, `useTaskActions.ts` and `pdfReferenceActions.ts` for non-editor writers, `useWorkspaceSession.ts` for recovery. Git revision restore takes its own recovery path.

## State and contracts

One path can have many views. `savedText` is the merge base, `editorText` the accepted draft, `version` the expected disk stat. Hydration, remapping and disposal must preserve or invalidate identity deliberately. `stageExternalFileEditAtom` compares expected text. `settleExternalFileEditAtom` handles success or rollback without erasing subsequent typing. A successful old save only acknowledges its actual content.

There are two queues. Whole operations include staging and settlement. Raw saves serialize I/O with the submitted expectation. Do not await another operation on the same path inside its turn. `waitForPendingFileSaves` is also consumed by transitions. A normal conditional conflict can reread, reconcile and retry once. Injected lease saves and a present transition atom skip this retry. A background move can be waiting on that save.

`reconcileFileBuffer` advances base/version on clean or safe merge, checks combined task validity and PDF conflicts, otherwise keeps local and remote separate. `recordFileConflict` creates a persistent review notice keyed by path. Save gating survives a second open. The dialog rechecks disk before destructive choices. Conflict drafts can be session-backed, ordinary dirty buffers are not a journal.

## Change guide

To change sustained churn feedback, follow the second conflict in `persistReconciledFile` through `busy`, the phase store, autosave and status. Keep one retry and overlap review distinct. Coordinate changed semantics with [tasks](tasks.md), [pdf](pdf.md), [git](git.md) and switch/close. Never replace a draft with the last result solely because the path matches.

## Verification

Check same-stat rereads, disjoint edits, invalid task merge, stale autosave, newer typing, remap, repeated conflict, missing disk and save-before-switch. Stat comparison is not a content hash or an atomic compare-and-swap against arbitrary external writers.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/dirty-file-buffers.vitest.ts tests/file-reconciliation.vitest.ts tests/file-conflict-dialog.vitest.tsx tests/workspace-file-changes.vitest.tsx tests/external-edits-flow.vitest.tsx tests/text-reconciliation.test.ts tests/workspace-transition.vitest.ts
```
