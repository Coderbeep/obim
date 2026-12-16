# Apple Reminders · `reminders`

[Map](../README.md) · [File index](../inventory.md) · [native sync](../flows.md#native-sync) · [switch](../flows.md#switch) · [Decisions](../simplification.md#checkpoint)

Own two-way synchronization between saved Markdown tasks and Apple Reminders, ownership, recovery and delivery of native changes. [tasks](tasks.md) owns edits, [workspace](workspace.md) gates writes. Apple Calendar has an independent watcher and no task pairing.

## Start here

1. [`src/renderer/src/features/reminders/useAppleRemindersSync.ts`](../../../src/renderer/src/features/reminders/useAppleRemindersSync.ts) Start at `onAppleRemindersChanged`, `schedule`, `synchronize`, `scopeCurrent` and `callNative`. For late work, classify signal, snapshot or mutation before editing.
2. [`src/main/apple-reminders-watch.ts`](../../../src/main/apple-reminders-watch.ts) `registerAppleRemindersWatchIpc` checks subscriber generation and scope at delivery. Compare `apple-reminders.ts` (`invokeAppleReminders`) for queued work.
3. [`src/renderer/src/features/reminders/remindersSync.ts`](../../../src/renderer/src/features/reminders/remindersSync.ts) `syncReminders` accepts ports. Read `mergeReminderFields`, `checkpoint`, `pendingCreate` and deletion branches.
4. [`src/main/reminders-request-scope.ts`](../../../src/main/reminders-request-scope.ts) `assertRemindersRequestScope` and `assertRemindersWatchScope` enforce current connection. Check both state files and `native/apple-reminders.swift` for actual effects.

`WorkspaceContainer` mounts sync. `appleRemindersStore.ts`, `AppleRemindersSettings`, `RemindersSyncStatus` display actions, recovery and errors. `remindersProjects`, `remindersSections`, `remindersDeletion` adapt projects, sections and confirmed deletion. [Task files](../../../src/renderer/src/features/task-board/taskBoardFiles.ts) own `readTaskBody` and `replaceTaskBody`. Reminders decides when the body can sync. `src/shared/{apple-reminders,reminders-*}.ts` define wire data and validation. Main [`reminders-state-files`](../../../src/main/reminders-state-files.ts) reads both raw checkpoint formats. `reminders-ownership`, `reminders-checkpoint`, `reminders-sync-state`, `reminders-section-state` own admission and durable state. See `integrations/apple-reminders/README.md` for user setup.

## State and contracts

New connections select one list, map sections to projects and sync tags. Inbox represents unsectioned items. Version 3 wraps the engine and connection. Installed legacy version 2 maps lists to projects, stays separate and is blocked in development. `userData/apple-reminders` holds root-hashed JSON, `.sections.json`, account/list owners, pair baselines, revisions, deletion intents and pending creates. `reminders-id` in frontmatter joins tasks. These records are recovery data. Read failures or missing metadata cannot authorize deletion.

Swift `authorize`, `execute` and `executeSections` use EventKit. Explicit snapshot setup can prompt. `watchChanges` is passive. Section/tag metadata depends on the RemCTL-derived Objective-C adapter. Main frames watch output, rechecks scope, drops destroyed senders, clears on root change and stops at last subscriber or quit. Renderer unsubscribes store, workspace, focus and IPC and clears debounce. Focus/resume allow retry. Failures stay visible.

Saved changes and signals coalesce after one second. A busy run remembers another pass. Paired task updates wait for unsaved drafts. Incoming project renames take the earlier `reconcileRemindersProjects` path through [project assignments](tasks.md). A known draft blocks the batch before writes. The per-task transform rechecks for later edits. Save or revert affected notes, then retry pending work from project recovery. Run identity includes renderer generation and project revision. Main guards queued mutations separately. Notes preference changes share the native queue. No cancellation can undo an already committed native write.

## Change guide

For a late update after switch, distinguish a stale child event (`send` and watcher identity), a returned read (`scopeCurrent`, `canContinue`), a queued mutation (main generation and scope) and an already started write (`runWorkspaceMutation` and switch drain). Preserve fresh follow-up for a transition that ended in the same root. Do not edit field merging or Swift for a UI delivery bug. Involve [buffers](buffers.md) for draft safety and [settings](settings.md) for root generation.

## Verification

Check A→B→A, a stale unsubscribe, one follow-up, no write after a late snapshot, draining an already started write, ownership, pending recovery and explicit permission only. Mocks cannot validate OS metadata compatibility, permission UI or iCloud delivery.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/apple-reminders-watch.test.ts tests/reminders-sync-runtime.vitest.tsx tests/reminders-native-queue.test.ts tests/reminders-workspace-scope.test.ts tests/reminders-section-main.test.ts tests/reminders-sync.test.ts tests/reminders-deletion.test.ts tests/reminders-trash.test.ts tests/workspace-transition.vitest.ts
```
