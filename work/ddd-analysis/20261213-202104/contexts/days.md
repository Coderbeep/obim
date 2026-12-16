# Daily notes

**Current** · [Map](../README.md) · [Review](../review.md)

When does a browsed date become a file?

**Read first**  [`DailyNotesCalendar`](../../../../src/renderer/src/features/daily-notes/DailyNotesCalendar.tsx#L171) → [`useDailyNoteOpen`](../../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts#L33) → [`DailyNoteDayView`](../../../../src/renderer/src/features/daily-notes/DailyNoteDayView.tsx#L12)

## Rules and authoritative data

A local calendar date plus directory determines a potential path. [`dailyNoteDateFromPath`](../../../../src/renderer/src/features/daily-notes/dailyNotes.ts#L17) requires a real date and a direct child with a zero-padded year-month-day Markdown filename. [`createDailyNoteDayWorkspaceItem`](../../../../src/shared/workspace.ts#L163) validates a date-qualified relative path and creates a non-file resource.

1. Single selection can change the inspector agenda alone. Double-click or Alt+Enter opens the day. The selected-day note action can explicitly request creation when missing. Opening checks the target pane and tab, saves departing owned buffers for in-place navigation, and rechecks the root and generation. A known tab, tree file or retained file takes precedence.
2. Missing dates normally open an empty day. History and position may change. The destination has no new file or editable buffer.
3. Explicit Create opts in, coalesces repeated clicks in the day view and uses [`dailyNoteInitialContent`](../../../../src/renderer/src/features/daily-notes/dailyNotes.ts#L12), an empty body. The heading is presentation. A collision does not trigger a numbered duplicate. Failure remains retryable. Success offers Undo via removal. Creation or later discovery can replace the day without a redundant Back entry. A stale tab can prevent navigation after creation has already succeeded.

## Callers and limits

Calendar gestures, day navigation and actions use [navigation](navigation.md) and [file creation](files.md). A change of directory affects recognition. The same surface groups [open tasks](task.md) with valid due dates and displays [provider events](events.md). Neither supplies evidence that the note exists, and neither is created by browsing.

**Tests**  [daily-notes.test.ts](../../../../tests/daily-notes.test.ts) · [daily-note-day-workspace.test.ts](../../../../tests/daily-note-day-workspace.test.ts) · [daily-note-day-view.vitest.tsx](../../../../tests/daily-note-day-view.vitest.tsx) · [daily-note-navigation.vitest.tsx](../../../../tests/daily-note-navigation.vitest.tsx) · [daily-notes-calendar.vitest.tsx](../../../../tests/daily-notes-calendar.vitest.tsx) · [daily-note-heading.vitest.tsx](../../../../tests/daily-note-heading.vitest.tsx)

**Evidence**  [L02](../evidence/language.md#l02) [L09](../evidence/language.md#l09) [C08](../evidence/capabilities.md#c08) [A01](../evidence/authority.md#a01) [S04](../evidence/structure.md#s04) [B01](../evidence/behavior.md#b01) [B02](../evidence/behavior.md#b02)
