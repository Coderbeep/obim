import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../classNames";

const inputVariants = cva(
  "ui-input h-9 w-full min-w-0 rounded-md bg-transparent px-3 py-1 text-sm shadow-xs outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
  {
    variants: {
      density: {
        default: "",
        compact: "h-8 px-2.5",
      },
      appearance: {
        default:
          "border border-input focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30",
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

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type, density, appearance, inset, ...props }, ref) => {
    return (
      <input
        data-slot="input"
        type={type}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="none"
        className={cn(inputVariants({ density, appearance, inset }), className)}
        ref={ref}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";

export { Input, inputVariants };
