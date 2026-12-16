# Structure evidence

[Map](../README.md) · Imports, public contracts, storage formats, subscriptions and runtime direction. Source links point to the working tree. Tests are specifications read during analysis.

### S01

**Electron joins runtimes**

Build aliases make shared contracts visible on both sides. Preload exposes config and API methods with removable listeners. Main checks senders. Agent commands flow in the reverse direction. These process edges cross many policies.

[electron.vite.config.ts](../../../../electron.vite.config.ts) · [`onAgentTaskCommand`](../../../../src/preload/index.ts#L43) · [`trustedIpcMain`](../../../../src/main/trusted-ipc.ts#L48) · [trusted-ipc.test.ts](../../../../tests/trusted-ipc.test.ts)

### S02

**Editor exports beyond the widget**

The app injects paste, file drop and image services. Shared modules forward frontmatter and PDF syntax from editor subpaths into main and renderer. These became external package calls during analysis. See the [scope change](../scope.md).

[package.json](../../../../package.json) · [`createEditorExtensions`](../../../../src/renderer/src/features/editor/setup.ts#L12) · [frontmatter.ts](../../../../src/shared/frontmatter.ts) · [pdf-reference.ts](../../../../src/shared/pdf-reference.ts) · [editor-setup.vitest.ts](../../../../tests/editor-setup.vitest.ts)

### S03

**Non-file resources occupy panes**

Kind plus ID forms the key. A registry selects views, then files branch by handling mode. History, conflicts, board and days need no editable file of their own. Sessions also carry unresolved drafts.

[`createWorkspaceItemKey`](../../../../src/shared/workspace.ts#L24) · [`createWorkspaceItemViews`](../../../../src/renderer/src/app/workspaceItemViews.tsx#L138) · [`restoreWorkspaceSession`](../../../../src/renderer/src/app/useWorkspaceSession.ts#L98) · [workspace-session-lifecycle.vitest.tsx](../../../../tests/workspace-session-lifecycle.vitest.tsx)

### S04

**The day opener forks**

After checking tabs and metadata the opener either creates a day item or calls a file creator. Explicit creation and later discovery can both replace the day without a new history step.

[`useDailyNoteOpen`](../../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts#L33) · [`createDailyNoteDayWorkspaceItem`](../../../../src/shared/workspace.ts#L163) · [`DailyNoteDayView`](../../../../src/renderer/src/features/daily-notes/DailyNoteDayView.tsx#L12) · [daily-note-day-view.vitest.tsx](../../../../tests/daily-note-day-view.vitest.tsx)

### S05

**Index clients choose overlays**

Main opens root-keyed SQLite in app storage and broadcasts watcher changes. Document consumers combine indexed Markdown and buffers. File search instead mixes indexed text with ranked filenames and retains name matches on failure.

[`openWorkspaceIndex`](../../../../src/main/workspace-index-runtime.ts#L24) · [`loadCurrentWorkspaceDocuments`](../../../../src/renderer/src/features/workspace/workspaceIndexOverlay.ts#L70) · [`useFileSearch`](../../../../src/renderer/src/features/search/useFileSearch.tsx#L36) · [workspace-index.vitest.ts](../../../../tests/workspace-index.vitest.ts) · [file-search.vitest.tsx](../../../../tests/file-search.vitest.tsx)

### S06

**Discovery outlives board visibility**

A store/root service subscribes to buffers, reload and configuration. It exposes discovered and ordered snapshots. Calendar groups open discovered tasks and delegates changes back to board actions. Invalid layout need not hide task files.

[`createTaskBoardWorkspaceService`](../../../../src/renderer/src/features/task-board/taskBoardWorkspace.ts#L64) · [`DailyNotesCalendar`](../../../../src/renderer/src/features/daily-notes/DailyNotesCalendar.tsx#L171) · [`CalendarTaskActionsHost`](../../../../src/renderer/src/features/daily-notes/CalendarTaskActions.tsx#L63) · [workspace.vitest.tsx](../../../../tests/task-board/workspace.vitest.tsx)

### S07

**Two commits in one gesture**

The board manifest stores projects, ordering and pins. Serialized read, transform and upsert publishes separately from workflow mutation. A note can change successfully even if placement fails.

[`TASK_BOARD_CONFIG_RELATIVE_PATH`](../../../../src/shared/task-board-config.ts#L2) · [`updateTaskBoardConfig`](../../../../src/renderer/src/features/workspace/taskBoardConfig.ts#L45) · [`writeWorkflow`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L346) · [task-actions.vitest.tsx](../../../../tests/task-board/task-actions.vitest.tsx)

### S08

**Metadata crosses packages**

The note header uses shared task templates and syntax helpers. The board adds intent comparisons. Inspector checkboxes dispatch marker changes directly to a CodeMirror view, bypassing task lifecycle.

[`convertNoteToTask`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L180) · [`instantiateTaskNoteFrontmatter`](../../../../src/shared/note-type-templates.ts#L127) · [`updateTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L384) · [`toggleInspectorTask`](../../../../src/renderer/src/features/editor/inspector/NoteTasks.tsx#L10) · [note-tasks.vitest.tsx](../../../../tests/note-tasks.vitest.tsx)

### S09

**A path queue joins writers**

Existing task writes share a transform callback, composition waits, staging and settlement. Their callers supply different stale-input policies. An operation queue and a file-version check guard different intervals.

[`useTaskFileMutation`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) · [`runFileOperation`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L32) · [`persistReconciledFile`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L115) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx)

### S10

**MCP delegates back to an open renderer**

Main matches workspace, sender and envelope ID. A renderer hook provides discovery, read, mutation and workspace-keyed storage ports. Creation intent precedes writing. Stable unsaved text can pass both update checks despite README wording.

[`registerAgentTaskAccessIpc`](../../../../src/main/agent-task-access.ts#L8) · [`useAgentTaskAccess`](../../../../src/renderer/src/features/task-board/useAgentTaskAccess.ts#L19) · [`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx)

### S11

**Reminders translates in both directions**

The runtime subscribes to buffer, workspace and native changes. A merge compares local, remote and baseline before applying task source setters. This path defers dirty notes and translates prefixes, completion and optional notes and tags.

[`mergeReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L135) · [`applyReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L200) · [`useAppleRemindersSync`](../../../../src/renderer/src/features/reminders/useAppleRemindersSync.ts#L57) · [reminders-sync-runtime.vitest.tsx](../../../../tests/reminders-sync-runtime.vitest.tsx)

### S12

**Reminders has a second enforcement point**

Main checks list or account ownership and pairing against durable state and scopes queued requests. Swift distinguishes ordinary and section operations. Objective-C handles section and tag metadata. Watch cleanup reacts to root changes.

[`assertRemindersRequestScope`](../../../../src/main/reminders-request-scope.ts#L185) · [`invokeAppleReminders`](../../../../src/main/apple-reminders.ts#L132) · [`executeSections`](../../../../native/apple-reminders.swift#L687) · [`ObimWriteReminderMetadata`](../../../../native/apple-reminders-metadata.m#L241) · [reminders-workspace-scope.test.ts](../../../../tests/reminders-workspace-scope.test.ts) · [reminders-section-main.test.ts](../../../../tests/reminders-section-main.test.ts)

### S13

**Calendar watch differs**

Renderer shares reads, counts watch consumers and checks sequence and root. Main tracks senders and responds to disablement. Native edits require an exact event reference and revision. No task identity crosses that boundary.

[`useAppleCalendarEvents`](../../../../src/renderer/src/features/daily-notes/useAppleCalendarEvents.ts#L153) · [`registerAppleCalendarWatchIpc`](../../../../src/main/apple-calendar-watch.ts#L15) · [`exactTarget`](../../../../native/apple-calendar.swift#L393) · [apple-calendar-events.vitest.tsx](../../../../tests/apple-calendar-events.vitest.tsx) · [apple-calendar-bridge.test.ts](../../../../tests/apple-calendar-bridge.test.ts)

### S14

**A generic file import points back to tasks**

Host reconciliation imports the task parser and checks PDF conflicts on concurrent edits. The host transaction filter maps accepted text. Main guards physical publication. The apparent layering is cyclic at the policy level.

[`useWorkspaceFileChanges`](../../../../src/renderer/src/app/useWorkspaceFileChanges.ts#L23) · [`validReconciledText`](../../../../src/renderer/src/features/files/fileReconciliation.ts#L12) · [`externalEditorChanges`](../../../../src/renderer/src/features/editor/externalEditorChanges.ts#L7) · [`overwriteWorkspaceFileIfVersion`](../../../../src/main/workspace-mutations.ts#L190) · [external-edits-flow.vitest.tsx](../../../../tests/external-edits-flow.vitest.tsx)

### S15

**References meet annotations in the viewer**

Buffer and index occurrences resolve to destinations. The viewer can match ranges to marks by page and geometry while refusing ambiguity. Only the annotation service crosses to a PDF object edit in this journey.

[`usePdfReferences`](../../../../src/renderer/src/features/files/usePdfReferences.ts#L29) · [`referenceKey`](../../../../src/renderer/src/features/files/PDFViewer.tsx#L140) · [`savePdfAnnotation`](../../../../src/renderer/src/features/files/pdfAnnotationService.ts#L9) · [`savePdfAnnotation`](../../../../src/main/pdf-annotations.ts#L233) · [pdf-reference-integrity.test.ts](../../../../tests/pdf-reference-integrity.test.ts) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx)

### S16

**Three other PDF paths**

Grouped moves call link-aware relocation without rewriting binary PDF snapshots. Article import captures a destination root. Export invokes a separate print document. A shared file extension gives these operations no shared commit.

[`movePdfWithNotes`](../../../../src/main/explorer-pdf-notes.ts#L240) · [`runLinkedWorkspaceMove`](../../../../src/main/workspace-linked-move.ts#L78) · [`importPdfArticle`](../../../../src/main/pdf-article-import.ts#L207) · [`registerNotePdfExportIpc`](../../../../src/main/note-pdf-export.ts#L108) · [workspace-linked-move.test.ts](../../../../tests/workspace-linked-move.test.ts) · [note-pdf-export.test.ts](../../../../tests/note-pdf-export.test.ts)

### S17

**Switching has several clocks**

Renderer transition generation advances on entry even if later cancelled. Main advances workspace generation on a changed root. The index replaces its watcher when opening another root. Draining writes, rejecting stale reads and detaching listeners are separate mechanisms.

[`switchWorkspaceSafely`](../../../../src/renderer/src/features/files/workspaceTransition.ts#L15) · [`beginWorkspaceTransition`](../../../../src/renderer/src/store/workspaceTransitionStore.ts#L78) · [`getWorkspaceGenerationSync`](../../../../src/main/app-config.ts#L49) · [`openWorkspaceIndex`](../../../../src/main/workspace-index-runtime.ts#L24) · [workspace-transition.vitest.ts](../../../../tests/workspace-transition.vitest.ts)

### S18

**Git and shared UI**

The Git runtime uses workspace queues and aborts active sync on root change. Host reload skips changed buffers. Shared controls and theme code cross these screens without supplying Git policy.

[`registerGitFileStatusIpc`](../../../../src/main/git-file-status-runtime.ts#L342) · [`reloadGitChangedFiles`](../../../../src/renderer/src/features/git/reloadGitChangedFiles.ts#L14) · [`Button`](../../../../src/renderer/src/shared/ui/button.tsx#L40) · [`applyAppTheme`](../../../../src/renderer/src/app/theme.ts#L19) · [index.css](../../../../src/renderer/src/styles/index.css) · [git-file-status-runtime.test.ts](../../../../tests/git-file-status-runtime.test.ts) · [theme.test.ts](../../../../tests/theme.test.ts)
### S19

**Counterexample from review • overlay order matters**

[`completedPaths`](../../../../src/renderer/src/features/search/SearchWindow.tsx#L44) uses the statuses from [`useSearchTaskStatuses`](../../../../src/renderer/src/features/search/useSearchTaskStatuses.ts#L15) to hide done tasks. [`searchText`](../../../../src/main/workspace-index.ts#L458) can already exclude a saved done task in SQL. A reopened draft cannot recover a missing content-only result at that later filter unless another match supplies the path. [`usePdfReferences`](../../../../src/renderer/src/features/files/usePdfReferences.ts#L29) suppresses all buffered paths in the index but adds back only Markdown present in the workspace file list. [`loadCurrentWorkspaceDocuments`](../../../../src/renderer/src/features/workspace/workspaceIndexOverlay.ts#L70) can include previously unindexed buffers. Compare [search-task-statuses.vitest.tsx](../../../../tests/search-task-statuses.vitest.tsx), [file-search.vitest.tsx](../../../../tests/file-search.vitest.tsx) and [workspace-tasks.test.ts](../../../../tests/workspace-tasks.test.ts). Cross-filter interaction is inferred, not a result of a running test.
