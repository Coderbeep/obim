const SCROLLBAR_IDLE_MS = 1000;

export function autoHideExplorerScrollbar(root: HTMLElement | ShadowRoot | null) {
  if (!root) return;

  let active: HTMLElement | null = null;
  let timer: number | undefined;
  const hide = () => {
    active?.removeAttribute("data-scrollbar-active");
    active = null;
  };
  const scroll = (event: Event) => {
    if (!(event.target instanceof HTMLElement)) return;
    if (active !== event.target) {
      hide();
      active = event.target;
      active.setAttribute("data-scrollbar-active", "");
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(hide, SCROLLBAR_IDLE_MS);
  };

  root.addEventListener("scroll", scroll, { capture: true, passive: true });
  return () => {
    root.removeEventListener("scroll", scroll, true);
    window.clearTimeout(timer);
    hide();
  };
}
