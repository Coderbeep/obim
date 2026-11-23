import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cva, type VariantProps } from "class-variance-authority";
import type { IconComponent } from "@renderer/shared/icons/types";
import { cn } from "../classNames";
import { Button } from "./button";

const iconButtonVariants = cva(
  "ui-icon-button enabled:aria-pressed:border-[var(--border-selected)] enabled:aria-pressed:bg-[var(--surface-selected-subtle)] enabled:aria-pressed:text-[var(--accent)] enabled:aria-pressed:active:bg-[var(--surface-selected-subtle)]",
  {
    variants: {
      variant: {
        outline:
          "rounded-[var(--radius-control)] border border-solid border-[var(--border-subtle)] bg-[var(--surface-3)] hover:bg-[var(--surface-3)] active:bg-[var(--surface-3)]",
        ghost:
          "rounded-[var(--radius-control)] active:bg-transparent hover:active:bg-[var(--surface-hover)] disabled:text-[var(--text-tertiary)] disabled:opacity-45 data-[state=open]:bg-[var(--surface-hover)]",
        "ghost-destructive": "border-0 bg-transparent p-0 shadow-none",
      },
    },
    defaultVariants: { variant: "outline" },
  },
);

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof iconButtonVariants> {
  icon: IconComponent;
  iconClassName?: string;
  label: string;
  size?: "icon" | "icon-sm";
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  (
    { icon: Icon, iconClassName, label, disabled, className, title, variant = "outline", size = "icon-sm", ...buttonProps },
    ref,
  ) => (
    <Button
      ref={ref}
      type="button"
      variant={variant === "outline" ? "ghost" : variant}
      size={size}
      aria-label={label}
      title={title ?? label}
      className={cn(iconButtonVariants({ variant }), className)}
      disabled={disabled}
      {...buttonProps}
    >
      <Icon aria-hidden="true" size={16} className={iconClassName} />
    </Button>
  ),
);
IconButton.displayName = "IconButton";
