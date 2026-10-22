import type { CustomIconProps } from "./types";

export const IconCalendar = ({ size = 16, ...props }: CustomIconProps) => (
  <svg
    aria-hidden="true"
    focusable="false"
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.25}
    strokeLinecap="round"
    strokeLinejoin="round"
    {...props}
  >
    <rect x="2" y="3" width="12" height="11" rx="2" />
    <path d="M5 1.5v3M11 1.5v3M2 6.5h12" />
    <path d="M5 9h1M10 9h1M5 11.5h1" />
  </svg>
);
