import * as React from "react";

import { cn } from "../classNames";

type SegmentedControlItem<T extends string | number> = {
  value: T;
  label?: React.ReactNode;
  icon?: React.ReactNode;
  title?: string;
  "aria-label"?: string;
  disabled?: boolean;
  onClick?: () => void;
};

type SegmentedControlProps<T extends string | number> = {
  role?: "tablist" | "radiogroup";
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-busy"?: React.AriaAttributes["aria-busy"];
  value: T;
  items: SegmentedControlItem<T>[];
  onValueChange: (value: T) => void;
  "aria-label"?: string;
  className?: string;
};

export function SegmentedControl<T extends string | number>({
  role = "tablist",
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
  "aria-busy": busy,
  value,
  items,
  onValueChange,
  "aria-label": ariaLabel,
  className,
}: SegmentedControlProps<T>) {
  const buttonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => item.value === value),
  );

  return (
    <div
      className={cn("ui-segmented-control", className)}
      role={role}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-busy={busy}
      aria-label={ariaLabel}
    >
      {items.map((item, index) => {
        const isActive = item.value === value;

        return (
          <button
            key={item.value}
            type="button"
            ref={(element) => {
              buttonRefs.current[index] = element;
            }}
            tabIndex={
              index ===
              (items[activeIndex]?.disabled ? items.findIndex((candidate) => !candidate.disabled) : activeIndex)
                ? 0
                : -1
            }
            onKeyDown={(event) => {
              const enabled = items
                .map((candidate, candidateIndex) => (candidate.disabled ? -1 : candidateIndex))
                .filter((candidateIndex) => candidateIndex !== -1);
              if (!enabled.length) return;
              const current = enabled.indexOf(index);
              let next: number;
              switch (event.key) {
                case "ArrowRight":
                case "ArrowDown":
                  next = enabled[(current + 1) % enabled.length];
                  break;
                case "ArrowLeft":
                case "ArrowUp":
                  next = enabled[(current - 1 + enabled.length) % enabled.length];
                  break;
                case "Home":
                  next = enabled[0];
                  break;
                case "End":
                  next = enabled[enabled.length - 1];
                  break;
                default:
                  return;
              }
              event.preventDefault();
              buttonRefs.current[next]?.focus();
              buttonRefs.current[next]?.click();
            }}
            role={role === "radiogroup" ? "radio" : "tab"}
            aria-selected={role === "tablist" ? isActive : undefined}
            aria-checked={role === "radiogroup" ? isActive : undefined}
            data-selected={isActive ? "true" : undefined}
            aria-label={item["aria-label"]}
            title={item.title}
            disabled={item.disabled}
            onClick={() => {
              item.onClick?.();
              onValueChange(item.value);
            }}
          >
            {item.icon}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
