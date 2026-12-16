# Event scheduling

**Current** · [Map](../README.md) · [Review](../review.md)

Which native occurrence or creation attempt may change?

**Read first**  [`CalendarEventEditorHost`](../../../../src/renderer/src/features/daily-notes/CalendarEventEditor.tsx#L216) → [`invokeAppleCalendar`](../../../../src/main/apple-calendar.ts#L146) → [`exactTarget`](../../../../native/apple-calendar.swift#L393) → [`executeCalendarCreate`](../../../../src/main/apple-calendar-create-attempts.ts#L176)

## Rules and authoritative data

EventKit is authoritative for occurrences. The app owns the editable draft, display ranges and retry record. [`calendarEventsByDate`](../../../../src/renderer/src/features/daily-notes/calendarEvents.ts#L38) groups provider results. Timed intervals use instants and time zones. All-day intervals use civil days with an exclusive end. Native [`validatedInterval`](../../../../native/apple-calendar.swift#L128) checks admissibility.

Editing requires permission, enabled editing, a writable calendar and current workspace scope. Native updates re-find and refresh the occurrence, check source, calendar, display time zone, reference and revision. Recurring and other unsupported events can be read-only. A changed target requires reload.

A prepared creation has a specific input, app session, generation, root and expiry. Before native dispatch the receipt moves to unknown. Replays of recorded attempts return their stored response. An uncertain attempt requires review before another creation. [`publishAppleCalendarMutation`](../../../../src/renderer/src/features/daily-notes/useAppleCalendarEvents.ts#L124) patches matching snapshots and refreshes. The receipt records the attempt outcome. Only the provider can establish the current calendar contents.

## Callers and limits

[Day](days.md) views, event editor and Settings consume this boundary. Range reads coalesce and discard outdated sequence/root replies. Last consumer release removes the renderer listener and requests watch shutdown. Main [`registerAppleCalendarWatchIpc`](../../../../src/main/apple-calendar-watch.ts#L15) keys by sender and clears on disablement. This differs from a Reminders root-change clear. Neither [task](task.md) due dates nor daily-note files are persisted as events.

**Tests**  [apple-calendar-events.test.ts](../../../../tests/apple-calendar-events.test.ts) · [apple-calendar-events.vitest.tsx](../../../../tests/apple-calendar-events.vitest.tsx) · [calendar-event-editor.vitest.tsx](../../../../tests/calendar-event-editor.vitest.tsx) · [apple-calendar-create-attempts.test.ts](../../../../tests/apple-calendar-create-attempts.test.ts) · [apple-calendar-bridge.test.ts](../../../../tests/apple-calendar-bridge.test.ts) · [apple-calendar-watch.test.ts](../../../../tests/apple-calendar-watch.test.ts)

**Evidence**  [L09](../evidence/language.md#l09) [C15](../evidence/capabilities.md#c15) [A09](../evidence/authority.md#a09) [A16](../evidence/authority.md#a16) [S13](../evidence/structure.md#s13) [B09](../evidence/behavior.md#b09) [B16](../evidence/behavior.md#b16)
