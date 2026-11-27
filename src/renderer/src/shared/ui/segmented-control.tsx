import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "../classNames";
import { Button } from "./button";
import { handleChoiceNavigation } from "./menu-navigation";
import { Tabs, TabsList, TabsTrigger } from "./tabs";

type SegmentedControlItem<T extends string | number> = {
  value: T;
  label?: ReactNode;
  icon?: ReactNode;
  title?: string;
  "aria-label"?: string;
  disabled?: boolean;
  onClick?: () => void;
};

type SegmentedControlProps<T extends string | number> = Omit<
  ComponentProps<typeof RadioGroupPrimitive.Root>,
  "value" | "onValueChange" | "defaultValue" | "children" | "role"
> & {
  role?: "tablist" | "radiogroup";
  value: T;
  items: SegmentedControlItem<T>[];
  onValueChange: (value: T) => void;
};

export function SegmentedControl<T extends string | number>({
  role = "tablist",
  value,
  items,
  onValueChange,
  className,
  ...props
}: SegmentedControlProps<T>) {
  const select = (next: string) => {
    const item = items.find((item) => String(item.value) === next);
    if (item) onValueChange(item.value);
  };

  if (role === "tablist") {
    return (
      <Tabs value={String(value)} onValueChange={select} orientation={props.orientation}>
        <TabsList className={cn("w-full", className)} {...props}>
          {items.map(({ value, label, icon, ...itemProps }) => (
            <TabsTrigger
              key={value}
              value={String(value)}
              onKeyDown={(event) => handleChoiceNavigation(event, true)}
              {...itemProps}
            >
              {icon}
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    );
  }

  return (
    <RadioGroupPrimitive.Root
      value={String(value)}
      onValueChange={select}
      className={cn("ui-segmented-control inline-flex w-full items-center gap-0.5 rounded-lg bg-muted p-1", className)}
      {...props}
    >
      {items.map(({ value, label, icon, ...itemProps }) => (
        <Button
          key={value}
          asChild
          variant="ghost"
          size="xs"
          className="min-w-0 flex-1 aria-checked:bg-background aria-checked:text-foreground aria-checked:shadow-xs aria-checked:hover:bg-background dark:aria-checked:hover:bg-background"
        >
          <RadioGroupPrimitive.Item
            value={String(value)}
            onKeyDown={(event) => handleChoiceNavigation(event, true)}
            {...itemProps}
          >
            {icon}
            {label}
          </RadioGroupPrimitive.Item>
        </Button>
      ))}
    </RadioGroupPrimitive.Root>
  );
}
