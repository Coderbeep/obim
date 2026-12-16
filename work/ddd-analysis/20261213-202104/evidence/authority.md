# Authority evidence

[Map](../README.md) · Which representation wins, which component can commit it, and where that stops. Source links point to the working tree. Tests are specifications read during analysis.

### A01

**A day can exist without a file**

The day opener checks root, generation and target tab, saves departing owned buffers in place, and reuses a known or retained file. Only explicit creation passes content to the file creator. A virtual key grants no write.

[`useDailyNoteOpen`](../../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts#L33) · [`createDailyNoteDayWorkspaceItem`](../../../../src/shared/workspace.ts#L163) · [daily-note-day-view.vitest.tsx](../../../../tests/daily-note-day-view.vitest.tsx) · [daily-note-day-workspace.test.ts](../../../../tests/daily-note-day-workspace.test.ts)

### A02

**Calendar and board share discovery**

One service per store and workspace checks request and revision, preferring current Markdown including unindexed buffers. Calendar takes a metadata snapshot. Its independent draft lifetime creates no second task record.

[`createTaskBoardWorkspaceService`](../../../../src/renderer/src/features/task-board/taskBoardWorkspace.ts#L64) · [`discoverWorkspaceTaskFiles`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L571) · [`CalendarTaskActionsHost`](../../../../src/renderer/src/features/daily-notes/CalendarTaskActions.tsx#L63) · [calendar-task-actions.vitest.tsx](../../../../tests/calendar-task-actions.vitest.tsx) · [workspace.vitest.tsx](../../../../tests/task-board/workspace.vitest.tsx)

### A03

**Task interpretation versus syntax**

Task transforms interpret status, active stage and dates. With originals, unchanged intent is skipped and incompatible field updates fail. The editor package plans source edits through a shared re-export. Raw YAML can bypass the task model. Repair refuses unsafe replacements.

[`updateTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L384) · [`repairTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L425) · [`planFrontmatterEdit`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L174) · [frontmatter.ts](../../../../src/shared/frontmatter.ts) · [task-board-files.test.ts](../../../../tests/task-board-files.test.ts) · [task-board-workflow.test.ts](../../../../tests/task-board-workflow.test.ts)

### A04

**Projects can partially succeed**

Assignment changes recheck individual notes. Configuration reads and transforms serialize, reject invalid input and publish after upsert without an expected file version. Failed files or finalization can remain pending for recovery. Neither the file writer nor one successful task save decides the entire rename.

[`updateTaskBoardConfig`](../../../../src/renderer/src/features/workspace/taskBoardConfig.ts#L45) · [`changeAssignments`](../../../../src/renderer/src/features/task-board/useTaskBoardProjects.ts#L72) · [`setProjectRecovery`](../../../../src/renderer/src/features/task-board/useTaskBoardProjects.ts#L92) · [projects.vitest.tsx](../../../../tests/task-board/projects.vitest.tsx) · [task-board-config-files.vitest.ts](../../../../tests/task-board-config-files.vitest.ts)

### A05

**MCP accepts stable dirty text**

The renderer reads editor text, reports dirtiness, checks the digest and rechecks exact source in the mutation. Creation receipts in local storage are keyed by workspace and request ID, storing an input hash and eventual relative path. This cannot identify a relocated task.

[`useAgentTaskAccess`](../../../../src/renderer/src/features/task-board/useAgentTaskAccess.ts#L19) · [`taskSourceVersion`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L21) · [`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx) · [agent-task-commands.test.ts](../../../../tests/agent-task-commands.test.ts)

### A06

**Task mutation orders writers**

The per-path operation waits for composition, rejects conflicts, transforms current source, stages against expected text and settles only for the same buffer identity. A disk merge can change the eventual saved result. Each caller still chooses whether to accept dirty edits.

[`useTaskFileMutation`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) · [`runFileOperation`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L32) · [`persistReconciledFile`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L115) · [`settleExternalFileEditAtom`](../../../../src/renderer/src/store/fileLifecycleStore.ts#L201) · [task-actions.vitest.tsx](../../../../tests/task-board/task-actions.vitest.tsx)

### A07

**Reminders has two writable records**

The checkpoint binds UUID, Apple IDs, path and baseline. Merge separates title and stage, handles tags as sets and reports competing scalar/body edits. Runtime rechecks dirtiness during mutation. The section adapter validates echoed fields. Legacy lists also exist.

[`mergeReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L135) · [`applyReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L200) · [`useAppleRemindersSync`](../../../../src/renderer/src/features/reminders/useAppleRemindersSync.ts#L57) · [`createRemindersSectionsAdapter`](../../../../src/renderer/src/features/reminders/remindersSections.ts#L18) · [reminders-sync-runtime.vitest.tsx](../../../../tests/reminders-sync-runtime.vitest.tsx)

### A08

**Missing does not authorize deletion**

Main guards receipt provenance. Remote removal requires confirmed local deletion, compatible baseline and unchanged native revision. In the ordinary paired case a missing remote cancels and detaches the local task. Missing lists receive separate treatment. Native code rechecks the catalog.

[`assertRemindersDeletionReceipts`](../../../../src/main/reminders-checkpoint.ts#L12) · [`syncReminders`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L260) · [`validateDeletionCatalog`](../../../../native/apple-reminders.swift#L81) · [reminders-trash.test.ts](../../../../tests/reminders-trash.test.ts) · [reminders-missing-list-recovery.test.ts](../../../../tests/reminders-missing-list-recovery.test.ts)

### A09

**Apple owns the event**

Native code refreshes the reference and revision and rejects unreliable targets. The local create attempt checks root, generation, app session and expiry and records uncertainty before invocation. Replaying a recorded result cannot prove the event is still current.

[`exactTarget`](../../../../native/apple-calendar.swift#L393) · [`readOnlyReason`](../../../../native/apple-calendar.swift#L352) · [`executeCalendarCreate`](../../../../src/main/apple-calendar-create-attempts.ts#L176) · [apple-calendar-create-attempts.test.ts](../../../../tests/apple-calendar-create-attempts.test.ts) · [apple-calendar-bridge.test.ts](../../../../tests/apple-calendar-bridge.test.ts)

### A10

**Host arbitrates external text**

The watcher consumer waits for transitions, composition and saves, retries unavailable reads and checks request, identity and generation. When both sides changed, unresolved PDF links, invalid YAML, broken task metadata or lost task classification can veto a text merge. Clean reloads lack that two-sided veto.

[`useWorkspaceFileChanges`](../../../../src/renderer/src/app/useWorkspaceFileChanges.ts#L23) · [`reconcileFileBuffer`](../../../../src/renderer/src/features/files/fileReconciliation.ts#L67) · [`validReconciledText`](../../../../src/renderer/src/features/files/fileReconciliation.ts#L12) · [`mergeText`](../../../../src/shared/text-reconciliation.ts#L88) · [external-edits-flow.vitest.tsx](../../../../tests/external-edits-flow.vitest.tsx) · [file-reconciliation.vitest.ts](../../../../tests/file-reconciliation.vitest.ts)

### A11

**Editor and disk have narrower guarantees**

The host CodeMirror transaction filter maps a controlled replacement and suppresses local history. Main checks file versions before staging and before rename within the app queue. External writers take no such lock. The ordinary host save can retry once and report busy on another collision.

[`externalEditorChanges`](../../../../src/renderer/src/features/editor/externalEditorChanges.ts#L7) · [`overwriteWorkspaceFileIfVersion`](../../../../src/main/workspace-mutations.ts#L190) · [`persistReconciledFile`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L115) · [external-editor-changes.vitest.ts](../../../../tests/external-editor-changes.vitest.ts) · [workspace-mutations.test.ts](../../../../tests/workspace-mutations.test.ts)

### A12

**A citation belongs to its source**

Open buffers substitute for indexed note occurrences. Conflicting destinations are excluded and basename candidates must resolve to the actual path. Removing the last range reference clears derived paint. A referenced annotation can survive losing its citation.

[`usePdfReferences`](../../../../src/renderer/src/features/files/usePdfReferences.ts#L29) · [`referenceKey`](../../../../src/renderer/src/features/files/PDFViewer.tsx#L140) · [pdf-note-citations.vitest.ts](../../../../tests/pdf-note-citations.vitest.ts) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx)

### A13

**Embedded highlights belong to PDF bytes**

Snapshot version, page and unique match gate edits. Existing indirect identity can survive resize. New marks receive objects, appearance and page membership. Requesting only an existing indirect ID can skip writing, unlike promotion from a direct dictionary.

[`savePdfAnnotation`](../../../../src/main/pdf-annotations.ts#L233) · [`overwriteWorkspaceFileIfVersion`](../../../../src/main/workspace-mutations.ts#L190) · [pdf-annotations.test.ts](../../../../tests/pdf-annotations.test.ts) · [pdf-annotation-geometry.vitest.ts](../../../../tests/pdf-annotation-geometry.vitest.ts)

### A14

**Moving paths includes link integrity**

Move logic computes rewrites against before/after paths, rereads sources and verifies publication. Recovery is guarded against interference. PDF binaries can be targets without being rewritten. Board order remapping remains separate.

[`runLinkedWorkspaceMove`](../../../../src/main/workspace-linked-move.ts#L78) · [`rewriteNoteLinksWithCount`](../../../../src/shared/note-link-updates.ts#L70) · [`remapTaskBoardOrderAfterFileMoves`](../../../../src/renderer/src/features/workspace/taskBoardConfig.ts#L72) · [workspace-linked-move.test.ts](../../../../tests/workspace-linked-move.test.ts) · [pdf-notes-move-recovery.test.ts](../../../../tests/pdf-notes-move-recovery.test.ts)

### A15

**Root and reading position differ in durability**

Session flush failure is logged while dirty-save failure blocks switching. The lease commits before selection. Main validates the directory and advances generation on change. Validated session snapshots serialize in root-keyed app storage and cannot authorize a root.

[`switchWorkspaceSafely`](../../../../src/renderer/src/features/files/workspaceTransition.ts#L15) · [`selectWorkspace`](../../../../src/main/app-config.ts#L331) · [`saveWorkspaceSession`](../../../../src/main/workspace-session.ts#L33) · [workspace-transition.vitest.ts](../../../../tests/workspace-transition.vitest.ts) · [workspace-session-lifecycle.vitest.tsx](../../../../tests/workspace-session-lifecycle.vitest.tsx)

### A16

**Cancellation is specific to each operation**

On root change MCP clears the handler and fails pending commands. Reminders clears sender/root/generation watches. Calendar watches are sender-based and clear on disable. The previous index closes on opening another root. Article acquisition captures its launch root.

[`registerAgentTaskAccessIpc`](../../../../src/main/agent-task-access.ts#L8) · [`registerAppleRemindersWatchIpc`](../../../../src/main/apple-reminders-watch.ts#L25) · [`registerAppleCalendarWatchIpc`](../../../../src/main/apple-calendar-watch.ts#L15) · [`openWorkspaceIndex`](../../../../src/main/workspace-index-runtime.ts#L24) · [`importPdfArticle`](../../../../src/main/pdf-article-import.ts#L207) · [apple-calendar-watch.test.ts](../../../../tests/apple-calendar-watch.test.ts) · [apple-reminders-watch.test.ts](../../../../tests/apple-reminders-watch.test.ts)

### A17

**Repository state decides Git conflicts**

Auto-sync checks destination and history and can apply configured resolution policy. Abort guards against changed working contents. Historical restore refuses parent repositories and delegates recovery copying. A draft overlap and a Git conflict on one file have different baselines.

[`autoSyncGitRemote`](../../../../src/main/git-file-status.ts#L2246) · [`abortGitRemoteReconciliation`](../../../../src/main/git-file-status.ts#L1832) · [`restoreGitFileRevision`](../../../../src/main/git-file-history.ts#L326) · [`restoreWorkspaceFileWithRecovery`](../../../../src/main/workspace-mutations.ts#L234) · [git-file-status.test.ts](../../../../tests/git-file-status.test.ts) · [file-history-view.vitest.tsx](../../../../tests/file-history-view.vitest.tsx)
### A18

**Counterexample from review • a project rename can reach a dirty buffer**

The paired-item mutation in [`useAppleRemindersSync`](../../../../src/renderer/src/features/reminders/useAppleRemindersSync.ts#L57) checks dirtiness before and inside the transform. Earlier in that runtime, [`reconcileRemindersProjects`](../../../../src/renderer/src/features/reminders/remindersProjects.ts#L24) can invoke the project update callback with outbound mapping updates disabled. [`changeAssignments`](../../../../src/renderer/src/features/task-board/useTaskBoardProjects.ts#L72) checks current membership and calls the general [`useTaskFileMutation`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) directly. A changed assignment is protected. An unrelated dirty body with unchanged membership has no equivalent dirty veto on this path and could be saved alongside a rename. This is a static inference. [reminders-project-reconciliation.test.ts](../../../../tests/reminders-project-reconciliation.test.ts) and [projects.vitest.tsx](../../../../tests/task-board/projects.vitest.tsx) cover adjacent cases, with no integrated assertion found for this combination.

### A19

**Counterexample from review • a shared setter is narrower than a shared workflow**

[`changeTaskWorkflow`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L526) treats a lifecycle request from a closed task to another closed status as unchanged and disallows moving cancelled tasks. [`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) accepts schema-valid status updates via [`setTaskLifecycle`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L466) directly. [`applyReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L200) compares the open/closed distinction to Apple completion before using that setter. The shared write representation cannot establish universal transition permissions. Compare [`agentTaskSchemas`](../../../../src/shared/agent-tasks.ts#L45), [task-board-workflow.test.ts](../../../../tests/task-board-workflow.test.ts) and [agent-task-commands.test.ts](../../../../tests/agent-task-commands.test.ts).
