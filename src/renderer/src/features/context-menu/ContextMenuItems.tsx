import { IconChevron } from "@pierre/icons";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ContextMenuAction, ContextMenuEntry } from "@renderer/shared/contextMenu";
import { cn } from "@renderer/shared/classNames";
import { Separator } from "@renderer/shared/ui/separator";
import { focusMenuItem, handleMenuNavigation } from "@renderer/shared/ui/menu-navigation";
import { Kbd } from "@renderer/shared/ui/kbd";
import { MenuOption } from "@renderer/shared/ui/MenuOption";

const VIEWPORT_PADDING = 8;
const SUBMENU_OVERLAP = 2;
const SUBMENU_CLOSE_DELAY = 100;

const ContextMenuActionItem = ({
  entry,
  run,
  submenuOpen,
  setSubmenuOpen,
}: {
  entry: ContextMenuAction;
  run: (entry: ContextMenuAction) => void;
  submenuOpen: boolean;
  setSubmenuOpen: (open: boolean) => void;
}) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const focusSubmenuRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const Icon = entry.icon;
  const hasChildren = Boolean(entry.children?.length);

  const cancelScheduledClose = (): void => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const openSubmenu = (): void => {
    cancelScheduledClose();
    if (!submenuOpen) {
      const menu = buttonRef.current?.closest('[role="menu"]');
      const focused = document.activeElement;
      // Keep focus inside the menu when the focused sibling submenu is removed.
      if (menu?.contains(focused) && focused?.closest('[role="menu"]') !== menu) buttonRef.current?.focus();
    }
    setSubmenuOpen(true);
  };

  const scheduleSubmenuClose = (): void => {
    cancelScheduledClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (!submenuRef.current?.contains(document.activeElement)) setSubmenuOpen(false);
    }, SUBMENU_CLOSE_DELAY);
  };

  useEffect(
    () => () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const button = buttonRef.current;
    const submenu = submenuRef.current;
    if (!submenuOpen || !button || !submenu) return undefined;

    const positionSubmenu = () => {
      const buttonRect = button.getBoundingClientRect();
      const { height, width } = submenu.getBoundingClientRect();
      const opensRight = buttonRect.right + width <= window.innerWidth - VIEWPORT_PADDING;
      const left = opensRight ? buttonRect.right - SUBMENU_OVERLAP : buttonRect.left - width + SUBMENU_OVERLAP;
      const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - height - VIEWPORT_PADDING);

      submenu.style.left = `${Math.min(Math.max(VIEWPORT_PADDING, left), window.innerWidth - VIEWPORT_PADDING)}px`;
      submenu.style.top = `${Math.min(Math.max(VIEWPORT_PADDING, buttonRect.top), maxTop)}px`;
      submenu.style.visibility = "visible";
    };

    positionSubmenu();
    if (focusSubmenuRef.current) {
      focusMenuItem(submenu, "first");
      focusSubmenuRef.current = false;
    }
    window.addEventListener("resize", positionSubmenu);
    return () => window.removeEventListener("resize", positionSubmenu);
  }, [submenuOpen]);

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setSubmenuOpen(false);
      }}
      onMouseEnter={hasChildren && !entry.disabled ? openSubmenu : undefined}
      onMouseLeave={hasChildren ? scheduleSubmenuClose : undefined}
    >
      <MenuOption
        ref={buttonRef}
        type="button"
        tabIndex={-1}
        onFocus={cancelScheduledClose}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          handleMenuNavigation(event);
          if (hasChildren && !entry.disabled && ["ArrowRight", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            if (submenuOpen) focusMenuItem(submenuRef.current, "first");
            else {
              focusSubmenuRef.current = true;
              openSubmenu();
            }
          }
        }}
        role={entry.checked === undefined ? "menuitem" : "menuitemradio"}
        aria-checked={entry.checked}
        aria-disabled={entry.disabled || undefined}
        aria-expanded={hasChildren ? submenuOpen : undefined}
        aria-haspopup={hasChildren ? "menu" : undefined}
        className="min-w-0"
        density="compact"
        danger={entry.danger}
        onClick={entry.disabled ? undefined : hasChildren ? openSubmenu : () => run(entry)}
      >
        {Icon ? (
          <Icon className={cn("size-4", !entry.danger && "text-muted-foreground")} />
        ) : (
          <span aria-hidden="true" className="size-4 shrink-0" />
        )}
        <span className="min-w-0 flex-1 truncate text-ui-control" title={entry.label}>
          {entry.label}
        </span>
        {entry.indicatorColor ? (
          <span
            aria-hidden="true"
            className="size-3 rounded-full border border-border/60"
            style={{ backgroundColor: entry.indicatorColor }}
          />
        ) : null}
        {entry.shortcut ? (
          <Kbd aria-hidden="true" className="ml-3 shrink-0">
            {entry.shortcut}
          </Kbd>
        ) : null}
        {hasChildren ? <IconChevron className="size-3.5 -rotate-90 text-muted-foreground" /> : null}
      </MenuOption>

      {hasChildren && submenuOpen ? (
        <div
          ref={submenuRef}
          role="menu"
          className="menu-surface fixed z-50 w-max max-w-[min(20rem,calc(100vw-1rem))] overflow-x-hidden overflow-y-auto p-1 text-ui-control"
          style={{
            maxHeight: `calc(100vh - ${VIEWPORT_PADDING * 2}px)`,
            visibility: "hidden",
          }}
          onKeyDown={(event) => {
            handleMenuNavigation(event);
            if (event.key === "ArrowLeft" || event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancelScheduledClose();
              setSubmenuOpen(false);
              buttonRef.current?.focus();
            }
          }}
          onMouseEnter={openSubmenu}
          onMouseLeave={scheduleSubmenuClose}
        >
          <ContextMenuItems entries={entry.children ?? []} run={run} />
        </div>
      ) : null}
    </div>
  );
};

/**
 * Renders a list of context-menu actions, separators, and informational messages.
 *
 * Actions with children open recursively rendered submenus. Selecting a leaf
 * action delegates execution to the parent menu through `run`.
 */
export const ContextMenuItems = ({
  entries,
  run,
}: {
  entries: ContextMenuEntry[];
  run: (entry: ContextMenuAction) => void;
}) => {
  const [openSubmenuId, setOpenSubmenuId] = useState<string | null>(null);

  return (
    <>
      {entries.map((entry, index) => {
        if (entry.kind === "separator") {
          return <Separator key={`separator-${index}`} className="my-1" />;
        }
        if (entry.kind === "message") {
          return (
            <div
              key={entry.id}
              className="truncate px-2 py-1.5 text-ui-control text-muted-foreground"
              title={entry.text}
            >
              {entry.text}
            </div>
          );
        }
        return (
          <ContextMenuActionItem
            key={entry.id}
            entry={entry}
            run={run}
            submenuOpen={openSubmenuId === entry.id}
            setSubmenuOpen={(open) => {
              if (open) setOpenSubmenuId(entry.id);
              else setOpenSubmenuId((current) => (current === entry.id ? null : current));
            }}
          />
        );
      })}
    </>
  );
};
