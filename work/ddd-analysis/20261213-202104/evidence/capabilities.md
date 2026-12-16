# Capabilities evidence

[Map](../README.md) · What an operator or client can accomplish and what can prevent it. Source links point to the working tree. Tests are specifications read during analysis.

### C01

**Arrange and revisit work**

Open in place or in a new tab, split, move and traverse history. A single-tab split moves the pane intact. A multi-tab split transfers one tab. A stale target cannot advance history. Focus temporarily changes presentation.

[`openWorkspaceResource`](../../../../src/renderer/src/store/workspaceTransitions.ts#L81) · [`splitWorkspaceTab`](../../../../src/renderer/src/store/workspaceTransitions.ts#L308) · [`commitWorkspaceHistoryNavigation`](../../../../src/renderer/src/store/workspaceTransitions.ts#L378) · [`useFocusMode`](../../../../src/renderer/src/app/useFocusMode.ts#L21) · [workspace-navigation.vitest.tsx](../../../../tests/workspace-navigation.vitest.tsx)

### C02

**Switch folders safely**

Attempt a position flush, lease the transition, cancel Git, drain work and save drafts. Failed position persistence is logged. Unsaved content blocks selection. Cancelling preparation retains the old root. Success normally holds the lease through reload.

[`switchWorkspaceSafely`](../../../../src/renderer/src/features/files/workspaceTransition.ts#L15) · [workspace-transition.vitest.ts](../../../../tests/workspace-transition.vitest.ts)

### C03

**Retire old access**

Changing roots fails outstanding MCP calls and clears the Reminders watch. Calendar clears on disablement and filters late reads in the renderer. Failing a caller does not roll back a completed file write.

[`registerAgentTaskAccessIpc`](../../../../src/main/agent-task-access.ts#L8) · [`registerAppleRemindersWatchIpc`](../../../../src/main/apple-reminders-watch.ts#L25) · [`registerAppleCalendarWatchIpc`](../../../../src/main/apple-calendar-watch.ts#L15) · [agent-task-access.test.ts](../../../../tests/agent-task-access.test.ts) · [apple-calendar-events.vitest.tsx](../../../../tests/apple-calendar-events.vitest.tsx)

### C04

**Find and inspect files**

Name results appear first. Eligible queries of at least three trimmed characters interleave indexed text ahead of weaker matches, deduplicated by path. Link and image-only queries skip content. Errors leave names usable. Large text may open as a bounded preview with retry or external open.

[`useFileSearch`](../../../../src/renderer/src/features/search/useFileSearch.tsx#L36) · [`LargeFilePreview`](../../../../src/renderer/src/features/editor/LargeFilePreview.tsx#L26) · [file-search.vitest.tsx](../../../../tests/file-search.vitest.tsx) · [large-file-preview.vitest.tsx](../../../../tests/large-file-preview.vitest.tsx)

### C05

**Organize and relocate**

Commands, explorer actions and drag gestures reach file operations. Link-aware moves plan affected Markdown, check for intervening edits and attempt rollback on failure. Restoration can itself fail. Binary targets do not become rewrite sources.

[`createActionCommands`](../../../../src/renderer/src/features/actions/actionCommands.ts#L71) · [`runLinkedWorkspaceMove`](../../../../src/main/workspace-linked-move.ts#L78) · [`rewriteNoteLinksWithCount`](../../../../src/shared/note-link-updates.ts#L70) · [workspace-linked-move.test.ts](../../../../tests/workspace-linked-move.test.ts)

### C06

**Write and reclassify**

Insert Markdown, edit fields or expose YAML. Conversion to Task preserves the body. Removing the type can leave task properties dormant. Unknown authored types can display as Note without being normalized away.

[`insertMarkdown`](../../../../src/renderer/src/features/editor/useMarkdownInsertRequest.ts#L43) · [`convertNoteToTask`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L180) · [`setYamlEditing`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L212) · [`deriveExactNoteType`](../../../../src/renderer/src/features/editor/extensions/noteType.ts#L7) · [note-type-selector.vitest.tsx](../../../../tests/note-type-selector.vitest.tsx)

### C07

**Continue after external edits**

Independent changes can merge. Overlap or invalid combined metadata can force review. Keep a draft against a reviewed version or recheck before reloading. Controlled text changes avoid adding a local undo step.

[`reconcileFileBuffer`](../../../../src/renderer/src/features/files/fileReconciliation.ts#L67) · [`FileConflictDialog`](../../../../src/renderer/src/features/files/FileConflictDialog.tsx#L55) · [`externalEditorChanges`](../../../../src/renderer/src/features/editor/externalEditorChanges.ts#L7) · [external-edits-flow.vitest.tsx](../../../../tests/external-edits-flow.vitest.tsx) · [file-conflict-dialog.vitest.tsx](../../../../tests/file-conflict-dialog.vitest.tsx)

### C08

**Browse or create a day**

Existing files reopen. A missing day can be navigated without creating its note, even though departure may save another note. Explicit creation starts empty and offers Undo. Failure does not create a numbered substitute.

[`useDailyNoteOpen`](../../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts#L33) · [`dailyNoteDateFromPath`](../../../../src/renderer/src/features/daily-notes/dailyNotes.ts#L17) · [daily-note-navigation.vitest.tsx](../../../../tests/daily-note-navigation.vitest.tsx) · [daily-note-day-view.vitest.tsx](../../../../tests/daily-note-day-view.vitest.tsx)

### C09

**Schedule and complete from multiple views**

Calendar delegates task creation, editing, completion and deferral to board actions. Deferral needs a parseable due day and offers guarded Undo. Stale workspace drafts can be copied but cannot be submitted. Moving a cancelled task requires reopening.

[`CalendarTaskActionsHost`](../../../../src/renderer/src/features/daily-notes/CalendarTaskActions.tsx#L63) · [`changeTaskWorkflow`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L526) · [calendar-task-actions.vitest.tsx](../../../../tests/calendar-task-actions.vitest.tsx) · [task-board-workflow.test.ts](../../../../tests/task-board-workflow.test.ts)

### C10

**Change details without rebuilding the note**

Path serialization, composition waits and original snapshot comparisons protect a field edit. Independent changes survive, a divergent third value fails. Toggling a checkbox requires the expected list sequence.

[`useTaskFileMutation`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) · [`updateTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L384) · [`changeTaskNoteSubtasks`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L485) · [task-board-files.test.ts](../../../../tests/task-board-files.test.ts) · [task-note-subtasks.test.ts](../../../../tests/task-note-subtasks.test.ts)

### C11

**Curate a board**

Configure or discover projects, filter, sort, pin and manually reorder. Moving among visible slots preserves unrelated order. Pins track path changes. Some moves also change the note, unlike pure presentation changes.

[`deriveTaskBoardProjects`](../../../../src/renderer/src/features/task-board/taskBoardModel.ts#L468) · [`filterTaskBoardTasks`](../../../../src/renderer/src/features/task-board/taskBoardModel.ts#L610) · [`orderAfterMove`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L192) · [task-board-config-files.vitest.ts](../../../../tests/task-board-config-files.vitest.ts) · [task-board-model.test.ts](../../../../tests/task-board-model.test.ts)

### C12

**Manage tasks from MCP**

With local access enabled and a handler, list projects and tasks, read, create or update. Select existing projects. Reuse matching request input to retrieve a recorded creation. Ambiguous receipts and moved paths stop retries. A stable dirty draft can be saved.

[`startAgentTaskServer`](../../../../src/main/agent-task-server.ts#L24) · [`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx) · [agent-task-commands.test.ts](../../../../tests/agent-task-commands.test.ts)

### C13

**Exchange tasks with Reminders**

Pair by local UUID and native identity. Merge independent field changes, distinguish stage prefixes, share body text and merge section tags. Dirty notes wait. Divergent notes and uncertain outgoing creation require review.

[`syncReminders`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L260) · [`mergeReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L135) · [reminders-sync.test.ts](../../../../tests/reminders-sync.test.ts) · [reminders-sections.test.ts](../../../../tests/reminders-sections.test.ts)

### C14

**Delete versus disconnect**

Remote deletion can cancel a retained task. Missing local files alone grant no deletion. Whole-container removal needs its own confirmed plan. A workspace change or same-size content edit can stop queued Trash. Disconnect leaves content.

[`prepareRemindersContainerDeletion`](../../../../src/renderer/src/features/reminders/remindersDeletion.ts#L31) · [`finishRemindersContainerDeletion`](../../../../src/renderer/src/features/reminders/remindersDeletion.ts#L144) · [`disconnectRemindersAccount`](../../../../src/main/reminders-sync-state.ts#L228) · [reminders-trash.test.ts](../../../../tests/reminders-trash.test.ts) · [reminders-deletion.test.ts](../../../../tests/reminders-deletion.test.ts)

### C15

**Manage events**

Read selected calendars, create, update, move within one account or delete supported events. Permission, calendar writability, interval and precise revision gate changes. Invitations or repeating events may remain display-only. Confirmed mutations patch snapshots and refresh.

[`mutate`](../../../../native/apple-calendar.swift#L448) · [`readOnlyReason`](../../../../native/apple-calendar.swift#L352) · [`publishAppleCalendarMutation`](../../../../src/renderer/src/features/daily-notes/useAppleCalendarEvents.ts#L124) · [calendar-event-editor.vitest.tsx](../../../../tests/calendar-event-editor.vitest.tsx)

### C16

**Acquire a paper and keep companions**

Resolve DOI or arXiv, try direct PDFs or fall back to manual acquisition. Create or attach ordinary notes. A grouped move coordinates collision suffixes. Deleting a PDF does not cascade to its notes.

[`importPdfArticle`](../../../../src/main/pdf-article-import.ts#L207) · [`createPdfNote`](../../../../src/main/explorer-pdf-notes.ts#L135) · [`movePdfWithNotes`](../../../../src/main/explorer-pdf-notes.ts#L240) · [pdf-article-import.test.ts](../../../../tests/pdf-article-import.test.ts) · [explorer-pdf-notes.test.ts](../../../../tests/explorer-pdf-notes.test.ts)

### C17

**Cite or annotate**

Copy a page or passage link and author it in Markdown. Removing the last range reference clears derived paint. Save or resize a colored PDF mark independently. Getting a direct dictionary's durable reference can itself require a PDF write.

[`usePdfReferences`](../../../../src/renderer/src/features/files/usePdfReferences.ts#L29) · [`savePdfAnnotation`](../../../../src/main/pdf-annotations.ts#L233) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx) · [pdf-annotations.test.ts](../../../../tests/pdf-annotations.test.ts)

### C18

**Print a separate document**

Render supported Markdown, math and readable PDF links, omit frontmatter and escape raw HTML. Printing creates an output file without changing the cited paper.

[`notePdfBodySource`](../../../../src/renderer/src/features/files/notePdfMarkdown.ts#L117) · [`renderNotePdfMarkdown`](../../../../src/renderer/src/features/files/notePdfMarkdown.ts#L131) · [`renderPdf`](../../../../src/main/note-pdf-export.ts#L69) · [note-pdf-export.test.ts](../../../../tests/note-pdf-export.test.ts) · [note-pdf-export-dialog.vitest.tsx](../../../../tests/note-pdf-export-dialog.vitest.tsx)

### C19

**Recover, synchronize or back up**

Restore an eligible historical blob as a local change with recovery support. Parent-repository restores fail. Remote upload is independent of commit success. Files-only backup stages outside the source, excluding Git internals and refusing interior symlinks.

[`restoreGitFileRevision`](../../../../src/main/git-file-history.ts#L326) · [`completedGitSyncOutcome`](../../../../src/main/git-sync-outcome.ts#L21) · [`createWorkspaceBackup`](../../../../src/main/workspace-backup.ts#L46) · [file-history-view.vitest.tsx](../../../../tests/file-history-view.vitest.tsx) · [workspace-backup.test.ts](../../../../tests/workspace-backup.test.ts)
