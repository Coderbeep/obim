import { IconCalendar } from "@pierre/icons";
import { format, getISOWeek, getISOWeekYear, isToday } from "date-fns";
import { Badge } from "@renderer/shared/ui/badge";
import { cn } from "@renderer/shared/classNames";

export const DailyNoteLabel = () => (
  <Badge variant="secondary" className="daily-note-label">
    <IconCalendar aria-hidden="true" />
    Daily note
  </Badge>
);

/** The date is the identity of a daily note, independent of its editable Markdown body. */
export const DailyNoteHeading = ({
  date,
  compact = false,
  showLabel = true,
}: {
  date: Date;
  compact?: boolean;
  showLabel?: boolean;
}) => (
  <header className={cn("daily-note-heading", compact && "daily-note-heading-compact")} data-weekday={date.getDay()}>
    <div className="daily-note-heading-eyebrow">
      <span className="daily-note-weekday">{format(date, "EEEE")}</span>
      {isToday(date) && <Badge variant="outline">Today</Badge>}
    </div>
    <h1 className="daily-note-heading-title">
      <time dateTime={format(date, "yyyy-MM-dd")}>{format(date, "MMMM d, yyyy")}</time>
    </h1>
    <div className="daily-note-heading-meta">
      {showLabel && <DailyNoteLabel />}
      <span>
        Week {getISOWeek(date)} · {getISOWeekYear(date)}
      </span>
    </div>
  </header>
);
