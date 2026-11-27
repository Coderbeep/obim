import type { CustomIconProps } from "./types";

export const IconClock = ({ size = 16, ...props }: CustomIconProps) => (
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
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4v4l2.5 1.5" />
  </svg>
);
