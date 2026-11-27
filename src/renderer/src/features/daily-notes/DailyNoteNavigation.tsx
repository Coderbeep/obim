import { IconChevronSm } from "@pierre/icons";
import { addDays } from "date-fns";
import { Button } from "@renderer/shared/ui/button";

export function DailyNoteNavigation({
  date,
  onNavigate,
  disabled,
}: {
  date: Date;
  onNavigate: (date: Date) => void;
  disabled?: boolean;
}) {
  return (
    <nav className="daily-note-navigation" aria-label="Day navigation">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous day"
        disabled={disabled}
        onClick={() => onNavigate(addDays(date, -1))}
      >
        <IconChevronSm className="rotate-90" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Next day"
        disabled={disabled}
        onClick={() => onNavigate(addDays(date, 1))}
      >
        <IconChevronSm className="-rotate-90" />
      </Button>
    </nav>
  );
}
