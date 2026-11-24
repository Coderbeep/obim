import { IconChevronSm } from "@pierre/icons";
import { addDays } from "date-fns";
import type { ReactNode } from "react";

import { Button } from "@renderer/shared/ui/button";
import { cn } from "@renderer/shared/classNames";

/** The same day controls belong to Calendar and ordinary daily-note editors. */
export function DailyNoteNavigation({
  date,
  onNavigate,
  disabled,
  className,
  children,
}: {
  date: Date;
  onNavigate: (date: Date) => void;
  disabled?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <nav className={cn("daily-note-navigation", className)} aria-label="Day navigation">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Previous day"
        disabled={disabled}
        onClick={() => onNavigate(addDays(date, -1))}
      >
        <IconChevronSm className="rotate-90" />
      </Button>
      <Button variant="ghost" size="sm" disabled={disabled} onClick={() => onNavigate(new Date())}>
        Today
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
      {children}
    </nav>
  );
}
