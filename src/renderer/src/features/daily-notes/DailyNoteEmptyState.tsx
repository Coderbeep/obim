import { IconCalendar, IconPlus } from "@pierre/icons";

import { Button } from "@renderer/shared/ui/button";
import { DailyNoteHeading } from "./DailyNoteHeading";
import "./DailyNoteEmptyState.css";

/** Browsing a date is separate from choosing to create its note. */
export function DailyNoteEmptyState({
  date,
  onCreate,
  disabled,
  creating,
}: {
  date: Date;
  onCreate: () => void;
  disabled?: boolean;
  creating?: boolean;
}) {
  return (
    <div className="daily-note-empty-day">
      <DailyNoteHeading date={date} />
      <section className="daily-note-empty-prompt" aria-label="Daily note">
        <div className="daily-note-empty-section-label">
          <span>Daily note</span>
          <span className="daily-note-empty-section-rule" />
        </div>
        <div className="daily-note-empty-icon">
          <IconCalendar size={24} />
        </div>
        <h2>A little space for your day.</h2>
        <p>Capture a thought, make a plan, or leave a note for your future self.</p>
        <Button onClick={onCreate} disabled={disabled}>
          <IconPlus />
          {creating ? "Creating daily note…" : "Create daily note"}
        </Button>
        <span className="daily-note-empty-hint">Your day, in your own words.</span>
      </section>
    </div>
  );
}
