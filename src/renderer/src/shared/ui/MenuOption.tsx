import * as React from "react";

import { cn } from "../classNames";

export interface MenuOptionProps extends React.ComponentPropsWithoutRef<"button"> {
  density?: "default" | "compact";
  danger?: boolean;
  selected?: boolean;
  selection?: "filled" | "subtle";
}

const MenuOption = React.forwardRef<HTMLButtonElement, MenuOptionProps>(
  ({ className, density = "default", danger, selected, selection, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn("menu-option", className)}
      data-density={density}
      data-danger={danger ? "true" : undefined}
      data-selected={selected === undefined ? undefined : String(selected)}
      data-selection={selection}
      {...props}
    />
  ),
);
MenuOption.displayName = "MenuOption";

export { MenuOption };
