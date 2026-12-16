# Projects and board arrangement

**Latent** · [Map](../README.md) · [Review](../review.md)

Who assigns projects and remembers manual order and pins?

**Read first**  [`deriveTaskBoardProjects`](../../../../src/renderer/src/features/task-board/taskBoardModel.ts#L468) → [`changeAssignments`](../../../../src/renderer/src/features/task-board/useTaskBoardProjects.ts#L72) → [`updateTaskBoardConfig`](../../../../src/renderer/src/features/workspace/taskBoardConfig.ts#L45)

## Rules and authoritative data

Task YAML carries membership. Missing membership resolves to Inbox. The workspace manifest `.todo/taskboard.json` holds configured projects, colors, hidden flags, relative-path order and pins. [`parseTaskBoardConfigSource`](../../../../src/renderer/src/shared/taskBoard.ts#L102) validates that representation. Project names are normalized and combined with discovered names. The model can infer an implicit Inbox. This does not imply a stored project row for every fallback. Session filters and device preferences have different lifetimes.

Pure placement can change only the manifest. A workflow drag may first update a note. Config access serializes read, transform and upsert and protects invalid files. This is separate from task persistence and lacks the version precondition of ordinary draft saving. A simultaneous outside config edit has no demonstrated field-level merge.

Rename rechecks current assignment on each task. Failure keeps a retry set. After file success, layout or mapping can still fail. [`deleteProject`](../../../../src/renderer/src/features/task-board/useTaskBoardProjects.ts#L193) distinguishes implicit Inbox, resetting configured Inbox, ordinary unassignment and delegation of linked removal to an available Reminders action. The latter can lead to confirmed Trash.

## Callers and limits

Board controls, [agent](agent.md) project validation, file move/Trash remapping and [Reminders](reminders.md) reconciliation consume project state. The paired-item dirty guard does not clearly cover incoming project renames. The rename callback uses general [task](task.md) mutation and could save unrelated dirty text with an unchanged assignment. No direct test establishing the intended outcome was found.

**Tests**  [task-board-model.test.ts](../../../../tests/task-board-model.test.ts) · [task-board-config-files.vitest.ts](../../../../tests/task-board-config-files.vitest.ts) · [projects.vitest.tsx](../../../../tests/task-board/projects.vitest.tsx) · [reminders-projects.vitest.tsx](../../../../tests/reminders-projects.vitest.tsx) · [reminders-project-reconciliation.test.ts](../../../../tests/reminders-project-reconciliation.test.ts) · [task-board-dnd.vitest.tsx](../../../../tests/task-board-dnd.vitest.tsx)

**Evidence**  [L05](../evidence/language.md#l05) [C11](../evidence/capabilities.md#c11) [A04](../evidence/authority.md#a04) [A18](../evidence/authority.md#a18) [S07](../evidence/structure.md#s07) [B04](../evidence/behavior.md#b04) [B05](../evidence/behavior.md#b05)
