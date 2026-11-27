import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isAppleCalendarRequest,
  isAppleCalendarResponse,
  isAppleCalendarHelperRequest,
  isAppleCalendarCreateInput,
  isAppleCalendarCreateAttempt,
  type AppleCalendarEvent,
  type AppleCalendarReference,
  type AppleCalendarCreateInput,
} from "../src/shared/apple-calendar";
import { calendarEventRanges, calendarEventsByDate } from "../src/renderer/src/features/daily-notes/calendarEvents";

const event = (patch: Partial<AppleCalendarEvent> = {}): AppleCalendarEvent => ({
  id: "occurrence-1",
  title: "Review",
  calendarId: "work",
  calendarName: "Work",
  color: "#4385be",
  start: "2026-11-10T08:00:00.000Z",
  end: "2026-11-10T09:00:00.000Z",
  allDay: false,
  readOnly: false,
  location: "",
  ...patch,
});

const reference: AppleCalendarReference = {
  id: "occurrence-1",
  calendarId: "work",
  sourceId: "source",
  eventIdentifier: "native-event",
  itemIdentifier: "native-item",
  original: "12345",
  lookupStart: "2026-11-10T08:00:00.000Z",
  displayTimeZone: "Europe/Warsaw",
};
const input: AppleCalendarCreateInput = {
  calendarId: "work",
  title: "Review",
  interval: {
    allDay: false,
    start: "2026-11-10T08:00:00.000Z",
    end: "2026-11-10T09:00:00.000Z",
    timeZone: "Europe/Warsaw",
  },
};

describe("Calendar write trust boundary", () => {
  it("separates a prepared renderer attempt from native creation fields", () => {
    expect(isAppleCalendarRequest({ type: "prepare-create", input })).toBe(true);
    expect(isAppleCalendarRequest({ type: "create", attemptId: "attempt-1" })).toBe(true);
    expect(isAppleCalendarRequest({ type: "create", input })).toBe(false);
    expect(isAppleCalendarHelperRequest({ type: "create", input })).toBe(true);
    expect(isAppleCalendarHelperRequest({ type: "create", attemptId: "attempt-1" })).toBe(false);
    for (const type of ["prepare-create", "create-attempts", "resolve-create"])
      expect(isAppleCalendarHelperRequest({ type, input, attemptId: "attempt-1" })).toBe(false);
    expect(isAppleCalendarRequest({ type: "create-attempts" })).toBe(true);
    expect(isAppleCalendarRequest({ type: "resolve-create", attemptId: "attempt-1" })).toBe(true);
  });

  it("accepts only known writable fields, supported zones and positive bounded intervals", () => {
    expect(isAppleCalendarCreateInput(input)).toBe(true);
    expect(
      isAppleCalendarCreateInput({
        ...input,
        interval: { allDay: true, startDay: "2026-03-29", endDayExclusive: "2026-03-30" },
      }),
    ).toBe(true);
    for (const invalid of [
      { ...input, title: " " },
      { ...input, notes: "not editable" },
      { ...input, calendarId: "" },
      { ...input, interval: { ...input.interval, end: input.interval.allDay ? "" : input.interval.start } },
      { ...input, interval: { ...input.interval, timeZone: "GMT+0530" } },
      { ...input, interval: { ...input.interval, timeZone: "not/a-zone" } },
      { ...input, interval: { ...input.interval, end: "2028-11-10T09:00:00.000Z" } },
      { ...input, interval: { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-10" } },
      { ...input, interval: { allDay: true, startDay: "2026-02-30", endDayExclusive: "2026-03-01" } },
      { ...input, interval: { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-11", timeZone: "UTC" } },
    ])
      expect(isAppleCalendarCreateInput(invalid)).toBe(false);
  });

  it("requires exact references/revisions and never accepts series or arbitrary metadata patches", () => {
    const update = { type: "update", reference, expectedRevision: "a".repeat(64), patch: { title: "Updated" } };
    expect(isAppleCalendarRequest(update)).toBe(true);
    expect(isAppleCalendarRequest({ ...update, patch: { interval: input.interval } })).toBe(true);
    expect(isAppleCalendarRequest({ ...update, patch: { calendarId: "other-calendar" } })).toBe(true);
    expect(isAppleCalendarRequest({ type: "delete", reference, expectedRevision: "a".repeat(64) })).toBe(true);
    for (const invalid of [
      { ...update, expectedRevision: undefined },
      { ...update, expectedRevision: "coarse timestamp" },
      { ...update, reference: { ...reference, original: undefined } },
      { ...update, reference: { ...reference, id: "" } },
      { ...update, patch: {} },
      { ...update, patch: { calendarId: "" } },
      { ...update, patch: { calendarId: null } },
      { ...update, patch: { calendarId: undefined } },
      { ...update, patch: { calendarId: "a".repeat(4097) } },
      { ...update, patch: { notes: "do not overwrite" } },
      { ...update, patch: { title: "" } },
      { ...update, patch: { title: "Updated", alarms: [] } },
      { type: "delete", reference, expectedRevision: "a".repeat(64), span: "futureEvents" },
    ])
      expect(isAppleCalendarRequest(invalid)).toBe(false);
  });

  it("validates native local-time alternatives without normalizing gaps or folds", () => {
    const request = { type: "resolve-wall-time", day: "2026-10-25", time: "02:30", timeZone: "Europe/Warsaw" };
    expect(isAppleCalendarRequest(request)).toBe(true);
    for (const patch of [{ time: "24:00" }, { day: "2026-02-30" }, { timeZone: "GMT+0100" }])
      expect(isAppleCalendarRequest({ ...request, ...patch })).toBe(false);
    for (const times of [[], ["2026-11-10T08:00:00.000Z"], ["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]])
      expect(isAppleCalendarResponse({ success: true, status: "authorized", times })).toBe(true);
    expect(isAppleCalendarResponse({ success: true, status: "authorized", times: ["2026-10-25T02:30"] })).toBe(false);
    expect(
      isAppleCalendarResponse({
        success: true,
        status: "authorized",
        times: Array(3).fill("2026-11-10T08:00:00.000Z"),
      }),
    ).toBe(false);
  });

  it("rejects editable details without a reliable revision, matching base or capability", () => {
    const detail = {
      event: event(),
      reference,
      revision: "a".repeat(64),
      interval: input.interval,
      canEdit: true,
      readOnlyReason: null,
    };
    const response = { success: true, status: "authorized", detail };
    expect(isAppleCalendarResponse(response)).toBe(true);
    for (const patch of [
      { revision: null },
      { interval: null },
      { readOnlyReason: "Invitation" },
      { reference: { ...reference, id: "another occurrence" } },
      { event: event({ readOnly: true }) },
      { interval: { ...input.interval, start: "2026-11-11T08:00:00.000Z", end: "2026-11-11T09:00:00.000Z" } },
    ])
      expect(isAppleCalendarResponse({ ...response, detail: { ...detail, ...patch } })).toBe(false);
    expect(
      isAppleCalendarResponse({
        ...response,
        detail: { ...detail, revision: null, interval: null, canEdit: false, readOnlyReason: "Floating event" },
      }),
    ).toBe(true);
  });

  it("validates durable recovery records and preserves uncertain outcomes", () => {
    const attempt = {
      attemptId: "attempt-1",
      input,
      state: "unknown",
      createdAt: "2026-11-10T08:00:00.000Z",
      expiresAt: "2026-11-10T08:15:00.000Z",
    };
    expect(isAppleCalendarCreateAttempt(attempt)).toBe(true);
    expect(isAppleCalendarResponse({ success: true, status: "authorized", attempts: [attempt] })).toBe(true);
    expect(isAppleCalendarCreateAttempt({ ...attempt, state: "succeeded" })).toBe(false);
    expect(isAppleCalendarCreateAttempt({ ...attempt, state: "succeeded", event: event() })).toBe(true);
    for (const patch of [
      { state: "retry automatically" },
      { expiresAt: attempt.createdAt },
      { input: { ...input, notes: "unknown field" } },
    ])
      expect(isAppleCalendarCreateAttempt({ ...attempt, ...patch })).toBe(false);
    expect(
      isAppleCalendarResponse({
        success: false,
        error: "Check the saved result.",
        outcome: "unknown",
        attemptId: "attempt-1",
      }),
    ).toBe(true);
    expect(isAppleCalendarResponse({ success: false, error: "No write started.", outcome: "not-written" })).toBe(true);
    expect(isAppleCalendarResponse({ success: false, error: "Unsafe", outcome: "retry" })).toBe(false);
    expect(isAppleCalendarResponse({ success: true, status: "authorized", attempts: Array(1001).fill(attempt) })).toBe(
      false,
    );
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("Calendar trust boundary", () => {
  it("accepts only known bounded requests and canonical real instants", () => {
    expect(isAppleCalendarRequest({ type: "status" })).toBe(true);
    expect(isAppleCalendarRequest({ type: "connect" })).toBe(true);
    expect(isAppleCalendarRequest({ type: "open-settings" })).toBe(true);
    const range = { type: "events", start: "2026-11-01T00:00:00.000Z", end: "2026-12-01T00:00:00.000Z" };
    expect(isAppleCalendarRequest(range)).toBe(true);
    for (const invalid of [
      { type: "status", command: "anything" },
      { type: ["status"] },
      { ...range, type: "create" },
      { ...range, start: "2026-02-30T00:00:00.000Z" },
      { ...range, start: "2026-11-01" },
      { ...range, end: range.start },
      { ...range, end: "2027-11-01T00:00:00.000Z" },
      { ...range, calendarId: "unvalidated filter" },
    ])
      expect(isAppleCalendarRequest(invalid)).toBe(false);
  });

  it("validates event colors, date-only boundaries and response limits", () => {
    const response = { success: true, status: "authorized", events: [event()] };
    expect(isAppleCalendarResponse(response)).toBe(true);
    for (const patch of [
      { color: "url(https://example.com)" },
      { end: "2026-11-09T09:00:00.000Z" },
      { readOnly: "true" },
      { allDay: true },
      { allDay: true, startDay: "2026-02-30", endDayExclusive: "2026-03-01" },
      { allDay: true, startDay: "2026-11-10", endDayExclusive: "2026-11-10" },
    ])
      expect(isAppleCalendarResponse({ ...response, events: [{ ...event(), ...patch }] })).toBe(false);
    expect(isAppleCalendarResponse({ success: true, status: ["authorized"] })).toBe(false);
    expect(isAppleCalendarResponse({ ...response, events: Array.from({ length: 10_001 }, () => event()) })).toBe(false);
    expect(isAppleCalendarResponse({ success: false, error: "Calendar access is off." })).toBe(true);
  });
});

describe("Calendar day projection", () => {
  it("accepts a normalized all-day wire interval and shows it only on the included civil day", () => {
    vi.stubEnv("TZ", "Europe/Warsaw");
    const allDay = event({
      allDay: true,
      start: "2026-06-17T22:00:00.000Z",
      end: "2026-06-18T22:00:00.000Z",
      startDay: "2026-06-18",
      endDayExclusive: "2026-06-19",
    });
    expect(isAppleCalendarResponse({ success: true, status: "authorized", events: [allDay] })).toBe(true);
    const rows = calendarEventsByDate([allDay], calendarEventRanges(new Date(2026, 5, 18), new Date(2026, 5, 18)));
    expect([...rows.keys()]).toEqual(["2026-06-18"]);
    expect(rows.get("2026-06-18")).toEqual([allDay]);
  });

  it("includes spillover and separately fetches a selected day outside the month", () => {
    vi.stubEnv("TZ", "Europe/Warsaw");
    const ranges = calendarEventRanges(new Date(2026, 10, 10), new Date(2027, 0, 1));
    expect(ranges).toEqual([
      { start: "2026-10-25T23:00:00.000Z", end: "2026-12-06T23:00:00.000Z" },
      { start: "2026-12-31T23:00:00.000Z", end: "2027-01-01T23:00:00.000Z" },
    ]);
  });

  it("uses exclusive date-only ends, overlaps and original occurrence IDs without expanding recurrence", () => {
    vi.stubEnv("TZ", "Europe/Warsaw");
    const ranges = calendarEventRanges(new Date(2026, 10, 10), new Date(2026, 10, 10));
    const allDay = event({
      id: "series:original-day",
      allDay: true,
      startDay: "2026-11-09",
      endDayExclusive: "2026-11-11",
    });
    const overnight = event({ id: "overnight", start: "2026-11-09T22:30:00.000Z", end: "2026-11-10T00:30:00.000Z" });
    const midnightEnd = event({ id: "midnight", start: "2026-11-09T21:30:00.000Z", end: "2026-11-09T23:00:00.000Z" });
    const detached = event({
      id: "series:original-instant",
      start: "2026-11-12T08:00:00.000Z",
      end: "2026-11-12T09:00:00.000Z",
    });
    const rows = calendarEventsByDate([allDay, overnight, midnightEnd, detached, detached], ranges);
    expect(rows.get("2026-11-10")?.map((row) => row.id)).toEqual([allDay.id, overnight.id]);
    expect(rows.has("2026-11-11")).toBe(false);
    expect(rows.get("2026-11-12")?.map((row) => row.id)).toEqual([detached.id]);
    expect(rows.get("2026-11-09")?.map((row) => row.id)).toContain(midnightEnd.id);
  });

  it.each([
    ["Europe/Warsaw", 2026, 2, 29, "2026-03-28T23:00:00.000Z", "2026-03-29T22:00:00.000Z", 23],
    ["Europe/Warsaw", 2026, 9, 25, "2026-10-24T22:00:00.000Z", "2026-10-25T23:00:00.000Z", 25],
    ["America/New_York", 2026, 2, 8, "2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z", 23],
    ["America/New_York", 2026, 10, 1, "2026-11-01T04:00:00.000Z", "2026-11-02T05:00:00.000Z", 25],
  ])("projects the %s DST day with calendar-day boundaries", (zone, year, month, date, start, end, hours) => {
    vi.stubEnv("TZ", zone);
    const selected = new Date(year, month, date);
    const next = new Date(year, month, date + 1);
    expect((next.getTime() - selected.getTime()) / 3_600_000).toBe(hours);
    const rows = calendarEventsByDate([event({ start, end })], [{ start, end }]);
    expect(rows.size).toBe(1);
    expect([...rows.values()][0]).toHaveLength(1);
  });

  it("keeps both repeated-time occurrences and zero-duration instants", () => {
    vi.stubEnv("TZ", "Europe/Warsaw");
    const ranges = calendarEventRanges(new Date(2026, 9, 25), new Date(2026, 9, 25));
    const first = event({ id: "first-02:30", start: "2026-10-25T00:30:00.000Z", end: "2026-10-25T00:45:00.000Z" });
    const second = event({ id: "second-02:30", start: "2026-10-25T01:30:00.000Z", end: "2026-10-25T01:45:00.000Z" });
    const point = event({ id: "point", start: "2026-10-25T02:00:00.000Z", end: "2026-10-25T02:00:00.000Z" });
    expect(
      calendarEventsByDate([second, point, first], ranges)
        .get("2026-10-25")
        ?.map((row) => row.id),
    ).toEqual([first.id, second.id, point.id]);
  });
});
