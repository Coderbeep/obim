import { IconCiWarning, IconReload } from "@pierre/icons";

import { cn } from "../classNames";
import { Alert, AlertDescription, AlertTitle } from "./alert";
import { Button } from "./button";

interface RecoveryStateProps {
  actionLabel?: string;
  className?: string;
  compact?: boolean;
  description: string;
  onAction?: () => void;
  title: string;
}

export const RecoveryState = ({
  actionLabel = "Try again",
  className,
  compact = false,
  description,
  onAction,
  title,
}: RecoveryStateProps) => (
  <Alert className={cn("min-w-0", compact ? "m-2 w-auto" : "mx-auto max-w-lg", className)}>
    <IconCiWarning className="text-[var(--status-warning)]" aria-hidden="true" />
    <AlertTitle className="line-clamp-none">{title}</AlertTitle>
    <AlertDescription>
      <p className="break-words">{description}</p>
      {onAction ? (
        <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onAction}>
          <IconReload data-icon="inline-start" aria-hidden="true" />
          {actionLabel}
        </Button>
      ) : null}
    </AlertDescription>
  </Alert>
);
