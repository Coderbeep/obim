import { useCallback, useEffect, useRef } from "react";
import type { KeyboardEvent, PointerEvent as ReactPointerEvent, Ref } from "react";

import { cn } from "@renderer/shared/classNames";

interface ResizeDividerProps {
  "aria-controls"?: string;
  "aria-label": string;
  className?: string;
  edge?: "left" | "right";
  width: number;
  maxWidth: number;
  minWidth?: number;
  onWidthChange: (width: number) => void;
  onResizeStart?: () => void;
  onResizeEnd?: (width: number) => void;
  onReset?: () => void;
  ref?: Ref<HTMLDivElement>;
}

const KEYBOARD_RESIZE_STEP = 10;

export const HorizontalResizeDivider = ({
  "aria-controls": ariaControls,
  "aria-label": ariaLabel,
  className,
  edge = "right",
  width,
  minWidth = 0,
  maxWidth,
  onWidthChange,
  onResizeStart,
  onResizeEnd,
  onReset,
  ref,
}: ResizeDividerProps) => {
  const cleanupRef = useRef<(() => void) | null>(null);
  const clampWidth = useCallback(
    (nextWidth: number) => Math.min(maxWidth, Math.max(minWidth, nextWidth)),
    [maxWidth, minWidth],
  );

  const cleanup = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || event.isPrimary === false) return;
      cleanup();

      const divider = event.currentTarget;
      const pointerId = event.pointerId;
      const startX = event.clientX;
      const startWidth = width;
      let currentWidth = width;
      let frame: number | null = null;
      let finished = false;

      const onResize = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        const delta = moveEvent.clientX - startX;
        currentWidth = clampWidth(startWidth + (edge === "right" ? delta : -delta));
        if (frame !== null) return;
        frame = window.requestAnimationFrame(() => {
          frame = null;
          onWidthChange(currentWidth);
        });
      };

      const removeListeners = () => {
        if (frame !== null) window.cancelAnimationFrame(frame);
        frame = null;
        window.removeEventListener("pointermove", onResize);
        window.removeEventListener("pointerup", stopPointerResize);
        window.removeEventListener("pointercancel", stopPointerResize);
        window.removeEventListener("blur", finishResize);
        document.body.classList.remove("pane-resizing");
        delete divider.dataset.resizing;
      };

      const finishResize = () => {
        if (finished) return;
        finished = true;
        const pendingWidth = frame !== null;
        removeListeners();
        cleanupRef.current = null;
        if (pendingWidth) onWidthChange(currentWidth);
        onResizeEnd?.(currentWidth);
      };

      const stopPointerResize = (endEvent: PointerEvent) => {
        if (endEvent.pointerId === pointerId) finishResize();
      };

      cleanupRef.current = finishResize;
      window.addEventListener("pointermove", onResize);
      window.addEventListener("pointerup", stopPointerResize);
      window.addEventListener("pointercancel", stopPointerResize);
      window.addEventListener("blur", finishResize);
      document.body.classList.add("pane-resizing");
      divider.dataset.resizing = "true";
      onResizeStart?.();

      divider.focus();
      event.preventDefault();
      event.stopPropagation();
    },
    [clampWidth, cleanup, edge, onResizeEnd, onResizeStart, onWidthChange, width],
  );

  const resizeWithKeyboard = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Enter" && onReset) {
        cleanup();
        event.preventDefault();
        event.stopPropagation();
        onReset();
        return;
      }
      let nextWidth: number | undefined;
      const direction = edge === "right" ? 1 : -1;

      if (event.key === "ArrowLeft") nextWidth = width - KEYBOARD_RESIZE_STEP * direction;
      if (event.key === "ArrowRight") nextWidth = width + KEYBOARD_RESIZE_STEP * direction;
      if (event.key === "Home") nextWidth = minWidth;
      if (event.key === "End") nextWidth = maxWidth;
      if (nextWidth === undefined) return;

      cleanup();
      event.preventDefault();
      event.stopPropagation();
      const clampedWidth = clampWidth(nextWidth);
      onWidthChange(clampedWidth);
      onResizeEnd?.(clampedWidth);
    },
    [clampWidth, cleanup, edge, maxWidth, minWidth, onReset, onResizeEnd, onWidthChange, width],
  );

  return (
    <div
      ref={ref}
      className={cn("ui-resize-handle", className)}
      role="separator"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-controls={ariaControls}
      aria-orientation="vertical"
      aria-valuemin={Math.floor(Math.min(minWidth, width))}
      aria-valuemax={Math.ceil(Math.max(maxWidth, width))}
      aria-valuenow={Math.round(width)}
      onKeyDown={resizeWithKeyboard}
      onPointerDown={startResize}
      onDoubleClick={onReset}
      title={onReset ? "Drag to resize. Double-click or press Enter to reset." : "Drag to resize."}
    />
  );
};

export const SidebarResizer = ({ edge = "right", ...props }: Omit<ResizeDividerProps, "className">) => (
  <HorizontalResizeDivider
    className={cn("sidebar-resize-divider", edge === "left" && "sidebar-resize-divider-left")}
    edge={edge}
    {...props}
  />
);
