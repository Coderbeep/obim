# Apple Calendar · `calendar`

[Map](../README.md) · [File index](../inventory.md) · [event write](../flows.md#event-write) · [native sync](../flows.md#native-sync) · [Later work](../simplification.md#boundaries)

Own access to Apple events, ranges, grouping, editing and uncertain creates. [daily](daily.md) owns day selection. [tasks](tasks.md) owns agenda tasks. EventKit remains authoritative, with no Markdown mirror of these events.

## Start here

1. [`src/renderer/src/features/daily-notes/useAppleCalendarEvents.ts`](../../../src/renderer/src/features/daily-notes/useAppleCalendarEvents.ts) Inspect `active`, `load`, `subscribe`, `watch` and `publishAppleCalendarMutation` for range lifetime and refresh.
2. [`src/renderer/src/features/daily-notes/CalendarEventEditor.tsx`](../../../src/renderer/src/features/daily-notes/CalendarEventEditor.tsx) `CalendarEventEditorHost` owns the card independently of refreshed rows. Compare `calendarEventDraft.ts` for date and zone logic.
3. [`src/main/apple-calendar.ts`](../../../src/main/apple-calendar.ts) `invokeAppleCalendar` checks validated requests and generations. `apple-calendar-create-attempts.ts` guards creation.
4. [`native/apple-calendar.swift`](../../../native/apple-calendar.swift) `execute`, `mutate` and `watchChanges` read, edit and observe EventKit.

`calendarEvents.ts` maps `calendarEventRanges` to `calendarEventsByDate`. `calendarEventTimedHistory.ts` retains timed interval history. See `store/calendarEventEditorStore.ts`, `app/AppleCalendarSettings.tsx`, `src/shared/{apple-calendar,config}.ts`, preload `appleCalendar`, main `apple-calendar-watch.ts` and `scripts/build-apple-calendar.mjs`. Generic date widgets live in [design](design.md).

## State and contracts

Integration enablement, chosen calendars, edit permission and OS authorization are distinct. Explicit Connect can prompt. Visible active widgets share pending reads and a reference-counted watch. A range/workspace key and sequence protect refresh. Keep failures separate from local day/task availability. The last authorized snapshot can remain visible during refresh. Unsubscribe on hiding, stop on last subscriber, disabling or quit. Main relays change/error events and retries on resume. Focus can reconnect.

The editor loads authoritative detail, resolves wall times, distinguishes all-day boundaries and checks `expectedRevision` on update/delete. Main rechecks enablement, editing and mutation origin. `prepareCalendarCreate` binds an attempt to origin. `executeCalendarCreate` persists uncertainty before dispatch in `userData/apple-calendar/create-attempts`. Prepared records expire after 15 minutes, successful ones after 24 hours, unresolved unknowns persist. Check Apple Calendar before resolving. Never blindly repeat native creation.

## Change guide

For an overnight time label change, start at `eventTimeLabel` and `DailyNotesCalendar.tsx`. Keep range grouping and Swift mutation unchanged. Involve [settings](settings.md) for calendar selection and [runtime](runtime.md) for new wire fields. A time conversion change needs draft, wall-time resolution, timed history and native interval validation together.

## Verification

Also run `pnpm exec vitest run tests/apple-calendar-events.vitest.tsx` for delayed loads and watch sharing. Check daylight transitions, read-only events, stale details, lost acknowledgements and permission denial. Native prompts and recurrent-event behavior need opt-in macOS fixtures.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/apple-calendar-events.test.ts tests/apple-calendar-watch.test.ts tests/apple-calendar-bridge.test.ts tests/apple-calendar-create-attempts.test.ts tests/calendar-event-editor.vitest.tsx tests/calendar-event-timed-history.vitest.ts tests/daily-notes-calendar.vitest.tsx
```
