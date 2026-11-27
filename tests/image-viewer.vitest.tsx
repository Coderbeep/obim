// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fileCommands = vi.hoisted(() => ({
  exportWorkspaceFileCopy: vi.fn(),
  openInDefaultApp: vi.fn(),
  revealInSystemFileManager: vi.fn(),
}));
const imageClipboard = vi.hoisted(() => ({ copyRenderedImage: vi.fn() }));

vi.mock("../src/renderer/src/features/files/workspaceFileService", () => fileCommands);
vi.mock("../src/renderer/src/features/files/imageClipboard", () => imageClipboard);

import { ImageViewer } from "../src/renderer/src/features/files/ImageViewer";
import { clampZoom, computeFitScale, wheelZoomFactor } from "../src/renderer/src/features/files/imageViewerZoom";
import { createWorkspaceItemViews } from "../src/renderer/src/app/workspaceItemViews";
import { notificationsAtom } from "../src/renderer/src/store/NotificationsStore";
import type { FileItem } from "../src/shared/file-item";
import { createFileWorkspaceItem, WORKSPACE_ITEM_KINDS } from "../src/shared/workspace";

let resizeObserverCallback: ResizeObserverCallback | null = null;

const file: Extract<FileItem, { isDirectory: false }> = {
  id: "/notes/assets/map.png",
  filename: "map.png",
  relativePath: "assets/map.png",
  path: "/notes/assets/map.png",
  isDirectory: false,
  mimeType: "image/png",
};

const renderFullViewer = (width = 1600, height = 900) => {
  render(<ImageViewer file={file} modalOnly />);
  const image = screen.getByRole("img", { name: "map.png" });
  Object.defineProperties(image, {
    naturalWidth: { configurable: true, value: width },
    naturalHeight: { configurable: true, value: height },
  });
  fireEvent.load(image);
  return screen.getByLabelText(/Image canvas/);
};

beforeEach(() => {
  resizeObserverCallback = null;
  fileCommands.exportWorkspaceFileCopy.mockResolvedValue({ status: "cancelled" });
  fileCommands.openInDefaultApp.mockResolvedValue({ success: true });
  fileCommands.revealInSystemFileManager.mockResolvedValue({ success: true });
  imageClipboard.copyRenderedImage.mockResolvedValue({ success: true });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        resizeObserverCallback = callback;
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ImageViewer", () => {
  it("exposes Fit, Actual size, and a custom zoom without a selected preset", async () => {
    const user = userEvent.setup();
    renderFullViewer();
    const fit = screen.getByRole("button", { name: "Fit" });
    const actual = screen.getByRole("button", { name: "Actual size" });
    expect(fit.getAttribute("aria-pressed")).toBe("true");
    expect(actual.getAttribute("aria-pressed")).toBe("false");
    await user.click(actual);
    expect(fit.getAttribute("aria-pressed")).toBe("false");
    expect(actual.getAttribute("aria-pressed")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(fit.getAttribute("aria-pressed")).toBe("false");
    expect(actual.getAttribute("aria-pressed")).toBe("false");
    await user.click(fit);
    expect(fit.getAttribute("aria-pressed")).toBe("true");
  });
  it.each(["pane", "full viewer", "remote viewer"])("copies image pixels from the %s right-click actions", async (view) => {
    const user = userEvent.setup();
    const shownFile = view === "remote viewer"
      ? { ...file, path: "https://example.com/map.png", relativePath: "https://example.com/map.png" }
      : file;
    render(<ImageViewer file={shownFile} modalOnly={view !== "pane"} />);
    const image = screen.getByRole("img", { name: "map.png" });
    Object.defineProperties(image, {
      complete: { configurable: true, value: true },
      naturalWidth: { configurable: true, value: 1600 },
      naturalHeight: { configurable: true, value: 900 },
    });
    fireEvent.load(image);

    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 });
    fireEvent(image, event);
    expect(event.defaultPrevented).toBe(true);
    const actions = await screen.findByRole("dialog", { name: "Image actions" });
    await user.click(within(actions).getByRole("button", { name: "Copy image" }));

    await waitFor(() => expect(imageClipboard.copyRenderedImage).toHaveBeenCalledWith(image));
    expect(screen.queryByRole("dialog", { name: "Image actions" })).toBeNull();
    if (view !== "pane") expect(screen.getByRole("dialog", { name: "Preview map.png" })).toBeTruthy();
    else expect(screen.queryByRole("dialog", { name: "Preview map.png" })).toBeNull();
  });

  it("disables copying an unloaded image and local file actions for a remote image", async () => {
    const remote = { ...file, path: "https://example.com/map.png", relativePath: "https://example.com/map.png" };
    render(<ImageViewer file={remote} modalOnly />);
    fireEvent.contextMenu(screen.getByRole("img"));
    const actions = within(await screen.findByRole("dialog", { name: "Image actions" }));

    for (const name of ["Copy image", "Reveal", "Save a copy"])
      expect((actions.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    expect((actions.getByRole("button", { name: "Open externally" }) as HTMLButtonElement).disabled).toBe(false);
    expect(imageClipboard.copyRenderedImage).not.toHaveBeenCalled();
  });

  it("dismisses image actions with Escape and restores canvas focus without closing the viewer", async () => {
    const user = userEvent.setup();
    const canvas = renderFullViewer();
    canvas.focus();
    fireEvent.contextMenu(canvas);
    const actions = await screen.findByRole("dialog", { name: "Image actions" });
    await waitFor(() => expect(actions.contains(document.activeElement)).toBe(true));
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Image actions" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(canvas));
    expect(screen.getByRole("dialog", { name: "Preview map.png" })).toBeTruthy();
  });

  it.each(["failure result", "rejection"])("reports clipboard %s", async (failure) => {
    const user = userEvent.setup();
    if (failure === "failure result")
      imageClipboard.copyRenderedImage.mockResolvedValueOnce({ success: false, error: "Clipboard denied" });
    else imageClipboard.copyRenderedImage.mockRejectedValueOnce(new Error("Clipboard denied"));
    const store = createStore();
    render(<Provider store={store}><ImageViewer file={file} modalOnly /></Provider>);
    const image = screen.getByRole("img");
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1600 } });
    fireEvent.contextMenu(image);
    await user.click(within(await screen.findByRole("dialog", { name: "Image actions" })).getByRole("button", { name: "Copy image" }));

    await waitFor(() => expect(store.get(notificationsAtom).at(-1)?.message).toBe("Clipboard denied"));
    expect(store.get(notificationsAtom).at(-1)?.title).toBe("Could not copy image");
  });

  it("reuses the local file actions from the right-click popup", async () => {
    const user = userEvent.setup();
    renderFullViewer();
    for (const [name, command] of [
      ["Reveal", fileCommands.revealInSystemFileManager],
      ["Open externally", fileCommands.openInDefaultApp],
      ["Save a copy", fileCommands.exportWorkspaceFileCopy],
    ] as const) {
      fireEvent.contextMenu(screen.getByRole("img"));
      const actions = within(await screen.findByRole("dialog", { name: "Image actions" }));
      await user.click(actions.getByRole("button", { name }));
      await waitFor(() => expect(command).toHaveBeenCalledWith(file.path));
      expect(screen.queryByRole("dialog", { name: "Image actions" })).toBeNull();
    }
  });

  it("opens a remote image directly in the full viewer and disables local file actions", () => {
    const remote = { ...file, path: "https://example.com/map.png", relativePath: "https://example.com/map.png" };
    render(<ImageViewer file={remote} modalOnly />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("img").getAttribute("src")).toBe(remote.relativePath);
    expect((screen.getByRole("button", { name: "Save a copy" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Reveal" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("110%")).toBeTruthy();
  });
  it("uses a keyboard-discoverable preview and exposes fit, actual-size, and zoom controls", async () => {
    const user = userEvent.setup();
    render(<ImageViewer file={file} />);

    const preview = screen.getByRole("button", { name: "Open full image viewer for map.png" });
    expect(screen.getByRole("status").textContent).toContain("Loading image");
    const previewImage = screen.getByRole("img", { name: "map.png" });
    Object.defineProperties(previewImage, {
      naturalWidth: { configurable: true, value: 1600 },
      naturalHeight: { configurable: true, value: 900 },
    });
    fireEvent.load(previewImage);
    expect(screen.getByText("1600 × 900")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open full image viewer" })).toBeNull();

    await user.click(preview);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Fit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Actual size" })).toBeTruthy();
    expect(screen.getByText("100%")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(screen.getByText("110%")).toBeTruthy();
    fireEvent.keyDown(screen.getByLabelText(/Image canvas/), { key: "-" });
    expect(screen.getByText("100%")).toBeTruthy();
  });

  it("owns pane overflow so the preview reaches the full pane width", () => {
    const views = createWorkspaceItemViews({
      openWorkspaceItem: vi.fn(),
      openLinkedFile: vi.fn(),
      resolveWorkspaceItem: vi.fn(),
    });

    expect(views[WORKSPACE_ITEM_KINDS.file].managesOwnOverflow?.(createFileWorkspaceItem(file))).toBe(true);
    const pdfFile = {
      ...file,
      id: "/notes/documents/report.pdf",
      filename: "report.pdf",
      relativePath: "documents/report.pdf",
      path: "/notes/documents/report.pdf",
      mimeType: "application/pdf",
    };
    const pdfItem = createFileWorkspaceItem(pdfFile);
    expect(views[WORKSPACE_ITEM_KINDS.file].managesOwnOverflow?.(pdfItem)).toBe(true);

    const renderPdfTab = (tabId: string) => {
      const suspense = views[WORKSPACE_ITEM_KINDS.file].render(pdfItem, "pane-1", tabId) as ReactElement<{
        children: ReactElement<{ tabId?: string }>;
      }>;
      return suspense.props.children;
    };
    const firstTab = renderPdfTab("pdf-tab-1");
    expect(firstTab.props.tabId).toBe("pdf-tab-1");
    expect(firstTab.key).not.toBeNull();
    expect(renderPdfTab("pdf-tab-1").key).toBe(firstTab.key);
    expect(renderPdfTab("pdf-tab-2").key).not.toBe(firstTab.key);
  });

  it("shows load failures with a retry action", () => {
    render(<ImageViewer file={file} />);
    fireEvent.error(screen.getByRole("img", { name: "map.png" }));

    expect(screen.getByRole("alert").textContent).toContain("Image could not be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByRole("status").textContent).toContain("Loading image");
  });

  it("reports failed native actions and confirms successful exports", async () => {
    const store = createStore();
    fileCommands.revealInSystemFileManager.mockResolvedValue({ success: false, error: "Permission denied" });
    fileCommands.exportWorkspaceFileCopy.mockResolvedValue({ status: "exported", path: "/tmp/map.png" });
    render(
      <Provider store={store}>
        <ImageViewer file={file} />
      </Provider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show image in file manager" }));
    await waitFor(() => expect(store.get(notificationsAtom).at(-1)?.title).toBe("Could not show image"));
    expect(store.get(notificationsAtom).at(-1)?.message).toBe("Permission denied");

    fireEvent.click(screen.getByRole("button", { name: "Save a copy" }));
    await waitFor(() => expect(store.get(notificationsAtom).at(-1)?.title).toBe("Image copy saved"));
    expect(store.get(notificationsAtom).at(-1)?.message).toBe("/tmp/map.png");
  });

  it("zooms smoothly with trackpad-sized wheel deltas", () => {
    const viewport = renderFullViewer();

    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -4 });
    expect(screen.getByText("101%")).toBeTruthy();

    for (let index = 0; index < 4; index += 1) {
      fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -4 });
    }
    expect(screen.getByText("105%")).toBeTruthy();
  });

  it("keeps a mouse wheel notch near ten percent and prevents the default", () => {
    const viewport = renderFullViewer();
    const event = new WheelEvent("wheel", { ctrlKey: true, deltaY: -100, bubbles: true, cancelable: true });

    act(() => {
      viewport.dispatchEvent(event);
    });

    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByText("110%")).toBeTruthy();
  });

  it("ignores wheel gestures without Ctrl or Cmd", () => {
    const viewport = renderFullViewer();

    fireEvent.wheel(viewport, { deltaY: -100 });
    expect(screen.getByText("100%")).toBeTruthy();

    fireEvent.wheel(viewport, { metaKey: true, deltaY: -40 });
    expect(screen.getByText("110%")).toBeTruthy();
  });

  it("starts wheel zoom from the displayed fit scale", () => {
    const viewport = renderFullViewer();
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 800 },
      clientHeight: { configurable: true, value: 450 },
    });

    act(() => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });
    expect(screen.getByText("50%")).toBeTruthy();

    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -40 });
    expect(screen.getByText("55%")).toBeTruthy();
  });

  it("uses the fit scale as the base after returning to Fit", () => {
    const viewport = renderFullViewer();

    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -40 });
    expect(screen.getByText("110%")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Fit" }));
    expect(screen.getByText("100%")).toBeTruthy();

    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -40 });
    expect(screen.getByText("110%")).toBeTruthy();
  });

  it.each(["wheel", "button", "keyboard"])("does not enlarge an image fitted below 10% when zooming out with %s", (input) => {
    const viewport = renderFullViewer(16000, 9000);
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 800 },
      clientHeight: { configurable: true, value: 450 },
    });
    act(() => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });
    expect(screen.getByText("5%")).toBeTruthy();

    if (input === "wheel") fireEvent.wheel(viewport, { ctrlKey: true, deltaY: 40 });
    else if (input === "button") fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    else fireEvent.keyDown(viewport, { key: "-" });

    expect(screen.getByText("5%")).toBeTruthy();
    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -40 });
    expect(screen.getByText("6%")).toBeTruthy();
    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: 40 });
    expect(screen.getByText("5%")).toBeTruthy();

    Object.defineProperty(viewport, "clientWidth", { configurable: true, value: 1600 });
    Object.defineProperty(viewport, "clientHeight", { configurable: true, value: 900 });
    act(() => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });
    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: 40 });
    expect(screen.getByText("5%")).toBeTruthy();
  });

  it("keeps the point under the cursor fixed while zooming", () => {
    const viewport = renderFullViewer();
    fireEvent.click(screen.getByRole("button", { name: "Actual size" }));

    const image = screen.getByRole("img", { name: "map.png" });
    Object.defineProperty(image, "getBoundingClientRect", {
      configurable: true,
      value: () => {
        const width = Number.parseFloat(image.style.width) || 1600;
        const height = Number.parseFloat(image.style.height) || 900;
        return new DOMRect(-viewport.scrollLeft, -viewport.scrollTop, width, height);
      },
    });
    viewport.scrollLeft = 200;
    viewport.scrollTop = 100;

    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -40, clientX: 400, clientY: 200 });

    expect(screen.getByText("110%")).toBeTruthy();
    expect(viewport.scrollLeft).toBeCloseTo(260);
    expect(viewport.scrollTop).toBeCloseTo(130);
  });

  it("anchors the first zoom out of Fit on the cursor", () => {
    const viewport = renderFullViewer();
    Object.defineProperties(viewport, {
      clientWidth: { configurable: true, value: 800 },
      clientHeight: { configurable: true, value: 450 },
    });
    act(() => {
      resizeObserverCallback?.([], {} as ResizeObserver);
    });
    expect(screen.getByText("50%")).toBeTruthy();

    vi.spyOn(HTMLImageElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLImageElement) {
      const scaled = this.classList.contains("image-viewer-image-scaled");
      const width = scaled ? Number.parseFloat(this.style.width) : 800;
      const height = scaled ? Number.parseFloat(this.style.height) : 450;
      return new DOMRect(-viewport.scrollLeft, -viewport.scrollTop, width, height);
    });

    fireEvent.wheel(viewport, { ctrlKey: true, deltaY: -40, clientX: 400, clientY: 225 });

    expect(screen.getByText("55%")).toBeTruthy();
    expect(viewport.scrollLeft).toBeCloseTo(40);
    expect(viewport.scrollTop).toBeCloseTo(22.5);
  });
});

describe("imageViewerZoom", () => {
  it("maps wheel deltas to bounded proportional steps", () => {
    expect(wheelZoomFactor(-40, 0, 700)).toBeCloseTo(1.1);
    expect(wheelZoomFactor(-100, 0, 700)).toBeCloseTo(1.1);
    expect(wheelZoomFactor(40, 0, 700)).toBeCloseTo(1 / 1.1);
    expect(wheelZoomFactor(-4, 0, 700)).toBeCloseTo(1.1 ** 0.1);
    expect(wheelZoomFactor(0, 0, 700)).toBe(1);
  });

  it("normalizes line and page delta modes", () => {
    expect(wheelZoomFactor(-3, 1, 700)).toBeCloseTo(1.1);
    expect(wheelZoomFactor(-1, 2, 700)).toBeCloseTo(1.1);
  });

  it("computes the displayed fit scale without upscaling", () => {
    expect(computeFitScale(1600, 900, 800, 450)).toBe(0.5);
    expect(computeFitScale(100, 100, 800, 450)).toBe(1);
    expect(computeFitScale(1600, 900, 0, 450)).toBe(1);
  });

  it("clamps zoom to the supported range", () => {
    expect(clampZoom(0.01)).toBe(0.1);
    expect(clampZoom(20)).toBe(8);
    expect(clampZoom(Number.NaN)).toBe(0.1);
  });
});
