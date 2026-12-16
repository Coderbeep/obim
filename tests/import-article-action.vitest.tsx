// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  open: vi.fn(async () => true),
  importFiles: vi.fn(),
  download: vi.fn(),
  openExternal: vi.fn(),
  workspace: "/notes",
}));

vi.mock("@renderer/features/files/useFileOpen", () => ({ useFileOpen: () => ({ open: mocks.open }) }));
vi.mock("@renderer/features/files/workspaceFileService", () => ({ importExternalFiles: mocks.importFiles }));

import { ImportArticleAction } from "../src/renderer/src/features/actions/ImportArticleAction";
import { NotificationHost } from "../src/renderer/src/features/notifications/NotificationHost";
import { notificationsAtom } from "../src/renderer/src/store/NotificationsStore";
import { reloadRevisionAtom } from "../src/renderer/src/store/fileExplorerStore";
import { beginWorkspaceTransition, workspaceTransitionAtom } from "../src/renderer/src/store/workspaceTransitionStore";
import type { FileItem } from "../src/shared/file-item";

const importedPdf: FileItem = {
  id: "/notes/article.pdf",
  path: "/notes/article.pdf",
  filename: "article.pdf",
  relativePath: "article.pdf",
  isDirectory: false,
  mimeType: "application/pdf",
};

beforeEach(() => {
  mocks.workspace = "/notes";
  mocks.download.mockReset();
  mocks.importFiles.mockReset();
  mocks.openExternal.mockReset().mockResolvedValue({ success: true });
  mocks.open.mockClear();
  window.config = { getMainDirectoryPathSync: () => mocks.workspace } as typeof window.config;
  window.api = {
    importPdfArticle: mocks.download,
    openExternalLink: mocks.openExternal,
  } as unknown as typeof window.api;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setup = () => {
  const store = createStore();
  const close = vi.fn();
  const view = render(
    <Provider store={store}>
      <ImportArticleAction onClose={close} />
    </Provider>,
  );
  const input = screen.getByRole("textbox", { name: "DOI or arXiv article to download" });
  fireEvent.change(input, { target: { value: "10.1000/example" } });
  return { store, close, input, ...view };
};

const showRecovery = async () => {
  mocks.download.mockResolvedValueOnce({
    success: false,
    error: "No direct PDF is available.",
    landingPage: "https://doi.org/10.1000/example",
  });
  const result = setup();
  fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
  await screen.findByRole("region", { name: "Article download recovery" });
  return result;
};

describe("article import recovery", () => {
  it.each(["switched", "returned", "cancelled", "dismissed"])("ignores a stale download (%s)", async (event) => {
    const pending = Promise.withResolvers<void>();
    mocks.download.mockImplementationOnce(async () => {
      await pending.promise;
      return { success: true, file: importedPdf };
    });
    const { store, close, unmount } = setup();
    const revision = store.get(reloadRevisionAtom);
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(mocks.download).toHaveBeenCalledOnce();
    if (event === "dismissed") unmount();
    else if (event === "switched") mocks.workspace = "/other";
    else if (event === "cancelled") {
      beginWorkspaceTransition(store, "Switch workspace");
      store.get(workspaceTransitionAtom)!.cancel();
    } else {
      for (const root of ["/other", "/notes"]) {
        const lease = beginWorkspaceTransition(store, "Switch workspace")!;
        lease.commit();
        mocks.workspace = root;
        lease.release();
      }
    }
    await act(async () => pending.resolve());
    expect(store.get(reloadRevisionAtom)).toBe(revision);
    expect(store.get(notificationsAtom)).toEqual([]);
    expect(close).not.toHaveBeenCalled();
    if (event === "cancelled") {
      mocks.download.mockResolvedValueOnce({ success: true, file: importedPdf });
      fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
      await waitFor(() => expect(close).toHaveBeenCalledOnce());
      expect(store.get(reloadRevisionAtom)).toBe(revision + 1);
    }
  });

  it("drops the previous workspace's partial local copy and its error", async () => {
    const pending = Promise.withResolvers<void>();
    mocks.importFiles.mockImplementationOnce(async () => {
      await pending.promise;
      return { importedPaths: [importedPdf.path], errors: ["Another PDF failed"] };
    });
    const { store, close } = setup();
    const revision = store.get(reloadRevisionAtom);
    fireEvent.change(screen.getByLabelText("Choose PDF files"), {
      target: { files: [new File(["%PDF"], "article.pdf")] },
    });
    expect(mocks.importFiles).toHaveBeenCalledOnce();
    mocks.workspace = "/other";
    await act(async () => pending.resolve());
    expect(store.get(notificationsAtom)).toEqual([]);
    expect(store.get(reloadRevisionAtom)).toBe(revision);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps late lookup failures and manual recovery out of the next workspace", async () => {
    const pending = Promise.withResolvers<void>();
    mocks.download.mockImplementationOnce(async () => {
      await pending.promise;
      return { success: false, error: "No PDF", landingPage: "https://doi.org/10.1000/example" };
    });
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    mocks.workspace = "/other";
    await act(async () => pending.resolve());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("region", { name: "Article download recovery" })).toBeNull();
  });

  it("keeps the reference and manual recovery together when automatic download is unavailable", async () => {
    const { close, input, store } = await showRecovery();
    expect(close).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe("10.1000/example");
    expect(screen.getByRole("alert").textContent).toContain("No direct PDF");
    expect(screen.getByRole("button", { name: "Retry download" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose downloaded PDF" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Open article page" }));
    await waitFor(() => expect(mocks.openExternal).toHaveBeenCalledWith("https://doi.org/10.1000/example"));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Open article page" }) as HTMLButtonElement).disabled).toBe(false),
    );
    expect(close).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe("10.1000/example");
    expect(store.get(notificationsAtom)).toHaveLength(0);
  });

  it("keeps recovery available after browser-open failure and allows retry", async () => {
    const { close } = await showRecovery();
    mocks.openExternal.mockResolvedValueOnce({ success: false, error: "Browser unavailable" });
    fireEvent.click(screen.getByRole("button", { name: "Open article page" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Browser unavailable"));
    expect(close).not.toHaveBeenCalled();
    mocks.download.mockResolvedValueOnce({ success: true, file: importedPdf });
    fireEvent.click(screen.getByRole("button", { name: "Retry download" }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(mocks.download).toHaveBeenNthCalledWith(2, "10.1000/example");
  });

  it("imports a manually downloaded file at the collision-resolved path and offers to open it after dismissal", async () => {
    const { close, store, unmount } = await showRecovery();
    mocks.importFiles.mockResolvedValueOnce({ importedPaths: ["/notes/article (1).pdf"], errors: [] });
    const file = new File(["%PDF"], "article.pdf", { type: "application/pdf" });
    const chooser = screen.getByLabelText("Choose PDF files");
    const chooserClick = vi.spyOn(chooser, "click");
    fireEvent.click(screen.getByRole("button", { name: "Choose downloaded PDF" }));
    expect(chooserClick).toHaveBeenCalledOnce();
    fireEvent.change(chooser, { target: { files: [file] } });
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(mocks.importFiles).toHaveBeenCalledWith([file], "/notes");
    const action = store.get(notificationsAtom)[0].action;
    expect(action?.label).toBe("Open PDF");
    unmount();
    await act(async () => {
      await action?.onClick();
    });
    expect(mocks.open).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/notes/article (1).pdf",
        filename: "article (1).pdf",
        relativePath: "article (1).pdf",
      }),
      { openInNewTab: true, focusEditor: true },
    );
  });

  it("retains context when local selection is cancelled or import fails", async () => {
    const { close, input } = await showRecovery();
    fireEvent.change(screen.getByLabelText("Choose PDF files"), { target: { files: [] } });
    expect(mocks.importFiles).not.toHaveBeenCalled();
    mocks.importFiles.mockResolvedValueOnce({ importedPaths: [], errors: ["Could not copy PDF"] });
    fireEvent.change(screen.getByLabelText("Choose PDF files"), {
      target: { files: [new File(["%PDF"], "article.pdf")] },
    });
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Could not copy PDF"));
    expect(close).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toBe("10.1000/example");
    expect(
      within(screen.getByRole("region", { name: "Article download recovery" })).getByRole("button", {
        name: "Choose downloaded PDF",
      }),
    ).toBeTruthy();
  });

  it("clears an old article's recovery actions when the reference changes", async () => {
    const { input } = await showRecovery();
    fireEvent.change(input, { target: { value: "10.1000/another" } });
    expect(screen.queryByRole("region", { name: "Article download recovery" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("button", { name: "Download PDF" })).toBeTruthy();
  });

  it("keeps the Open PDF action available while a partial-import error is being resolved", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mocks.importFiles.mockResolvedValueOnce({
      importedPaths: ["/notes/article (1).pdf"],
      errors: ["Second PDF could not be copied"],
    });
    const store = createStore();
    const HostedImport = () => {
      const [opened, setOpened] = useState(true);
      return (
        <Provider store={store}>
          {opened ? <ImportArticleAction onClose={() => setOpened(false)} /> : null}
          <NotificationHost />
        </Provider>
      );
    };
    render(<HostedImport />);
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Choose PDF files"), {
        target: { files: [new File(["%PDF"], "article.pdf")] },
      });
    });
    expect(screen.getByRole("alert").textContent).toContain("Second PDF could not be copied");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(store.get(notificationsAtom)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    const openAction = screen.getByRole("button", { name: "Open PDF" });
    await act(async () => {
      fireEvent.click(openAction);
    });
    expect(mocks.open).toHaveBeenCalledWith(expect.objectContaining({ path: "/notes/article (1).pdf" }), {
      openInNewTab: true,
      focusEditor: true,
    });
  });

  it("offers the downloaded file without opening it until requested, and guards workspace changes", async () => {
    mocks.download.mockResolvedValueOnce({ success: true, file: importedPdf });
    const { store, close } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(mocks.open).not.toHaveBeenCalled();
    const action = store.get(notificationsAtom)[0].action;
    expect(action?.label).toBe("Open PDF");
    mocks.workspace = "/other";
    await act(async () => {
      await action?.onClick();
    });
    expect(mocks.open).not.toHaveBeenCalled();
    expect(store.get(notificationsAtom).at(-1)?.title).toBe("PDF belongs to another workspace");
  });
});
