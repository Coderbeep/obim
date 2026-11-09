import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../classNames";

const inputVariants = cva(
  "ui-input flex w-full rounded-md bg-[var(--surface-3)] text-ui-control text-foreground file:border-0 file:bg-transparent file:text-ui-control file:font-medium file:text-foreground aria-invalid:border-[var(--border-strong)] disabled:cursor-not-allowed disabled:border-[var(--border-subtle)] disabled:bg-[var(--surface-disabled)] disabled:text-[var(--text-disabled)] disabled:opacity-100",
  {
    variants: {
      density: {
        default: "h-[var(--control-height)] px-2",
        compact: "h-[var(--control-height-compact)] px-2.5",
      },
      appearance: {
        default: "border border-[var(--border-default)] py-1 hover:border-[var(--border-strong)]",
        embedded: "border-0 p-0 shadow-none focus-visible:outline-none",
      },
      inset: {
        default: "",
        leadingIcon: "ps-[var(--ui-input-leading-inset,2rem)]",
      },
    },
    defaultVariants: {
      density: "default",
      appearance: "default",
      inset: "default",
    },
  },
);

export interface InputProps extends React.ComponentProps<"input">, VariantProps<typeof inputVariants> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(({ className, type, density, appearance, inset, ...props }, ref) => {
  return (
    <input
      type={type}
      spellCheck={false}
      autoCorrect="off"
      autoCapitalize="none"
      className={cn(inputVariants({ density, appearance, inset }), className)}
      ref={ref}
      {...props}
    />
  );
});
Input.displayName = "Input";

export { Input, inputVariants };
