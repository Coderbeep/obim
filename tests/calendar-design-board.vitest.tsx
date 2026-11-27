import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CalendarEventEditorHost, useCalendarEventEditor } from "@renderer/features/daily-notes/CalendarEventEditor";
import { readPreviewCalendar } from "@renderer/design-graph/calendarPreviewEvents";
import type { AppleCalendarEvent } from "@shared/apple-calendar";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Launcher({ event }: { event: AppleCalendarEvent }) {
  const { openEvent } = useCalendarEventEditor();
  return <button onClick={(e) => openEvent(new Date(event.start), event, e.currentTarget)}>Open sample event</button>;
}

it("uses the production editor on board events and publishes a reschedule only after Save", async () => {
  vi.stubGlobal("config", {
    isMacOS: true,
    getConfigValue: async (key: string) => (key === "appleCalendarEnabled" ? true : undefined),
    getMainDirectoryPathSync: () => "/calendar-concept",
  });
  vi.stubGlobal("api", { appleCalendar: readPreviewCalendar });
  const range = {
    type: "events",
    start: new Date(2026, 9, 22).toISOString(),
    end: new Date(2026, 9, 23).toISOString(),
  } as const;
  const current = await readPreviewCalendar(range);
  if (!current.success) throw Error(current.error);
  const review = current.events!.find((event) => event.id === "review")!;
  render(
    <Provider>
      <Launcher event={review} />
      <CalendarEventEditorHost />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open sample event" }));
  const endTime = await screen.findByLabelText<HTMLInputElement>("End time");
  await waitFor(() => expect(endTime.disabled).toBe(false));
  const startTime = screen.getByRole("textbox", { name: "Start time" });
  fireEvent.change(startTime, { target: { value: "23:" } });
  fireEvent.change(startTime, { target: { value: "23:45" } });
  expect(screen.getByLabelText<HTMLInputElement>("End date").value).toBe("23-10-2026");
  expect(screen.getByLabelText("End time")).toBe(endTime);
  expect(endTime.value).toBe("00:30");
  expect(await readPreviewCalendar(range)).toEqual(current);
  fireEvent.click(screen.getByRole("button", { name: "Save event" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const next = await readPreviewCalendar({ ...range, start: range.end, end: new Date(2026, 9, 24).toISOString() });
  expect(next.success && next.events?.find((event) => event.id === "review")?.end).toBe(
    new Date(2026, 9, 23, 0, 30).toISOString(),
  );
});
