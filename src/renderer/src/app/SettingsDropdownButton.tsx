import { IconChevrons } from "@pierre/icons";
import { forwardRef } from "react";
import { cn } from "@renderer/shared/classNames";
import { Button, type ButtonProps } from "@renderer/shared/ui/button";

export const SettingsDropdownButton = forwardRef<HTMLButtonElement, Omit<ButtonProps, "asChild" | "variant">>(
  ({ children, className, ...props }, ref) => (
    <Button ref={ref} variant="outline" size="sm" className={cn("settings-dropdown-button", className)} {...props}>
      <span className="settings-dropdown-value">{children}</span>
      <span className="settings-dropdown-arrows" aria-hidden="true">
        <IconChevrons size={12} />
      </span>
    </Button>
  ),
);
SettingsDropdownButton.displayName = "SettingsDropdownButton";
