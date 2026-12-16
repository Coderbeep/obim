# Tasks and projections · `tasks`

[Map](../README.md) · [File index](../inventory.md) · [task update](../flows.md#task-update) · [native sync](../flows.md#native-sync) · [Decisions](../simplification.md#creation)

Own task interpretation, workflows, creation, board/list projections and project settings. [agent](agent.md) owns request semantics. [reminders](reminders.md) owns remote pairs. A Markdown note remains editable without either provider.

## Start here

1. [`src/renderer/src/features/task-board/taskBoardFiles.ts`](../../../src/renderer/src/features/task-board/taskBoardFiles.ts) `parseTaskMarkdown`, `createTaskMarkdown`, `updateTaskMetadata`, `setTaskLifecycle` and `changeTaskWorkflow` decide source meaning. Compare `src/shared/note-type-templates.ts`.
2. [`src/renderer/src/features/task-board/taskBoardWorkspace.ts`](../../../src/renderer/src/features/task-board/taskBoardWorkspace.ts) `createTaskBoardWorkspaceService` publishes discovery and layout together. `useTaskBoardWorkspace` shares it across callers.
3. [`src/renderer/src/features/task-board/useTaskActions.ts`](../../../src/renderer/src/features/task-board/useTaskActions.ts) Separate `useTaskFileMutation` from UI action policy. `useTaskBoard.ts` composes them.
4. [`src/renderer/src/features/task-board/taskBoardModel.ts`](../../../src/renderer/src/features/task-board/taskBoardModel.ts) Start with `moveTaskInSequence` for board moves. It translates a position in the destination column into a position in the supplied task sequence. Read filtering, sorting and project derivation before `TaskBoard.tsx` and `TaskBoardTask.tsx`.

`shared/taskBoard.ts` under renderer parses project and order configuration. `features/workspace/taskBoardConfig.ts` serializes access. Follow `useTaskBoardProjects`, `TaskBoardProjects`, filters, sort selector, inspector, `store/taskBoard*`, `shared/{date,tags,taskNoteSubtasks}.ts`. Alternate surfaces include `CalendarTaskActionsHost`, `CreateTaskAction`, `TaskBoardTaskEditor`, `TaskNoteHoverWindow`, note inspector and header. `agentTaskCommands` belongs to [agent](agent.md).

## State and contracts

[`isTaskCandidate`](../../../src/shared/task-candidate.ts) is shared with the index and includes recovery for malformed YAML. An incoming Reminders rename checks the batch for drafts, then rechecks each mutation. [Project recovery](../../../tests/reminders-projects.vitest.tsx) retries the entire batch after a preflight block or just failed files after partial progress. Open/done/cancelled lifecycle and closed date differ from backlog/doing/review stage. Due dates are date-only. Repairs protect unrelated metadata and body. `.todo/taskboard.json` holds configured projects, order and pins. Invalid config is surfaced and protected from overwrite. A task survives its loss, but manual arrangement and project preferences can be lost. Device completed visibility and session board preferences have different lifetimes.

A WeakMap by store and then workspace backs `useSyncExternalStore`. First consumers subscribe to buffers, reload revision and config. Cleanup releases listeners. Refresh queries `loadCurrentWorkspaceDocuments`, prunes order and checks request/revision before commit. Draft changes can update locally. `taskBoardInspectorSnapshotAtom` is a projection. UI workflow changes may persist order/pins separately after source. Creation uses `createMarkdownFile` with numbering. Failed layout persistence must not imply the file vanished.

Mutation waits for composition, rejects changed generation and unresolved conflicts, reads latest draft, stages only expected text, conditionally persists and settles against identity. [buffers](buffers.md) also calls back into task validation through reconciliation. Plain source editing can still produce invalid tasks.

## Change guide

For a different list sort, change the comparator and selector, verify persisted rules and check filtered reorder slots. Leave source transformation and providers alone. A new stage or lifecycle instead crosses templates, parser, project model, board/list, agenda, settings, MCP schema and Reminders mapping.

## Verification

Check malformed candidates, a late refresh after mutation, no query on irrelevant prose, hidden tasks during reorder, project/pin failure and alternate editors. Exercise real pointer placement separately.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/task-board-files.test.ts tests/task-board-workflow.test.ts tests/task-board-model.test.ts tests/task-board-dnd.vitest.tsx tests/task-board/workspace.vitest.tsx tests/task-board/task-actions.vitest.tsx tests/task-board-config-files.vitest.ts tests/calendar-task-actions.vitest.tsx tests/task-board-repairs.vitest.tsx
```
