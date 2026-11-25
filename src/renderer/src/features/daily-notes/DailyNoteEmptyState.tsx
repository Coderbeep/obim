import { IconCalendar, IconPlus } from "@pierre/icons";
import type { ReactNode } from "react";

import { Button } from "@renderer/shared/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@renderer/shared/ui/empty";
import { DailyNoteHeading, DailyNoteLabel } from "./DailyNoteHeading";

function DailyNotePage({ date, children }: { date: Date; children: ReactNode }) {
  return (
    <div className="daily-note-empty-day">
      <div className="daily-note-empty-scroll">
        <div className="daily-note-empty-column">
          <section className="cm-note-header-daily" aria-label="Note header">
            <DailyNoteHeading date={date} showLabel={false} />
            <div className="cm-note-header-bar">
              <DailyNoteLabel />
            </div>
          </section>
          {children}
        </div>
      </div>
    </div>
  );
}

export function DailyNoteLoadingState({ date }: { date: Date }) {
  return (
    <DailyNotePage date={date}>
      <p className="text-ui-control text-muted-foreground" role="status">
        Opening daily note…
      </p>
    </DailyNotePage>
  );
}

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
    <DailyNotePage date={date}>
      <Empty className="daily-note-empty-prompt" aria-label="Daily note">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <IconCalendar aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>No note for this day</EmptyTitle>
          <EmptyDescription>Capture your thoughts and plans in a daily note.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={onCreate} disabled={disabled}>
            <IconPlus data-icon="inline-start" />
            {creating ? "Creating daily note…" : "Create daily note"}
          </Button>
        </EmptyContent>
      </Empty>
    </DailyNotePage>
  );
}
