import { IconCalendar } from "@pierre/icons";
import { format, getISOWeek, getISOWeekYear, isToday } from "date-fns";
import { Badge } from "@renderer/shared/ui/badge";

export const DailyNoteLabel = () => (
  <span className="daily-note-label-slot">
    <Badge variant="secondary" className="daily-note-label">
      <IconCalendar aria-hidden="true" />
      Daily note
    </Badge>
  </span>
);

/** The date is the identity of a daily note, independent of its editable Markdown body. */
export const DailyNoteHeading = ({ date, showLabel = true }: { date: Date; showLabel?: boolean }) => {
  const weekYear = getISOWeekYear(date);

  return (
    <header className="daily-note-heading">
      <h1 className="daily-note-heading-title">
        <time dateTime={format(date, "yyyy-MM-dd")}>{format(date, "EEEE, MMMM d, yyyy")}</time>
      </h1>
      <div className="daily-note-heading-meta">
        {showLabel && <DailyNoteLabel />}
        <span>
          Week {getISOWeek(date)}
          {weekYear !== date.getFullYear() ? ` · ${weekYear}` : ""}
        </span>
        {isToday(date) && <Badge variant="outline">Today</Badge>}
      </div>
    </header>
  );
};
