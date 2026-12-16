# Behavior evidence

[Map](../README.md) · Journeys from gesture to result, including alternative and failure paths. Source links point to the working tree. Tests are specifications read during analysis.

### B01

**Browse to a date**

Inspector selection and opening differ. Opening checks tabs, the file tree and retained metadata before constructing a day key. This view allocates no editable note buffer. In-place navigation can still save the departing tab.

[`DailyNotesCalendar`](../../../../src/renderer/src/features/daily-notes/DailyNotesCalendar.tsx#L171) · [`useDailyNoteOpen`](../../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts#L33) · [`createDailyNoteDayWorkspaceItem`](../../../../src/shared/workspace.ts#L163) · [daily-notes-calendar.vitest.tsx](../../../../tests/daily-notes-calendar.vitest.tsx) · [daily-note-day-view.vitest.tsx](../../../../tests/daily-note-day-view.vitest.tsx)

### B02

**Make that date a note**

Repeated clicks coalesce. Explicit creation suppresses another history entry, requests empty initial content and offers Undo. The opener rechecks generation and tab before navigating. Failure allows retry. A later-discovered file opens without creation.

[`DailyNoteDayView`](../../../../src/renderer/src/features/daily-notes/DailyNoteDayView.tsx#L12) · [`createMarkdownFile`](../../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts#L35) · [`dailyNoteInitialContent`](../../../../src/renderer/src/features/daily-notes/dailyNotes.ts#L12) · [daily-note-day-view.vitest.tsx](../../../../tests/daily-note-day-view.vitest.tsx)

### B03

**Open a task in several views**

Discovery overlays editor buffers on indexed candidates, including repairable malformed notes. Overtaken refreshes are discarded or repeated. Calendar groups open tasks by valid due date independently of manual order and daily-note existence.

[`createTaskBoardWorkspaceService`](../../../../src/renderer/src/features/task-board/taskBoardWorkspace.ts#L64) · [`discoveredTasks`](../../../../src/renderer/src/features/daily-notes/DailyNotesCalendar.tsx#L184) · [workspace.vitest.tsx](../../../../tests/task-board/workspace.vitest.tsx) · [daily-notes-calendar.vitest.tsx](../../../../tests/daily-notes-calendar.vitest.tsx)

### B04

**Drag a card**

Reparse, reject moving a cancelled task, translate Done into closure. Pure reordering changes only configuration. A successful project change can survive failed placement, leaving a separate layout error.

[`changeTaskWorkflow`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L526) · [`useTaskActions`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L224) · [`updateTaskBoardConfig`](../../../../src/renderer/src/features/workspace/taskBoardConfig.ts#L45) · [task-actions.vitest.tsx](../../../../tests/task-board/task-actions.vitest.tsx)

### B05

**Reschedule while someone edits**

Calendar submits originals. The transform patches changed fields on latest source. A conflicting third value leaves the dialog draft intact. Otherwise path serialization, staging against expected text and identity-checked settlement protect subsequent typing.

[`CalendarTaskActionsHost`](../../../../src/renderer/src/features/daily-notes/CalendarTaskActions.tsx#L63) · [`updateTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L384) · [`useTaskFileMutation`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) · [calendar-task-actions.vitest.tsx](../../../../tests/calendar-task-actions.vitest.tsx)

### B06

**Read, update or retry through MCP**

The handler reports dirty state, checks the digest and tests equality inside mutation. A matching unsaved draft can persist while later typing survives. Create records intent then the relative path. Missing or incomplete receipts after an attempted write have different implications. An existing incomplete receipt blocks blind retry, a completely absent receipt cannot deduplicate.

[`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) · [`useAgentTaskAccess`](../../../../src/renderer/src/features/task-board/useAgentTaskAccess.ts#L19) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx) · [agent-task-commands.test.ts](../../../../tests/agent-task-commands.test.ts)

### B07

**Exchange a saved note**

A dirty path waits for save or revert. Sync pairs the local UUID with checkpointed Apple identities, separates stage from title and compares both sides to baseline. Divergence stops the affected change. It rechecks local fields before patching, including optional body replacement.

[`useAppleRemindersSync`](../../../../src/renderer/src/features/reminders/useAppleRemindersSync.ts#L57) · [`syncReminders`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L260) · [`applyReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L200) · [reminders-sync.test.ts](../../../../tests/reminders-sync.test.ts) · [reminders-sync-runtime.vitest.tsx](../../../../tests/reminders-sync-runtime.vitest.tsx)

### B08

**Confirm native results**

The adapter presents sections as project containers. Native metadata changes require readback. Unexpected section or tags cannot establish a successful checkpoint. Legacy list mappings follow another path. A missing note alone never authorizes remote deletion.

[`createRemindersSectionsAdapter`](../../../../src/renderer/src/features/reminders/remindersSections.ts#L18) · [`executeSections`](../../../../native/apple-reminders.swift#L687) · [`ObimWriteReminderMetadata`](../../../../native/apple-reminders-metadata.m#L241) · [reminders-sections.test.ts](../../../../tests/reminders-sections.test.ts) · [reminders-sync.test.ts](../../../../tests/reminders-sync.test.ts)

### B09

**Change an event**

Range consumers share reads and discard stale months. Native edits recheck occurrence, zone and revision. Create records uncertainty before dispatch so an interrupted request cannot simply create again. Success updates subscribers.

[`useAppleCalendarEvents`](../../../../src/renderer/src/features/daily-notes/useAppleCalendarEvents.ts#L153) · [`exactTarget`](../../../../native/apple-calendar.swift#L393) · [`executeCalendarCreate`](../../../../src/main/apple-calendar-create-attempts.ts#L176) · [apple-calendar-events.vitest.tsx](../../../../tests/apple-calendar-events.vitest.tsx) · [apple-calendar-create-attempts.test.ts](../../../../tests/apple-calendar-create-attempts.test.ts)

### B10

**Receive a disk change**

Watcher or focus triggers rereading after composition and saves. Retry a failed read once and ignore superseded requests. Merge base, draft and disk. Even disjoint edits can form invalid task metadata. A conflict preserves the draft and available remote copy for review.

[`useWorkspaceFileChanges`](../../../../src/renderer/src/app/useWorkspaceFileChanges.ts#L23) · [`reconcileFileBuffer`](../../../../src/renderer/src/features/files/fileReconciliation.ts#L67) · [workspace-file-changes.vitest.tsx](../../../../tests/workspace-file-changes.vitest.tsx) · [file-reconciliation.vitest.ts](../../../../tests/file-reconciliation.vitest.ts)

### B11

**Save without a watcher signal**

Main checks the opened version before replacement. The ordinary save can reread, merge and retry once. Continued churn leaves a retryable draft. The host maps CodeMirror history and selection through controlled changes and excludes them from undo.

[`overwriteWorkspaceFileIfVersion`](../../../../src/main/workspace-mutations.ts#L190) · [`persistReconciledFile`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L115) · [`externalEditorChanges`](../../../../src/renderer/src/features/editor/externalEditorChanges.ts#L7) · [workspace-mutations.test.ts](../../../../tests/workspace-mutations.test.ts) · [external-editor-changes.vitest.ts](../../../../tests/external-editor-changes.vitest.ts)

### B12

**Cite a passage**

Copy puts Markdown on the clipboard. Once authored, open drafts override indexed occurrences. Resolution checks the actual PDF. Equal ranges produce one yellow mark until the last disappears. Page links add none. A matching embedded mark keeps its color and combines backlinks.

[`copyReference`](../../../../src/renderer/src/features/files/PDFViewer.tsx#L1645) · [`usePdfReferences`](../../../../src/renderer/src/features/files/usePdfReferences.ts#L29) · [`referenceKey`](../../../../src/renderer/src/features/files/PDFViewer.tsx#L140) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx)

### B13

**Save or resize a mark**

The save validates a snapshot, adds or edits a PDF dictionary and conditionally replaces the file. A failed resize retains the prior selection. Removing a citation leaves the mark. Main supports promotion of direct dictionaries, but the viewer copies text or page for a direct pdfobj target.

[`savePdfAnnotation`](../../../../src/main/pdf-annotations.ts#L233) · [`copyReference`](../../../../src/renderer/src/features/files/PDFViewer.tsx#L1645) · [pdf-annotations.test.ts](../../../../tests/pdf-annotations.test.ts) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx)

### B14

**Move a paper and notes**

A grouped move coordinates destinations. The linked move checks Markdown again before rewriting, preserves annotation fragments and attempts rollback after failure. Deleting the PDF does not cascade to companions.

[`movePdfWithNotes`](../../../../src/main/explorer-pdf-notes.ts#L240) · [`runLinkedWorkspaceMove`](../../../../src/main/workspace-linked-move.ts#L78) · [explorer-pdf-notes.test.ts](../../../../tests/explorer-pdf-notes.test.ts) · [workspace-linked-move.test.ts](../../../../tests/workspace-linked-move.test.ts)

### B15

**Leave a folder**

Flush session, enter transition, cancel Git, drain work and save drafts. Failed saves block selection. Cancellation or selector failure releases the lease. Success normally freezes the renderer until reload. An article import can still finish against its captured root.

[`switchWorkspaceSafely`](../../../../src/renderer/src/features/files/workspaceTransition.ts#L15) · [`importPdfArticle`](../../../../src/main/pdf-article-import.ts#L207) · [workspace-transition.vitest.ts](../../../../tests/workspace-transition.vitest.ts) · [pdf-article-import.test.ts](../../../../tests/pdf-article-import.test.ts)

### B16

**Retire observers**

Root change rejects pending agent calls, reconciles the endpoint and clears Reminders subscriptions. Calendar stops on disable or final unsubscribe. The index closes its old watcher on the next different-root open.

[`registerAgentTaskAccessIpc`](../../../../src/main/agent-task-access.ts#L8) · [`registerAppleRemindersWatchIpc`](../../../../src/main/apple-reminders-watch.ts#L25) · [`registerAppleCalendarWatchIpc`](../../../../src/main/apple-calendar-watch.ts#L15) · [`openWorkspaceIndex`](../../../../src/main/workspace-index-runtime.ts#L24) · [agent-task-access.test.ts](../../../../tests/agent-task-access.test.ts) · [apple-calendar-events.vitest.tsx](../../../../tests/apple-calendar-events.vitest.tsx)

### B17

**Discard late results**

File search immediately publishes names, ignores older queries and leaves names on index failure. Session restore checks root and intervening navigation. Recovered conflicted drafts retain their base even for task previews without tabs.

[`useFileSearch`](../../../../src/renderer/src/features/search/useFileSearch.tsx#L36) · [`useWorkspaceSession`](../../../../src/renderer/src/app/useWorkspaceSession.ts#L261) · [file-search.vitest.tsx](../../../../tests/file-search.vitest.tsx) · [workspace-session-lifecycle.vitest.tsx](../../../../tests/workspace-session-lifecycle.vitest.tsx)

### B18

**Bring Git changes back**

Historical restore validates a token and conditionally changes the worktree with recovery. Pull refuses divergence. Explicit reconciliation and configured automatic sync can resolve it. Host reload skips buffers changed since the operation started.

[`restoreGitFileRevision`](../../../../src/main/git-file-history.ts#L326) · [`pullGitRemote`](../../../../src/main/git-file-status.ts#L1169) · [`reloadGitChangedFiles`](../../../../src/renderer/src/features/git/reloadGitChangedFiles.ts#L14) · [git-file-status.test.ts](../../../../tests/git-file-status.test.ts) · [file-history-view.vitest.tsx](../../../../tests/file-history-view.vitest.tsx)
### B19

**Counterexample from review • type a PDF link while moving a file**

Main can commit disk rewrites while typing continues against the projected path. [`applyBackgroundNoteLinkMoveAtom`](../../../../src/renderer/src/store/fileBufferStore.ts#L47) uses before/after paths and earlier text to distinguish old links from newly authored ones. If target identity remains ambiguous it records candidate destinations. [`repairPdfReferenceTarget`](../../../../src/renderer/src/features/files/pdfReferenceActions.ts#L14) requires a still-valid choice and a unique occurrence. A repeated destination requires an in-note edit. Resolving one captured ambiguity can leave a dirty draft until the rest are settled. See [pdf-background-link-conflicts.vitest.ts](../../../../tests/pdf-background-link-conflicts.vitest.ts) and [pdf-reference-actions.vitest.ts](../../../../tests/pdf-reference-actions.vitest.ts).
