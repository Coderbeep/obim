import type { ComponentProps } from "react";
import { cn } from "../classNames";

export function Switch({
  className,
  density = "default",
  ...props
}: Omit<ComponentProps<"button">, "children"> & { density?: "default" | "compact" }) {
  return (
    <button {...props} type="button" role="switch" data-density={density} className={cn("ui-switch", className)}>
      <span aria-hidden="true" />
    </button>
  );
}
