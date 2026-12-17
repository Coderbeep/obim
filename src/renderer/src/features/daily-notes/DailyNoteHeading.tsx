import { format, getISOWeek, getISOWeekYear, isToday } from "date-fns";
import { Badge } from "@renderer/shared/ui/badge";

/** The date is the identity of a daily note, independent of its editable Markdown body. */
export const DailyNoteHeading = ({ date }: { date: Date }) => {
  const weekYear = getISOWeekYear(date);

  return (
    <header className="daily-note-heading">
      <h1 className="daily-note-heading-title">
        <time dateTime={format(date, "yyyy-MM-dd")}>{format(date, "EEEE, MMMM d, yyyy")}</time>
      </h1>
      <div className="daily-note-heading-meta">
        <span>
          Week {getISOWeek(date)}
          {weekYear !== date.getFullYear() ? ` · ${weekYear}` : ""}
        </span>
        {isToday(date) && <Badge variant="outline">Today</Badge>}
      </div>
    </header>
  );
};
