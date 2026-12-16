# Daily notes · `daily`

[Map](../README.md) · [File index](../inventory.md) · [daily note](../flows.md#daily-note) · [Decisions](../simplification.md#directory)

Own the meaning of a local day, its file destination and the choice between browsing and creating. A day can be an ordinary tab without a file. [tasks](tasks.md) owns due items and [calendar](calendar.md) owns EventKit events, even when both appear beside a note.

## Start here

1. [`src/renderer/src/features/daily-notes/useDailyNoteOpen.ts`](../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts) `useDailyNoteOpen` is the policy. Start at the existing-resource checks and `options?.createIfMissing`.
2. [`src/renderer/src/features/daily-notes/DailyNotesCalendar.tsx`](../../../src/renderer/src/features/daily-notes/DailyNotesCalendar.tsx) `openDate` passes intent. Compare `openNote` with the explicit selected-date action and with `useCalendarTaskActions` and `useCalendarEventEditor`.
3. [`src/renderer/src/features/daily-notes/DailyNoteDayView.tsx`](../../../src/renderer/src/features/daily-notes/DailyNoteDayView.tsx) `move` binds navigation to the originating tab and coalesces Create. `dailyNotes.ts` next door owns filenames and recognition.
4. [`src/renderer/src/features/files/useFileCreate.ts`](../../../src/renderer/src/features/files/useFileCreate.ts) `useFileCreate` supplies `createMarkdownFile`. Follow `createFile` through `workspaceFileService.ts` to `create-file` in main for a collision or write change.

Read `DailyNote{EmptyState,FileNavigation,Navigation,Heading}*` for presentation and adjacent-day actions, `shared/useLocalDay.ts` for rollover, `src/shared/workspace.ts` for `createDailyNoteDayWorkspaceItem`, `app/workspaceItemViews.tsx` and `ObimEditor.tsx` for host rendering. In the same folder, `CalendarTaskActions.tsx` edits tasks and `calendarEvent*` deals with provider state.

## State and contracts

`dailyNoteFilename` formats local `yyyy-MM-dd.md`. Recognition normalizes separators, validates by date round trip and permits direct children only. Root is the default. `useDailyNoteOpen` creates an empty body. The app header displays the date. `calendarStore.ts` tracks inspector selection separately from tab history.

`dailyNoteDirectoryAtom.onMount` refreshes through `getDailyNoteCreationDirectory` on config events. A revision rejects obsolete replies and cleanup removes the listener. `WorkspaceContainer` keeps a subscription alive. Explicit navigation without a directory also reads config. Do not equate null (loading) with the empty root string.

The hook saves source-owned buffers for same-tab navigation, checks transition generation, path and tab object after awaits, and consults retained items as well as `workspaceFilesAtom`. Reuse precedes creation. Creation requests explorer reload, can offer Undo via `remove`, and never opts into numbered collisions. Empty-day creation replaces the virtual history entry. Failed writes leave a retryable view.

## Change guide

To change what Create puts in the body, edit the `createMarkdownFile` call in `useDailyNoteOpen` and check its arguments in `daily-note-navigation.vitest.tsx` and `daily-notes-calendar.vitest.tsx`. Leave agenda handlers, date keys and disk code alone. To change *when* to create, change the hook and opt-in callers together, including `ActionRunner.tsx` for today. Involve [workspace](workspace.md) for key/history changes, [settings](settings.md) for directories and [files](files.md) for collision semantics.

## Verification

Check invalid dates, year rollover, delayed directory, repeated clicks, retained targets, source closure and Back after creation. Hook tests mock I/O. A cross-process race with an external creator still merits a disposable-folder check.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/daily-notes.test.ts tests/daily-note-navigation.vitest.tsx tests/daily-note-day-view.vitest.tsx tests/daily-notes-calendar.vitest.tsx tests/daily-note-heading.vitest.tsx tests/daily-note-day-workspace.test.ts
```
