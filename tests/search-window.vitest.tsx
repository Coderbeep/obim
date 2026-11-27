import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const search = vi.hoisted(() => ({
  onQueryChange: vi.fn(),
  statuses: new Map<string, "open" | "done" | "cancelled">(),
}));
vi.mock("@renderer/features/search/useSearchTaskStatuses", () => ({
  useSearchTaskStatuses: () => ({ statuses: search.statuses, error: null, loading: false }),
}));

vi.mock("@renderer/features/files/fileActions", () => ({
  useFileOpen: () => ({ open: vi.fn() }),
}));

vi.mock("@renderer/features/search/useFileSearch", () => ({
  useFileSearch: () => ({
    isSearching: false,
    matchesByPath: new Map(),
    onQueryChange: search.onQueryChange,
    searchError: null,
  }),
}));

import SearchWindow from "../src/renderer/src/features/search/SearchWindow";
import { recentFilesAtom } from "../src/renderer/src/store/fileExplorerStore";
import { isVisibleAtom } from "../src/renderer/src/store/SearchWindowStore";

beforeEach(() => {
  search.statuses.clear();
  Object.defineProperty(window, "config", {
    configurable: true,
    value: { isMacOS: true },
  });
});

afterEach(() => {
  cleanup();
  search.onQueryChange.mockClear();
});

it("cycles from the query and then permits keyboard access to toolbar controls", async () => {
  const user = userEvent.setup();
  const store = createStore();
  store.set(isVisibleAtom, true);
  render(
    <Provider store={store}>
      <SearchWindow />
    </Provider>,
  );
  const input = screen.getByRole("combobox", { name: "Search workspace" });
  await waitFor(() => expect(document.activeElement).toBe(input));
  await user.tab();
  const notes = screen.getByRole("button", { name: "Notes" });
  expect(document.activeElement).toBe(notes);
  expect(notes.getAttribute("aria-pressed")).toBe("true");
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Images" }));
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hide completed tasks" }));
  await user.keyboard(" ");
  expect(screen.getByRole("button", { name: "Hide completed tasks" }).getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(input);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "All" }));
  expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(input);
});

it("labels completed recent notes and hides them only when requested", () => {
  const store = createStore();
  store.set(isVisibleAtom, true);
  store.set(recentFilesAtom, [
    {
      id: "done",
      filename: "Finished",
      relativePath: "Finished.md",
      path: "/notes/Finished.md",
      isDirectory: false,
      mimeType: "text/markdown",
    },
    {
      id: "open",
      filename: "Active",
      relativePath: "Active.md",
      path: "/notes/Active.md",
      isDirectory: false,
      mimeType: "text/markdown",
    },
  ]);
  search.statuses.set("/notes/Finished.md", "done");
  render(
    <Provider store={store}>
      <SearchWindow />
    </Provider>,
  );
  expect(screen.getByText("Completed")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hide completed tasks" }));
  expect(screen.queryByText("Finished")).toBeNull();
  expect(screen.getByText("Active")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Hide completed tasks" }));
  expect(screen.getByText("Finished")).toBeTruthy();
});
