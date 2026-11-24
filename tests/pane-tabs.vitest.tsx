// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
const openFile = vi.hoisted(() => vi.fn(async () => true));
vi.mock("../src/renderer/src/features/files/fileActions", () => ({
  useFileOpen: () => ({ open: openFile }),
}));

import { PaneTabs } from "../src/renderer/src/features/workspace/PaneTabs";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { contextMenuRequestAtom } from "../src/renderer/src/store/contextMenuStore";
import type { WorkspacePaneState } from "../src/renderer/src/store/editorPaneStore";
import { createEditorTab } from "../src/renderer/src/store/editorTabStore";
import {
  createCalendarWorkspaceItem,
  createFileWorkspaceItem,
  createTaskBoardWorkspaceItem,
  isFileWorkspaceItem,
} from "../src/shared/workspace";
import type { FileItem } from "../src/shared/file-item";

const note = (name: string): Extract<FileItem, { isDirectory: false }> => ({
  id: `/notes/${name}.md`,
  filename: `${name}.md`,
  relativePath: `${name}.md`,
  path: `/notes/${name}.md`,
  isDirectory: false,
  mimeType: "text/markdown",
});

const files = [note("Alpha"), note("Beta"), note("Gamma")];
const items = files.map(createFileWorkspaceItem);
const tabsById = Object.fromEntries(
  items.map((item, index) => [`tab-${index + 1}`, createEditorTab(`tab-${index + 1}`, item.key)]),
);
const pane: WorkspacePaneState = {
  id: "pane-1",
  tabs: Object.keys(tabsById),
  activeTabId: "tab-1",
  size: 1,
};
const secondPane: WorkspacePaneState = {
  id: "pane-2",
  tabs: [],
  activeTabId: null,
  size: 1,
};

const setup = (paneFiles = files, tree: FileItem[] = [], lastTabInOtherPane = false) => {
  const store = createStore();
  store.set(fileTreeAtom, tree);
  const setupItems = paneFiles.map(createFileWorkspaceItem);
  const setupTabs = Object.fromEntries(
    setupItems.map((item, index) => [`tab-${index + 1}`, createEditorTab(`tab-${index + 1}`, item.key)]),
  );
  const tabIds = Object.keys(setupTabs);
  const setupPane = { ...pane, tabs: lastTabInOtherPane ? tabIds.slice(0, -1) : tabIds };
  const otherPane = lastTabInOtherPane
    ? { ...secondPane, tabs: tabIds.slice(-1), activeTabId: tabIds.at(-1)! }
    : secondPane;
  const actions = {
    activateTab: vi.fn(),
    closeTab: vi.fn(),
    closeOtherTabs: vi.fn(),
    movePane: vi.fn(() => true),
    moveTab: vi.fn(),
    moveTabToNewPane: vi.fn(() => true),
    reopenLastClosedTab: vi.fn(),
  };
  render(
    <Provider store={store}>
      <PaneTabs
        {...actions}
        canReopenClosedTab
        isActive
        onPaneDragOver={vi.fn()}
        onPaneDrop={vi.fn()}
        onTabDragStart={vi.fn()}
        openWorkspaceItemsByKey={Object.fromEntries(setupItems.map((item) => [item.key, item]))}
        pane={setupPane}
        panes={[setupPane, otherPane]}
        resolveWorkspaceItem={(key, openItems) => openItems[key] ?? null}
        tabsById={setupTabs}
        views={{
          file: {
            render: () => null,
            getTitle: (item) => (isFileWorkspaceItem(item) ? item.file.filename : item.key),
          },
        }}
      />
    </Provider>,
  );
  return { actions, store };
};

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  openFile.mockClear();
});

describe("PaneTabs accessibility and overflow", () => {
  it("leaves Arrow, Home, and End keys unhandled by workspace tabs", () => {
    const { actions } = setup();
    const alpha = screen.getByRole("tab", { name: "Alpha.md" });
    alpha.focus();
    for (const key of ["ArrowLeft", "ArrowRight", "Home", "End"]) {
      expect(fireEvent.keyDown(alpha, { key })).toBe(true);
      expect(document.activeElement).toBe(alpha);
    }
    expect(actions.activateTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Beta.md" }));
    expect(actions.activateTab).toHaveBeenCalledWith("pane-1", "tab-2");
  });

  it("provides an all-tabs list and common close actions", async () => {
    const user = userEvent.setup();
    const { actions } = setup();

    const overflow = screen.getByRole("button", {
      name: "Show all tabs and tab actions",
    });
    await user.click(overflow);
    expect(screen.getByRole("menuitem", { name: /Alpha.md/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Beta.md" })).toBeTruthy();
    await user.click(screen.getByRole("menuitem", { name: "Close other tabs" }));
    expect(actions.closeOtherTabs).toHaveBeenCalledWith("pane-1", "tab-1");
  });

  it("keeps the active document visible when its pane is resized", () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    let notifyResize: ResizeObserverCallback = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          notifyResize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    const reveal = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    setup();
    const alpha = screen.getByRole("tab", { name: "Alpha.md" }).closest(".pane-tab");
    const row = alpha!.parentElement;
    expect(observe).toHaveBeenCalledWith(row);
    reveal.mockClear();

    notifyResize([], {} as ResizeObserver);
    expect(reveal.mock.contexts).toEqual([alpha]);
    expect(reveal).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
    });

    cleanup();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("disambiguates matching filenames in tab tooltips and the all-tabs list", async () => {
    const user = userEvent.setup();
    const matchingFiles = ["Research", "Planning"].map((folder) => ({
      ...note("Overview"),
      id: `/notes/${folder}/Overview.md`,
      path: `/notes/${folder}/Overview.md`,
      relativePath: `${folder}/Overview.md`,
    }));
    const { actions } = setup(matchingFiles);
    const research = screen.getByRole("tab", {
      name: "Overview.md — Research/Overview.md",
    });
    expect(research.title).toContain("Research/Overview.md");
    expect(research.querySelector(".pane-tab-title")?.textContent).toBe("Overview.md");

    await user.click(screen.getByRole("button", { name: "Show all tabs and tab actions" }));
    expect(
      screen.getByRole("menuitem", {
        name: "Overview.md Research/Overview.md",
      }),
    ).toBeTruthy();
    await user.click(
      screen.getByRole("menuitem", {
        name: "Overview.md Planning/Overview.md",
      }),
    );
    expect(actions.activateTab).toHaveBeenCalledWith("pane-1", "tab-2");
  });

  it("keeps the tab context menu focused on an icon-bearing close action", () => {
    const { store, actions } = setup();
    fireEvent.contextMenu(screen.getByRole("tab", { name: "Beta.md" }).closest(".pane-tab")!);
    const entries = store.get(contextMenuRequestAtom)?.entries ?? [];
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "action",
      id: "close-tab",
      label: "Close tab",
    });
    if (entries[0].kind === "action") {
      expect(entries[0].icon).toBeTruthy();
      entries[0].onSelect();
    }
    expect(actions.closeTab).toHaveBeenCalledWith("pane-1", "tab-2");
  });

  it("pins app tabs as icons before document tabs", () => {
    const store = createStore();
    const taskBoard = createTaskBoardWorkspaceItem();
    const calendar = { ...createCalendarWorkspaceItem(), file: files[2] };
    store.set(fileBuffersByPathAtom, {
      [calendar.file.path]: { savedText: "saved", editorText: "draft" },
    });
    const appItems = [items[0], taskBoard, items[1], calendar];
    const appTabs = Object.fromEntries(
      appItems.map((item, index) => [`app-tab-${index}`, createEditorTab(`app-tab-${index}`, item.key)]),
    );
    const appPane: WorkspacePaneState = {
      id: "pane-apps",
      tabs: Object.keys(appTabs),
      activeTabId: "app-tab-1",
      size: 1,
    };
    const AppIcon = ({ size }: { size?: number }) => <svg data-size={size} />;
    const closeTab = vi.fn();

    const { container } = render(
      <Provider store={store}>
        <PaneTabs
          activateTab={vi.fn()}
          canReopenClosedTab={false}
          closeOtherTabs={vi.fn()}
          closeTab={closeTab}
          isActive
          movePane={vi.fn(() => true)}
          moveTab={vi.fn()}
          moveTabToNewPane={vi.fn(() => true)}
          onPaneDragOver={vi.fn()}
          onPaneDrop={vi.fn()}
          onTabDragStart={vi.fn()}
          openWorkspaceItemsByKey={Object.fromEntries(appItems.map((item) => [item.key, item]))}
          pane={appPane}
          panes={[appPane]}
          reopenLastClosedTab={vi.fn()}
          resolveWorkspaceItem={(key, openItems) => openItems[key] ?? null}
          tabsById={appTabs}
          views={{
            file: {
              render: () => null,
              getTitle: (item) => (isFileWorkspaceItem(item) ? item.file.filename : item.key),
            },
            [taskBoard.kind]: {
              render: () => null,
              getTabIcon: () => AppIcon,
              getTitle: () => "Task Board",
            },
            [calendar.kind]: {
              render: () => null,
              getTabIcon: () => AppIcon,
              getTitle: () => "Calendar",
            },
          }}
        />
      </Provider>,
    );

    const pinned = container.querySelector(".pane-tabs-apps");
    const documentRow = container.querySelector(".pane-tabs-row");
    expect(pinned?.nextElementSibling).toBe(documentRow);
    expect([...pinned!.querySelectorAll("[role='tab']")].map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Task Board",
      "Calendar",
    ]);
    expect(pinned?.querySelectorAll(".pane-tab-title")).toHaveLength(0);
    expect([...documentRow!.querySelectorAll("[role='tab']")].map((tab) => tab.getAttribute("aria-label"))).toEqual([
      "Alpha.md",
      "Beta.md",
    ]);

    const calendarTab = screen.getByRole("tab", { name: "Calendar" });
    expect(calendarTab.title).toBe("Calendar");
    expect(calendarTab.querySelector(".pane-tab-save-indicator")).toBeNull();
    act(() =>
      store.set(fileSaveStatesByPathAtom, {
        [calendar.file.path]: { phase: "saving" },
      }),
    );
    expect(calendarTab.title).toBe("Calendar");
    expect(calendarTab.getAttribute("aria-label")).toBe("Calendar");
    expect(calendarTab.querySelector(".pane-tab-save-indicator")).toBeNull();
    act(() =>
      store.set(fileSaveStatesByPathAtom, {
        [calendar.file.path]: { phase: "error", message: "Disk full" },
      }),
    );
    expect(screen.getByRole("tab", { name: "Calendar" }).title).toBe("Calendar");
    expect(calendarTab.querySelector(".pane-tab-save-indicator")).toBeNull();

    const taskBoardTab = screen.getByRole("tab", { name: "Task Board" });
    vi.spyOn(taskBoardTab.closest<HTMLElement>(".pane-tab")!, "getBoundingClientRect").mockReturnValue({
      bottom: 31,
      height: 31,
      left: 0,
      right: 34,
      top: 0,
      width: 34,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.mouseUp(taskBoardTab, { button: 1, clientX: 17, clientY: 15 });
    expect(closeTab).toHaveBeenCalledWith("pane-apps", "app-tab-1");
    expect(documentRow?.classList.contains("pane-tabs-row-freeze")).toBe(false);
  });
});

const pdf = {
  ...note("Paper"),
  id: "/notes/Paper.pdf",
  path: "/notes/Paper.pdf",
  relativePath: "Paper.pdf",
  filename: "Paper.pdf",
  mimeType: "application/pdf",
};
const pdfNote = {
  ...note("Summary"),
  id: "/notes/Paper.pdf.notes/Summary.md",
  path: "/notes/Paper.pdf.notes/Summary.md",
  relativePath: "Paper.pdf.notes/Summary.md",
};
const pdfTree: FileItem[] = [
  pdf,
  {
    id: "/notes/Paper.pdf.notes",
    path: "/notes/Paper.pdf.notes",
    relativePath: "Paper.pdf.notes",
    filename: "Paper.pdf.notes",
    isDirectory: true,
    mimeType: null,
    children: [pdfNote],
  },
];

describe("PDF note tab identification", () => {
  it("focuses a parent PDF already open in another pane", () => {
    const { actions } = setup([pdfNote, pdf], pdfTree, true);
    act(() => screen.getByRole("tab", { name: /note in Paper.pdf/ }).focus());
    fireEvent.click(screen.getByRole("button", { name: "Open parent PDF Paper.pdf" }));
    expect(actions.activateTab).toHaveBeenCalledWith("pane-2", "tab-2");
    expect(openFile).not.toHaveBeenCalled();
  });

  it("dismisses after leaving and cancels a pending preview when dragging", () => {
    vi.useFakeTimers();
    setup([pdfNote], pdfTree);
    const tab = screen.getByRole("tab", { name: /note in Paper.pdf/ }).closest(".pane-tab")!;
    fireEvent.mouseEnter(tab);
    fireEvent.dragStart(tab);
    act(() => vi.advanceTimersByTime(300));
    expect(screen.queryByRole("button", { name: "Open parent PDF Paper.pdf" })).toBeNull();
    fireEvent.mouseEnter(tab);
    act(() => vi.advanceTimersByTime(50));
    fireEvent.mouseLeave(tab);
    act(() => vi.advanceTimersByTime(60));
    expect(screen.queryByRole("button", { name: "Open parent PDF Paper.pdf" })).toBeNull();
  });

  it("shows the parent on hover without activating the note and keeps it reachable", () => {
    vi.useFakeTimers();
    const { actions } = setup([pdfNote, pdf], pdfTree);
    const tab = screen.getByRole("tab", {
      name: "Summary.md, note in Paper.pdf",
    });
    expect(tab.querySelector(".pane-tab-pdf-badge")?.textContent).toBe("PDF");
    fireEvent.mouseEnter(tab.closest(".pane-tab")!);
    act(() => vi.advanceTimersByTime(49));
    expect(screen.queryByRole("button", { name: "Open parent PDF Paper.pdf" })).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    const parent = screen.getByRole("button", {
      name: "Open parent PDF Paper.pdf",
    });
    expect(tab.closest(".pane-tab")?.contains(parent)).toBe(false);
    expect(document.body.contains(parent)).toBe(true);
    expect(parent.closest(".pane-tab-pdf-preview")?.getAttribute("data-expanded")).toBe("true");
    expect(actions.activateTab).not.toHaveBeenCalled();
    fireEvent.mouseLeave(tab.closest(".pane-tab")!);
    fireEvent.mouseEnter(parent);
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole("button", { name: "Open parent PDF Paper.pdf" })).toBeTruthy();
    fireEvent.click(parent);
    expect(actions.activateTab).toHaveBeenCalledWith("pane-1", "tab-2");
    expect(openFile).not.toHaveBeenCalled();
  });

  it("reveals on keyboard focus, dismisses on Escape and opens a closed PDF in a new tab", () => {
    setup([pdfNote], pdfTree);
    const tab = screen.getByRole("tab", { name: /note in Paper.pdf/ });
    act(() => tab.focus());
    expect(document.activeElement).toBe(tab);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Open parent PDF Paper.pdf" })).toBeNull();
    fireEvent.focus(tab);
    fireEvent.click(screen.getByRole("button", { name: "Open parent PDF Paper.pdf" }));
    expect(openFile).toHaveBeenCalledWith(pdf, {
      paneId: "pane-1",
      openInNewTab: true,
    });
  });

  it("closes the parent preview before opening the tab context menu", () => {
    setup([pdfNote], pdfTree);
    const tab = screen.getByRole("tab", { name: /note in Paper.pdf/ });
    act(() => tab.focus());
    expect(screen.getByRole("button", { name: "Open parent PDF Paper.pdf" })).toBeTruthy();
    fireEvent.contextMenu(tab);
    expect(screen.queryByRole("button", { name: "Open parent PDF Paper.pdf" })).toBeNull();
  });

  it("does not infer ownership for missing PDFs or similarly named sibling folders", () => {
    const sibling = {
      ...pdfNote,
      path: "/notes/Paper.pdf.notes-other/Summary.md",
    };
    const { store } = setup([pdfNote, sibling], pdfTree);
    expect(screen.getAllByRole("tab").filter((tab) => tab.querySelector(".pane-tab-pdf-badge"))).toHaveLength(1);
    act(() => store.set(fileTreeAtom, pdfTree.slice(1)));
    expect(document.querySelector(".pane-tab-pdf-badge")).toBeNull();
  });

  it("identifies nested descendants using the closest validated PDF group", () => {
    const innerPdf = {
      ...pdf,
      path: "/notes/Paper.pdf.notes/Inner.pdf",
      filename: "Inner.pdf",
    };
    const nestedNote = {
      ...pdfNote,
      path: "/notes/Paper.pdf.notes/Inner.pdf.notes/deep/Summary.md",
    };
    const nested: FileItem[] = [
      pdf,
      {
        ...pdfTree[1],
        isDirectory: true,
        mimeType: null,
        children: [
          innerPdf,
          {
            ...pdfTree[1],
            isDirectory: true,
            mimeType: null,
            path: innerPdf.path + ".notes",
            children: [nestedNote],
          },
        ],
      },
    ];
    setup([nestedNote], nested);
    expect(screen.getByRole("tab", { name: "Summary.md, note in Inner.pdf" })).toBeTruthy();
  });
});
