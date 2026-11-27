import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useLayoutEffect, useRef } from "react";

import { focusMenuItem, getDeepActiveElement, handleMenuNavigation } from "@renderer/shared/ui/menu-navigation";

import type { ContextMenuAction } from "@renderer/shared/contextMenu";
import { closeContextMenuAtom, contextMenuRequestAtom } from "@renderer/store/contextMenuStore";

import { ContextMenuItems } from "./ContextMenuItems";

const VIEWPORT_PADDING = 8;

/**
 * Renders the currently requested application context menu.
 *
 * The host keeps the menu within the viewport, closes it when the user clicks
 * outside or presses Escape, and closes before running the selected entry.
 * Render one instance near the root of the application.
 */
export const ContextMenuHost = ({ id = "context-menu" }: { id?: string }) => {
  const request = useAtomValue(contextMenuRequestAtom);
  const close = useSetAtom(closeContextMenuAtom);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!request) return undefined;
    const menu = menuRef.current;
    focusMenuItem(menu, "first");
    if (!menu?.contains(document.activeElement)) menu?.focus();
  }, [request?.position]);

  useEffect(() => {
    if (!request) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || (request.toggleOnRepeat && request.anchor?.contains(target))) return;
      close();
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [close, request]);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!request || !menu) return undefined;

    const positionMenu = () => {
      const { height, width } = menu.getBoundingClientRect();
      const requestedLeft = request.position.alignX === "right" ? request.position.x - width : request.position.x;
      const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - width - VIEWPORT_PADDING);
      const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - height - VIEWPORT_PADDING);

      menu.style.left = `${Math.min(Math.max(VIEWPORT_PADDING, requestedLeft), maxLeft)}px`;
      menu.style.top = `${Math.min(Math.max(VIEWPORT_PADDING, request.position.y), maxTop)}px`;
      menu.style.visibility = "visible";
    };

    positionMenu();
    window.addEventListener("resize", positionMenu);
    return () => window.removeEventListener("resize", positionMenu);
  }, [request]);

  useEffect(() => {
    if (request) return;
    const openFromKeyboard = (event: KeyboardEvent) => {
      if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
      const origin = getDeepActiveElement();
      if (!origin) return;
      const bounds = origin.getBoundingClientRect();
      const handled = !origin.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: bounds.left,
          clientY: bounds.bottom,
        }),
      );
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("keydown", openFromKeyboard);
    return () => document.removeEventListener("keydown", openFromKeyboard);
  }, [request]);

  if (!request) return null;

  const run = (entry: ContextMenuAction) => {
    close();
    void entry.onSelect();
  };

  return (
    <div
      id={id}
      data-context-menu-key={request.key}
      ref={menuRef}
      tabIndex={-1}
      role="menu"
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape") return;
        const depth = (menu: HTMLElement) => {
          let level = 0;
          for (let parent = menu.parentElement; parent; parent = parent.parentElement) {
            if (parent.getAttribute("role") === "menu") level++;
          }
          return level;
        };
        const submenu = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menu"]'))
          .sort((left, right) => depth(left) - depth(right))
          .at(-1);
        if (!submenu || submenu.contains(event.target as Node)) return;
        event.preventDefault();
        event.stopPropagation();
        submenu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      }}
      onKeyDown={(event) => {
        handleMenuNavigation(event);
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          close();
          if (request.origin?.isConnected) request.origin.focus({ preventScroll: true });
        } else if (event.key === "Tab") {
          close();
          if (request.origin?.isConnected) request.origin.focus({ preventScroll: true });
        }
      }}
      className="menu-surface fixed z-[60] w-max max-w-[min(20rem,calc(100vw-1rem))] overflow-x-hidden overflow-y-auto p-1 text-ui-control focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
      style={{
        left: request.position.x,
        maxHeight: `calc(100vh - ${VIEWPORT_PADDING * 2}px)`,
        top: request.position.y,
        visibility: "hidden",
      }}
    >
      <ContextMenuItems entries={request.entries} run={run} />
    </div>
  );
};
