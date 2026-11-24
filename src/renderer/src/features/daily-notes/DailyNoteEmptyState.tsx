import { IconCalendar, IconPlus } from "@pierre/icons";

import { Button } from "@renderer/shared/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@renderer/shared/ui/empty";
import { DailyNoteHeading } from "./DailyNoteHeading";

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
    </div>
  );
}
