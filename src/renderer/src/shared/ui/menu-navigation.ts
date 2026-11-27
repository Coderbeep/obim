import type { KeyboardEvent } from "react";

type Direction = "first" | "last" | "next" | "previous";

export const focusListboxOption = (list: HTMLElement | null, direction: Direction, current?: HTMLElement) => {
  const items = Array.from(list?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
  if (!items.length) return;
  if (direction === "first") items[0]?.focus();
  else if (direction === "last") items.at(-1)?.focus();
  else {
    const index = current ? items.indexOf(current) : -1;
    items[(index + (direction === "next" ? 1 : -1) + items.length) % items.length]?.focus();
  }
};

export const focusMenuItem = (menu: HTMLElement | null, direction: Direction, current?: HTMLElement) => {
  const items = Array.from(
    menu?.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]') ?? [],
  ).filter((item) => item.closest('[role="menu"]') === menu && item.getAttribute("aria-disabled") !== "true");
  if (!items.length) return;
  const focused = current ? items.indexOf(current) : -1;
  const index = focused < 0 && direction === "previous" ? 0 : focused;
  const next =
    direction === "first"
      ? 0
      : direction === "last"
        ? items.length - 1
        : (index + (direction === "next" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
};

export const getDeepActiveElement = (): HTMLElement | null => {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active instanceof HTMLElement ? active : null;
};

export const handleMenuNavigation = (event: KeyboardEvent<HTMLElement>) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const menu = target.closest<HTMLElement>('[role="menu"]');
  const direction = { ArrowDown: "next", ArrowUp: "previous", Home: "first", End: "last" }[event.key] as
    Direction | undefined;
  if (!direction) return;
  event.preventDefault();
  event.stopPropagation();
  focusMenuItem(menu, direction, target);
};

export const handleChoiceNavigation = (event: KeyboardEvent<HTMLElement>, vertical = false) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target !== event.currentTarget) return;
  const current = event.currentTarget;
  const group = current.closest('[role="tablist"], [role="radiogroup"]');
  const choices = Array.from(group?.querySelectorAll<HTMLButtonElement>('[role="tab"], [role="radio"]') ?? []).filter(
    (choice) => !choice.disabled && choice.closest('[role="tablist"], [role="radiogroup"]') === group,
  );
  const index = choices.indexOf(current as HTMLButtonElement);
  let next: number;
  switch (event.key) {
    case "ArrowDown":
      if (!vertical) return;
      next = index + 1;
      break;
    case "ArrowUp":
      if (!vertical) return;
      next = index - 1;
      break;
    case "ArrowRight":
      next = index + 1;
      break;
    case "ArrowLeft":
      next = index - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = choices.length - 1;
      break;
    default:
      return;
  }
  if (!choices.length) return;
  event.preventDefault();
  event.stopPropagation();
  const choice = choices[(next + choices.length) % choices.length];
  choice.focus();
  choice.click();
};

export const handleMenuTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.click();
};
