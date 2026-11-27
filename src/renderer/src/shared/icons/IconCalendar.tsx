import { Colors } from "@pierre/icons";
import type { CustomIconProps } from "./types";

// Adapted from @pierre/icons 0.7.0, © 2026 Pierre Computer Company, Apache-2.0.
// Preserves its calendar frame and replaces the fixed 7 when a day is provided.
export const IconCalendar = ({
  size = 16,
  day,
  color = "currentColor",
  className,
  ...props
}: CustomIconProps & { day?: number | null }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    focusable="false"
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill={Colors[color] ?? color}
    className={`pi${className ? ` ${className}` : ""}`}
    {...props}
  >
    {day === undefined ? (
      <path d="M6.25 7h3.85v1.1l-2.2 4.4H6.661L8.89 8.148V8.1H6.25z" />
    ) : day != null && Number.isInteger(day) && day >= 1 && day <= 31 ? (
      <text
        x="8"
        y="12.2"
        fontSize="7.5"
        fontWeight="600"
        textAnchor="middle"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {day}
      </text>
    ) : null}
    <path
      fillRule="evenodd"
      d="M3.5.25a.75.75 0 0 1 .75.75h7.5a.75.75 0 0 1 1.5 0h.5A2.25 2.25 0 0 1 16 3.25v10.5A2.25 2.25 0 0 1 13.75 16H2.25A2.25 2.25 0 0 1 0 13.75V3.25A2.25 2.25 0 0 1 2.25 1h.5A.75.75 0 0 1 3.5.25M14.5 5h-13v8.75c0 .414.336.75.75.75h11.5a.75.75 0 0 0 .75-.75z"
      clipRule="evenodd"
    />
  </svg>
);
