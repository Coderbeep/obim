# Language evidence

[Map](../README.md) · Where UI, commands and storage use the same word differently. Source links point to the working tree. Tests are specifications read during analysis.

### L01

**Workspace, item and tab**

A folder scopes storage. A file, history and Git conflict can share one path yet have distinct resource keys. Two tab IDs can show one resource with separate navigation stacks and positions. A board needs no backing file.

[`WorkspaceItem`](../../../../src/shared/workspace.ts#L130) · [`WorkspaceSessionTab`](../../../../src/shared/workspace-session.ts#L52) · [workspace-file-split.vitest.tsx](../../../../tests/workspace-file-split.vitest.tsx)

### L02

**Empty day and empty note**

A daily-note-day key contains an anticipated Markdown path. Existence is separate. Even the created file has an empty body because the date lives in the header.

[`createDailyNoteDayWorkspaceItem`](../../../../src/shared/workspace.ts#L163) · [`dailyNoteInitialContent`](../../../../src/renderer/src/features/daily-notes/dailyNotes.ts#L12) · [daily-note-navigation.vitest.tsx](../../../../tests/daily-note-navigation.vitest.tsx)

### L03

**Task, subtask and checkbox**

A task is typed Markdown, sometimes retained with diagnostics. A checkbox alone does not classify the note. Board subtasks use an expected sequence, while inspector checkboxes address syntax markers in a view. Neither changes lifecycle.

[`parseTaskMarkdown`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L237) · [`changeTaskNoteSubtasks`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L485) · [`toggleInspectorTask`](../../../../src/renderer/src/features/editor/inspector/NoteTasks.tsx#L10) · [task-note-subtasks.test.ts](../../../../tests/task-note-subtasks.test.ts)

### L04

**Done and stage**

Done appears beside Backlog, Doing and Review. Only the latter three are stages. Done and cancelled close a task, reopening clears closure and the previous active stage can survive.

[`TASK_BOARD_WORKFLOW_COLUMNS`](../../../../src/renderer/src/shared/taskBoard.ts#L36) · [`TASK_NOTE_STAGES`](../../../../src/shared/note-type-templates.ts#L40) · [`TASK_NOTE_STATUSES`](../../../../src/shared/note-type-templates.ts#L36) · [`setTaskLifecycle`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L466) · [task-board-workflow.test.ts](../../../../tests/task-board-workflow.test.ts)

### L05

**Project and Inbox**

Missing membership reads as Inbox without rewriting YAML. Projects can be configured or discovered. The README calls layout disposable, but hidden flags, colors, empty projects, manual order and pins cannot all be inferred from task notes.

[`getTaskProject`](../../../../src/renderer/src/shared/taskBoard.ts#L81) · [`deriveTaskBoardProjects`](../../../../src/renderer/src/features/task-board/taskBoardModel.ts#L468) · [`TASK_BOARD_CONFIG_RELATIVE_PATH`](../../../../src/shared/task-board-config.ts#L2) · [task-board-config-files.vitest.ts](../../../../tests/task-board-config-files.vitest.ts)

### L06

**Task name, title and filename**

MCP title maps to taskName. An authored task-title outranks the filename stem. The creation filename is sanitized independently. A later rename changes a fallback title and client address, even when an authored title stays put.

[`taskFilenameForTitle`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L93) · [`parseTaskMarkdown`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L237) · [`taskInput`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L56) · [task-board-titles.test.ts](../../../../tests/task-board-titles.test.ts)

### L07

**Dirty, stale and conflicting**

The root README says agent updates reject unsaved edits. The handler test explicitly “updates a stable unsaved task draft and preserves typing accepted during persistence”. Dirty compares draft and saved text. Stale compares requested and current source. An unresolved conflict blocks the mutation separately.

[README.md](../../../../README.md) · [`useAgentTaskAccess`](../../../../src/renderer/src/features/task-board/useAgentTaskAccess.ts#L19) · [`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) · [`useTaskFileMutation`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx)

### L08

**Version and revision**

A file version uses optional device/inode identity, mtime and size. An MCP version hashes source, a creation hash covers input, and the workspace revision tracks operations. None identifies a Git commit.

[`toWorkspaceFileVersion`](../../../../src/main/workspace-files.ts#L25) · [`taskSourceVersion`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L21) · [`getWorkspaceRevision`](../../../../src/main/workspace-mutations.ts#L15) · [agent-task-commands.test.ts](../../../../tests/agent-task-commands.test.ts)

### L09

**Calendar and date**

A due date belongs to a task. Deferral advances that date. A timed Apple event uses instants and a time zone, an all-day interval has an exclusive end. Neither identifies the daily note.

[`CalendarTaskActionsHost`](../../../../src/renderer/src/features/daily-notes/CalendarTaskActions.tsx#L63) · [`AppleCalendarInterval`](../../../../src/shared/apple-calendar.ts#L20) · [`occurrenceId`](../../../../native/apple-calendar.swift#L246) · [calendar-task-actions.vitest.tsx](../../../../tests/calendar-task-actions.vitest.tsx)

### L10

**Reminder, list and section**

A local reminders-id is a UUID. The link stores Apple identities and a baseline. A calendarId here can mean a Reminders list or even a virtual section container. Matching titles do not identify a pair.

[`readRemindersSyncId`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L180) · [`RemindersSyncLink`](../../../../src/shared/reminders-sync.ts#L22) · [`sectionCalendarId`](../../../../src/shared/reminders-sections.ts#L4) · [`findReminder`](../../../../native/apple-reminders.swift#L290) · [reminders-sections.test.ts](../../../../tests/reminders-sections.test.ts)

### L11

**Completion, notes and tags**

Both done and cancelled project to completed. An already cancelled task can stay cancelled. Recognized title prefixes encode stage. Notes mean the post-YAML body, with unknown baseline distinct from empty. Section tags cross, legacy tags stay local.

[`taskReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L114) · [`applyReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L200) · [remindersNotes.ts](../../../../src/renderer/src/features/reminders/remindersNotes.ts) · [reminders-sync.test.ts](../../../../tests/reminders-sync.test.ts)

### L12

**Metadata**

The YAML editor sees fields. A task form sees a selected subset and the user's original values. MCP first compares whole source and can remove two obsolete agent fields. A YAML-like opening inside the body remains body text.

[`editFrontmatterSource`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L187) · [`updateTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L384) · [`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) · [agent-task-commands.test.ts](../../../../tests/agent-task-commands.test.ts)

### L13

**External change and conflict**

A controlled replacement is external to a CodeMirror transaction even when another host action originated it. A draft conflict uses saved and disk text. A Git conflict uses repository stages.

[`externalEditorChanges`](../../../../src/renderer/src/features/editor/externalEditorChanges.ts#L7) · [`reconcileFileBuffer`](../../../../src/renderer/src/features/files/fileReconciliation.ts#L67) · [`resolveGitConflict`](../../../../src/main/git-file-status.ts#L1666) · [external-editor-changes.vitest.ts](../../../../tests/external-editor-changes.vitest.ts)

### L14

**Reference, mention and highlight**

A page link may show no mark. Repeated range mentions can produce one yellow highlight. A matching embedded mark can share backlinks but keeps its own color and independent lifetime.

[`parsePdfDestination`](../../../../src/renderer/src/shared/pdfDeepLink.ts#L18) · [`usePdfReferences`](../../../../src/renderer/src/features/files/usePdfReferences.ts#L29) · [`savePdfAnnotation`](../../../../src/main/pdf-annotations.ts#L233) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx)

### L15

**PDF note and PDF export**

A companion is a member of the sibling folder named with the full filename plus .notes. A referring note can live elsewhere. Export renders a separate document. Article import brings an existing paper into the root.

[`getPdfNotesGroups`](../../../../src/shared/explorer-pdf-notes.ts#L51) · [`attachPdfNote`](../../../../src/main/explorer-pdf-notes.ts#L197) · [`registerNotePdfExportIpc`](../../../../src/main/note-pdf-export.ts#L108) · [`importPdfArticle`](../../../../src/main/pdf-article-import.ts#L207) · [explorer-pdf-notes.test.ts](../../../../tests/explorer-pdf-notes.test.ts)

### L16

**Index and current document**

SQLite projects disk. An overlay can replace a document by path or add an unindexed open buffer. Reader search indexes pages independently. An indexed match alone cannot establish the latest authored value.

[`WorkspaceIndex`](../../../../src/main/workspace-index.ts#L268) · [`loadCurrentWorkspaceDocuments`](../../../../src/renderer/src/features/workspace/workspaceIndexOverlay.ts#L70) · [workspace-properties.test.ts](../../../../tests/workspace-properties.test.ts) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx)

### L17

**Switch, cancellation and unsubscribe**

Preparing a transition advances renderer generation even if cancelled. Failing a pending call, ignoring a stale response and stopping a listener have different consequences. None proves a provider rolled back.

[`beginWorkspaceTransition`](../../../../src/renderer/src/store/workspaceTransitionStore.ts#L78) · [`failPending`](../../../../src/main/agent-task-access.ts#L22) · [`useAppleCalendarEvents`](../../../../src/renderer/src/features/daily-notes/useAppleCalendarEvents.ts#L153) · [workspace-transition.vitest.ts](../../../../tests/workspace-transition.vitest.ts)

### L18

**Saved, committed and uploaded**

Saving advances a buffer baseline. A Git commit can succeed while upload fails and the last uploaded revision remains older. Reminders tracks a separate per-pair common state.

[`completedGitSyncOutcome`](../../../../src/main/git-sync-outcome.ts#L21) · [`RemindersSyncLink`](../../../../src/shared/reminders-sync.ts#L22) · [git-sync-outcome.test.ts](../../../../tests/git-sync-outcome.test.ts)
