import { forwardRef, type ButtonHTMLAttributes } from "react";
import type { IconComponent } from "@renderer/shared/icons/types";

import { cn } from "../classNames";
import { Button, type ButtonProps } from "./button";

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: IconComponent;
  iconClassName?: string;
  label: string;
  variant?: Extract<ButtonProps["variant"], "outline" | "ghost">;
  size?: "icon" | "icon-sm" | "icon-xs";
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ icon: Icon, iconClassName, label, className, title, variant = "outline", size = "icon-sm", ...props }, ref) => (
    <Button
      ref={ref}
      type="button"
      variant={variant}
      size={size}
      aria-label={label}
      title={title ?? label}
      className={cn(
        "ui-icon-button aria-pressed:bg-accent aria-pressed:text-accent-foreground data-[state=open]:bg-accent",
        className,
      )}
      {...props}
    >
      <Icon aria-hidden="true" className={iconClassName} />
    </Button>
  ),
);
IconButton.displayName = "IconButton";
