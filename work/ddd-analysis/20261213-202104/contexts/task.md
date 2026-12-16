# Task interpretation

**Current** · [Map](../README.md) · [Review](../review.md)

What does the note say about a task, and which supplied fields change?

**Read first**  [`parseTaskMarkdown`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L237) → [`updateTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L384) → [`useTaskFileMutation`](../../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) → [`createTaskBoardWorkspaceService`](../../../../src/renderer/src/features/task-board/taskBoardWorkspace.ts#L64)

## Rules and authoritative data

The task is a typed Markdown note. Path selects a local document, with live draft ahead of disk for interactive interpretation. [`TASK_NOTE_FIELD_KEYS`](../../../../src/shared/note-type-templates.ts#L23) defines the fields. A malformed task can remain visible with issues. Title falls back to the file's supplied filename. Due is a civil day. Open, done and cancelled are lifecycle values. Backlog, doing and review are active stages. Completion can leave the former stage intact.

- [`changeTaskWorkflow`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L526) reparses current text. It refuses to move a cancelled task. A board lifecycle request from one closed status to another does nothing until reopening. [`setTaskLifecycle`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L466) writes status and sets or clears the closure date. MCP can call this setter directly. Reminders compares Apple completion to whether the task is open. The stored vocabulary is shared. Universal transition eligibility is unproven.
- With an original form snapshot, skip unchanged intent, accept a current value already equal to the request and refuse a divergent third value. Targeted edits preserve unrelated authored YAML. [`repairTaskMetadata`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L425) has stricter safety checks. [`changeTaskNoteSubtasks`](../../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L485) checks the expected list before changing a marker.
- Existing-task mutation waits for composition, checks generation and conflict, uses latest source, stages against expected text and settles only for the same buffer. It delegates conditional save and any disk merge to [drafts](drafts.md). Publication uses the freshest open text even if later typing overtook the save.

## Callers and limits

Board, list, inspector, calendar and [agent](agent.md) actions share this interpretation. [`WorkspaceContainer`](../../../../src/renderer/src/app/WorkspaceContainer.tsx#L53) mounts agent and [Reminders](reminders.md) consumers even without a board pane. Discovery subscribes to buffers, reload and [configuration](planning.md), rejects stale reads and distinguishes discovered from ordered snapshots. Calendar groups open due tasks by date and title, independent of board order. Raw [note](notes.md) editing can bypass form admission. Whether all clients should follow board closure rules remains unsettled.

**Tests**  [task-board-files.test.ts](../../../../tests/task-board-files.test.ts) · [task-board-workflow.test.ts](../../../../tests/task-board-workflow.test.ts) · [task-actions.vitest.tsx](../../../../tests/task-board/task-actions.vitest.tsx) · [workspace.vitest.tsx](../../../../tests/task-board/workspace.vitest.tsx) · [calendar-task-actions.vitest.tsx](../../../../tests/calendar-task-actions.vitest.tsx) · [task-note-subtasks.test.ts](../../../../tests/task-note-subtasks.test.ts) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx)

**Evidence**  [L03](../evidence/language.md#l03) [L04](../evidence/language.md#l04) [L06](../evidence/language.md#l06) [L12](../evidence/language.md#l12) [A02](../evidence/authority.md#a02) [A03](../evidence/authority.md#a03) [A06](../evidence/authority.md#a06) [A19](../evidence/authority.md#a19) [C09](../evidence/capabilities.md#c09) [C10](../evidence/capabilities.md#c10) [S06](../evidence/structure.md#s06) [S08](../evidence/structure.md#s08) [S09](../evidence/structure.md#s09) [B03](../evidence/behavior.md#b03) [B04](../evidence/behavior.md#b04) [B05](../evidence/behavior.md#b05)
