import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceIndex } from "../src/main/workspace-index";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { isVisibleAtom } from "../src/renderer/src/store/SearchWindowStore";
import SearchWindow from "../src/renderer/src/features/search/SearchWindow";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { afterEach, expect, it, vi } from "vitest";
import type { PropsWithChildren } from "react";
import { useSearchTaskStatuses } from "../src/renderer/src/features/search/useSearchTaskStatuses";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import {
  createBufferedWorkspaceIndexFile,
  type WorkspaceTextSearchRequest,
  type WorkspacePropertyQuery,
} from "../src/shared/workspace-index";

vi.mock("@renderer/features/files/useFileOpen", () => ({ useFileOpen: () => ({ open: vi.fn() }) }));
afterEach(cleanup);

it("reads paginated metadata and lets unsaved notes override saved completion", async () => {
  const path = "/notes/Task.md";
  const file = createBufferedWorkspaceIndexFile(path, "/notes");
  window.config = { getMainDirectoryPathSync: () => "/notes" } as Window["config"];
  const query = vi.fn(async ({ key }: { key: string }) => [
    { file, values: [{ type: "string", value: key === "type" ? "task" : "done" }] },
  ]);
  window.api = { queryWorkspaceProperty: query } as unknown as Window["api"];
  const store = createStore();
  const wrapper = ({ children }: PropsWithChildren) => <Provider store={store}>{children}</Provider>;
  const { result } = renderHook(() => useSearchTaskStatuses(true), { wrapper });
  await waitFor(() => expect(result.current.statuses.get(path)).toBe("done"));
  act(() =>
    store.set(fileBuffersByPathAtom, {
      [path]: { editorText: "---\ntype: task\ntask-status: open\n---\n", savedText: "" },
    }),
  );
  expect(result.current.statuses.get(path)).toBe("open");
  act(() => store.set(fileBuffersByPathAtom, { [path]: { editorText: "An ordinary note", savedText: "" } }));
  expect(result.current.statuses.has(path)).toBe(false);
  expect(query).toHaveBeenCalledTimes(2);
});

it("filters filename and saved content matches by the same live completion state", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "obim-live-search-"));
  const index = new WorkspaceIndex(":memory:", workspace);
  const closed = "---\ntype: task\ntask-status: done\n---\nneedle";
  const open = closed.replace("done", "open");
  const task = createBufferedWorkspaceIndexFile(join(workspace, "Paper.md").replaceAll("\\", "/"), workspace);
  try {
    await writeFile(task.path, closed);
    await index.sync();
    window.config = { getMainDirectoryPathSync: () => workspace } as Window["config"];
    window.api = {
      queryWorkspaceProperty: async (request: WorkspacePropertyQuery) => index.queryProperty(request),
      searchWorkspaceText: async ({
        query,
        limit,
        hideCompletedTasks,
        bufferedTaskCompletion,
      }: WorkspaceTextSearchRequest) => index.searchText(query, limit, hideCompletedTasks, bufferedTaskCompletion),
    } as unknown as Window["api"];
    const store = createStore();
    store.set(fileTreeAtom, [task]);
    store.set(isVisibleAtom, true);
    store.set(fileBuffersByPathAtom, { [task.path]: { savedText: closed, editorText: open + " draftonly" } });
    render(
      <Provider store={store}>
        <SearchWindow />
      </Provider>,
    );
    const input = screen.getByRole("combobox");
    const toggle = screen.getByRole("button", { name: "Hide completed tasks" });
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false));
    fireEvent.click(toggle);
    fireEvent.change(input, { target: { value: "paper" } });
    await screen.findByText("1 result");
    fireEvent.change(input, { target: { value: "needle" } });
    await screen.findByText("Contents");
    fireEvent.change(input, { target: { value: "draftonly" } });
    await screen.findByText("0 results");

    await writeFile(task.path, open);
    await index.refreshPath(task.path);
    act(() => store.set(fileBuffersByPathAtom, { [task.path]: { savedText: open, editorText: closed } }));
    for (const value of ["paper", "needle"]) {
      fireEvent.change(input, { target: { value } });
      await screen.findByText("0 results");
    }
    fireEvent.click(toggle);
    await screen.findByText("Contents");
    expect(screen.getByText("Completed")).toBeTruthy();
  } finally {
    index.close();
    await rm(workspace, { recursive: true, force: true });
  }
});
