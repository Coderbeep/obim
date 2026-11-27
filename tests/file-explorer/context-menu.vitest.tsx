import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider, useSetAtom } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContextMenuHost } from "../../src/renderer/src/features/context-menu/ContextMenuHost";
import { contextMenuRequestAtom, openContextMenuAtom } from "../../src/renderer/src/store/contextMenuStore";

const TestIcon = (props: React.SVGProps<SVGSVGElement>) => <svg data-testid="menu-icon" {...props} />;
const rect = (left: number, top: number, width: number, height: number) =>
  ({
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

const MenuAnchor = ({ toggleOnRepeat = false }: { toggleOnRepeat?: boolean }) => {
  const open = useSetAtom(openContextMenuAtom);
  const openMenu = (anchor: HTMLButtonElement) =>
    open({
      key: toggleOnRepeat ? "toggle-anchor" : "regular-anchor",
      anchor,
      position: { x: 10, y: 20 },
      entries: [{ kind: "action", id: "open", label: "Open", icon: TestIcon, onSelect: vi.fn() }],
      toggleOnRepeat,
    });

  return (
    <button
      type="button"
      onClick={(event) => {
        if (toggleOnRepeat) openMenu(event.currentTarget);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        openMenu(event.currentTarget);
      }}
    >
      {toggleOnRepeat ? "Toggle anchor" : "Regular anchor"}
    </button>
  );
};

describe("context-menu actions", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1024 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
  });

  it("closes and clears the request before invoking a keyboard-selected action", async () => {
    const store = createStore();
    const action = vi.fn(() => expect(store.get(contextMenuRequestAtom)).toBeNull());
    const user = userEvent.setup();

    render(
      <Provider store={store}>
        <ContextMenuHost />
      </Provider>,
    );
    act(() => {
      store.set(openContextMenuAtom, {
        key: "file:note.md",
        anchor: null,
        position: { x: 10, y: 20 },
        entries: [{ kind: "action", id: "rename", label: "Rename", icon: TestIcon, onSelect: action }],
      });
    });

    const item = screen.getByRole("menuitem", { name: "Rename" });
    item.focus();
    await user.keyboard("{Enter}");

    expect(action).toHaveBeenCalledOnce();
    expect(store.get(contextMenuRequestAtom)).toBeNull();
  });

  it("clears captured actions when the menu is dismissed", async () => {
    const store = createStore();
    const user = userEvent.setup();

    render(
      <Provider store={store}>
        <ContextMenuHost />
      </Provider>,
    );
    act(() => {
      store.set(openContextMenuAtom, {
        key: "file:note.md",
        anchor: null,
        position: { x: 10, y: 20 },
        entries: [{ kind: "action", id: "delete", label: "Delete", icon: TestIcon, onSelect: vi.fn() }],
      });
    });

    screen.getByRole("menu").focus();
    await user.keyboard("{Escape}");
    expect(store.get(contextMenuRequestAtom)).toBeNull();
  });

  it("closes a regular menu on an anchor left-click without breaking toggle anchors", async () => {
    const store = createStore();
    const user = userEvent.setup();

    render(
      <Provider store={store}>
        <MenuAnchor />
        <MenuAnchor toggleOnRepeat />
        <ContextMenuHost />
      </Provider>,
    );

    const regularAnchor = screen.getByRole("button", { name: "Regular anchor" });
    fireEvent.contextMenu(regularAnchor);
    expect(store.get(contextMenuRequestAtom)?.key).toBe("regular-anchor");

    await user.click(regularAnchor);
    expect(store.get(contextMenuRequestAtom)).toBeNull();

    const toggleAnchor = screen.getByRole("button", { name: "Toggle anchor" });
    await user.click(toggleAnchor);
    expect(store.get(contextMenuRequestAtom)?.key).toBe("toggle-anchor");

    await user.click(toggleAnchor);
    expect(store.get(contextMenuRequestAtom)).toBeNull();
  });

  it("marks destructive actions", () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <ContextMenuHost />
      </Provider>,
    );
    act(() => {
      store.set(openContextMenuAtom, {
        key: "file:note.md",
        anchor: null,
        position: { x: 10, y: 20 },
        entries: [
          { kind: "action", id: "copy", label: "Copy", icon: TestIcon, onSelect: vi.fn() },
          { kind: "action", id: "delete", label: "Delete", icon: TestIcon, danger: true, onSelect: vi.fn() },
        ],
      });
    });

    const normal = screen.getByRole("menuitem", { name: "Copy" });
    const danger = screen.getByRole("menuitem", { name: "Delete" });
    expect(normal.hasAttribute("data-danger")).toBe(false);
    expect(danger.getAttribute("data-danger")).toBe("true");
  });

  it("preserves the full accessible name of long menu labels", () => {
    const store = createStore();
    const label = "A context-menu label that is deliberately much wider than the maximum";
    render(
      <Provider store={store}>
        <ContextMenuHost />
      </Provider>,
    );
    act(() => {
      store.set(openContextMenuAtom, {
        key: "file:long-label.md",
        anchor: null,
        position: { x: 10, y: 20 },
        entries: [{ kind: "action", id: "long", label, icon: TestIcon, onSelect: vi.fn() }],
      });
    });

    expect(screen.getByRole("menuitem", { name: label }).textContent).toBe(label);
  });

  it("does not execute disabled Paste", async () => {
    const store = createStore();
    const action = vi.fn();
    const user = userEvent.setup();
    render(
      <Provider store={store}>
        <ContextMenuHost />
      </Provider>,
    );
    act(() => {
      store.set(openContextMenuAtom, {
        key: "directory:root",
        anchor: null,
        position: { x: 10, y: 20 },
        entries: [
          {
            kind: "action",
            id: "paste",
            label: "Paste",
            icon: TestIcon,
            disabled: true,
            onSelect: action,
          },
        ],
      });
    });

    const item = screen.getByRole("menuitem", { name: "Paste" });
    await user.click(item);
    expect(item.getAttribute("aria-disabled")).toBe("true");
    expect(action).not.toHaveBeenCalled();
  });

  it("keeps the root menu inside every viewport edge", () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.id === "context-menu" ? rect(0, 0, 200, 160) : rect(0, 0, 0, 0);
    });
    const store = createStore();
    render(
      <Provider store={store}>
        <ContextMenuHost />
      </Provider>,
    );

    act(() => {
      store.set(openContextMenuAtom, {
        key: "file:edge.md",
        anchor: null,
        position: { x: 795, y: 595 },
        entries: [{ kind: "action", id: "open", label: "Open", icon: TestIcon, onSelect: vi.fn() }],
      });
    });

    const menu = screen.getByRole("menu");
    expect(Number.parseFloat(menu.style.left)).toBeGreaterThanOrEqual(0);
    expect(Number.parseFloat(menu.style.left) + 200).toBeLessThanOrEqual(window.innerWidth);
    expect(Number.parseFloat(menu.style.top)).toBeGreaterThanOrEqual(0);
    expect(Number.parseFloat(menu.style.top) + 160).toBeLessThanOrEqual(window.innerHeight);
    expect(menu.style.visibility).toBe("visible");
  });

  it("opens submenus to the left and shifts them up near the bottom-right corner", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 800 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.id === "context-menu") return rect(0, 0, 180, 100);
      if (this.getAttribute("role") === "menu") return rect(0, 0, 180, 120);
      if (this.tagName === "BUTTON") return rect(700, 500, 80, 24);
      return rect(0, 0, 0, 0);
    });
    const store = createStore();
    const user = userEvent.setup();
    const childAction = vi.fn();
    render(
      <Provider store={store}>
        <ContextMenuHost />
      </Provider>,
    );
    act(() => {
      store.set(openContextMenuAtom, {
        key: "file:edge.md",
        anchor: null,
        position: { x: 700, y: 500 },
        entries: [
          {
            kind: "action",
            id: "copy-menu",
            label: "Copy",
            icon: TestIcon,
            onSelect: vi.fn(),
            children: [
              {
                kind: "action",
                id: "copy-path",
                label: "Copy path",
                icon: TestIcon,
                onSelect: childAction,
              },
            ],
          },
        ],
      });
    });

    const copyMenu = screen.getByRole("menuitem", { name: "Copy" });
    await user.hover(copyMenu);
    const submenu = screen.getAllByRole("menu")[1];
    expect(copyMenu.getAttribute("aria-expanded")).toBe("true");
    expect(Number.parseFloat(submenu.style.left)).toBeGreaterThanOrEqual(0);
    expect(Number.parseFloat(submenu.style.left)).toBeLessThan(700);
    expect(Number.parseFloat(submenu.style.left) + 180).toBeLessThanOrEqual(window.innerWidth);
    expect(Number.parseFloat(submenu.style.top)).toBeGreaterThanOrEqual(0);
    expect(Number.parseFloat(submenu.style.top) + 120).toBeLessThanOrEqual(window.innerHeight);
    expect(submenu.style.visibility).toBe("visible");

    await user.click(screen.getByRole("menuitem", { name: "Copy path" }));
    expect(childAction).toHaveBeenCalledOnce();
    expect(store.get(contextMenuRequestAtom)).toBeNull();
  });
});

it("navigates enabled menu levels and returns Escape focus to the originating control", async () => {
  const user = userEvent.setup();
  const store = createStore();
  const run = vi.fn();
  const ancestorEscape = vi.fn();
  const view = render(
    <Provider store={store}>
      <div onKeyDown={ancestorEscape}>
        <button>Origin</button>
        <ContextMenuHost />
      </div>
    </Provider>,
  );
  const origin = screen.getByRole("button", { name: "Origin" });
  origin.focus();
  act(() =>
    store.set(openContextMenuAtom, {
      key: "nested",
      anchor: origin,
      position: { x: 10, y: 20 },
      entries: [
        { kind: "action", id: "disabled", label: "Disabled", disabled: true, onSelect: run },
        {
          kind: "action",
          id: "parent",
          label: "Move",
          onSelect: run,
          children: [
            { kind: "action", id: "first", label: "First", onSelect: run },
            { kind: "action", id: "last", label: "Last", onSelect: run },
          ],
        },
        { kind: "action", id: "end", label: "End action", onSelect: run },
      ],
    }),
  );
  const parent = screen.getByRole("menuitem", { name: "Move" });
  expect(document.activeElement).toBe(parent);
  await user.keyboard("{End}");
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "End action" }));
  await user.keyboard("{ArrowDown}{ArrowRight}");
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "First" }));
  await user.keyboard("{End}{Escape}");
  expect(document.activeElement).toBe(parent);
  expect(screen.getAllByRole("menu")).toHaveLength(1);
  await user.keyboard("{ArrowRight}{ArrowLeft}");
  expect(document.activeElement).toBe(parent);
  const before = ancestorEscape.mock.calls.length;
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(origin);
  expect(ancestorEscape.mock.calls.length).toBe(before);
  expect(run).not.toHaveBeenCalled();
  view.unmount();
});

it("preserves menu focus across availability refreshes and keeps outside/action destination focus", async () => {
  const user = userEvent.setup();
  const store = createStore();
  const view = render(
    <Provider store={store}>
      <button>Origin</button>
      <input aria-label="Destination" />
      <ContextMenuHost />
    </Provider>,
  );
  const origin = screen.getByRole("button", { name: "Origin" });
  const destination = screen.getByRole("textbox", { name: "Destination" });
  const entries = [
    { kind: "action" as const, id: "one", label: "One", onSelect: vi.fn() },
    { kind: "action" as const, id: "two", label: "Open destination", onSelect: () => destination.focus() },
  ];
  origin.focus();
  const request = { key: "stable", anchor: origin, position: { x: 10, y: 20 }, entries };
  act(() => store.set(openContextMenuAtom, request));
  await user.keyboard("{ArrowDown}");
  const second = screen.getByRole("menuitem", { name: "Open destination" });
  act(() => store.set(contextMenuRequestAtom, (current) => current && { ...current, entries: [...entries] }));
  expect(document.activeElement).toBe(second);
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(destination);
  expect(screen.queryByRole("menu")).toBeNull();
  act(() => store.set(openContextMenuAtom, request));
  await user.click(destination);
  expect(document.activeElement).toBe(destination);
  expect(screen.queryByRole("menu")).toBeNull();
  view.unmount();
});

it("opens with Shift+F10 and restores focus inside an Explorer-like ShadowRoot", async () => {
  const store = createStore();
  const user = userEvent.setup();
  const view = render(
    <Provider store={store}>
      <div data-testid="shadow-host" />
      <ContextMenuHost />
    </Provider>,
  );
  const shadow = screen.getByTestId("shadow-host").attachShadow({ mode: "open" });
  const tree = document.createElement("div");
  tree.tabIndex = 0;
  tree.setAttribute("role", "tree");
  shadow.append(tree);
  tree.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    store.set(openContextMenuAtom, {
      key: "shadow",
      anchor: tree,
      position: { x: 10, y: 20 },
      entries: [{ kind: "action", id: "open", label: "Open", onSelect: vi.fn() }],
    });
  });
  tree.focus();
  fireEvent.keyDown(tree, { key: "F10", shiftKey: true });
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Open" }));
  await user.keyboard("{Escape}");
  expect(shadow.activeElement).toBe(tree);
  view.unmount();
});

it("switches sibling submenus immediately and keeps keyboard focus in the menu", async () => {
  const user = userEvent.setup();
  const store = createStore();
  const run = vi.fn();
  const view = render(
    <Provider store={store}>
      <ContextMenuHost />
    </Provider>,
  );
  act(() =>
    store.set(openContextMenuAtom, {
      key: "task-move",
      anchor: null,
      position: { x: 10, y: 20 },
      entries: [
        {
          kind: "action",
          id: "move",
          label: "Move to",
          onSelect: run,
          children: [{ kind: "action", id: "project", label: "Project", onSelect: run }],
        },
        {
          kind: "action",
          id: "move-stage",
          label: "Move to stage",
          onSelect: run,
          children: [{ kind: "action", id: "doing", label: "Doing", onSelect: run }],
        },
      ],
    }),
  );
  const project = screen.getByRole("menuitem", { name: "Move to" });
  const stage = screen.getByRole("menuitem", { name: "Move to stage" });

  await user.hover(project);
  expect(screen.getByRole("menuitem", { name: "Project" })).toBeTruthy();
  await user.hover(stage);
  expect(project.getAttribute("aria-expanded")).toBe("false");
  expect(stage.getAttribute("aria-expanded")).toBe("true");
  expect(screen.getAllByRole("menu")).toHaveLength(2);

  await user.hover(project);
  await user.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Project" }));
  await user.hover(stage);
  expect(document.activeElement).toBe(stage);
  await user.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Doing" }));
  await user.keyboard("{Escape}");
  expect(screen.getAllByRole("menu")).toHaveLength(1);
  expect(document.activeElement).toBe(stage);
  view.unmount();
});

it("dismisses pointer-open submenus one level at a time when focus remains in the root", async () => {
  const user = userEvent.setup();
  const store = createStore();
  const run = vi.fn();
  const view = render(
    <Provider store={store}>
      <button>Origin</button>
      <ContextMenuHost />
    </Provider>,
  );
  const origin = screen.getByRole("button", { name: "Origin" });
  origin.focus();
  act(() =>
    store.set(openContextMenuAtom, {
      key: "mixed-input",
      anchor: origin,
      position: { x: 10, y: 20 },
      entries: [
        { kind: "action", id: "open", label: "Open", onSelect: run },
        {
          kind: "action",
          id: "copy",
          label: "Copy",
          onSelect: run,
          children: [
            {
              kind: "action",
              id: "copy-as",
              label: "Copy as",
              onSelect: run,
              children: [{ kind: "action", id: "path", label: "Absolute path", onSelect: run }],
            },
          ],
        },
      ],
    }),
  );
  const rootItem = screen.getByRole("menuitem", { name: "Open" });
  expect(document.activeElement).toBe(rootItem);
  await user.hover(screen.getByRole("menuitem", { name: "Copy" }));
  await user.hover(screen.getByRole("menuitem", { name: "Copy as" }));
  expect(screen.getAllByRole("menu")).toHaveLength(3);
  expect(document.activeElement).toBe(rootItem);
  await user.keyboard("{Escape}");
  expect(screen.getAllByRole("menu")).toHaveLength(2);
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Copy as" }));
  await user.keyboard("{Escape}");
  expect(screen.getAllByRole("menu")).toHaveLength(1);
  expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Copy" }));
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(origin);
  expect(run).not.toHaveBeenCalled();
  view.unmount();
});
