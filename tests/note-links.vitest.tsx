import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
const { jump, openFile } = vi.hoisted(() => ({ jump: vi.fn(), openFile: vi.fn() }));
vi.mock("../src/renderer/src/features/editor/inspector/activeEditor", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  focusActiveEditorLine: jump,
}));
vi.mock("../src/renderer/src/features/files/useFileOpen", () => ({
  useFileOpen: () => ({ openLinkedFile: openFile }),
}));
import { NoteLinks } from "../src/renderer/src/features/editor/inspector/NoteLinks";
const originalApi = window.api;
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.api = originalApi;
});
const links = [
  { kind: "external" as const, text: "Example", destination: "https://example.com/page?private=token", line: 8 },
];
it("makes no preview request on mount, note rerender, or document jump", async () => {
  const getWebsitePreview = vi.fn().mockResolvedValue(null);
  window.api = { ...originalApi, getWebsitePreview };
  const { rerender, container } = render(<NoteLinks sourcePath="/notes/a.md" links={links} />);
  rerender(<NoteLinks sourcePath="/notes/a.md" links={[...links]} />);
  fireEvent.click(screen.getByText("Example"));
  await Promise.resolve();
  expect(getWebsitePreview).not.toHaveBeenCalled();
  expect(container.querySelector("img")).toBeNull();
  expect(jump).toHaveBeenCalledWith(8);
});
it("loads a preview only on its own button and never puts remote image URLs in the renderer", async () => {
  const openExternalLink = vi.fn().mockResolvedValue({ success: true });
  const getWebsitePreview = vi
    .fn()
    .mockResolvedValue({ imageDataUrl: "data:image/png;base64,aGVsbG8=", url: links[0].destination });
  window.api = {
    ...originalApi,
    openExternalLink,
    getWebsitePreview,
    cancelWebsitePreview: vi.fn().mockResolvedValue(undefined),
  };
  const { container } = render(<NoteLinks sourcePath="/notes/a.md" links={links} />);
  fireEvent.click(screen.getByRole("button", { name: "Load preview for Example" }));
  expect(getWebsitePreview).toHaveBeenCalledWith(links[0].destination, {
    userInitiated: true,
    requestId: expect.any(String),
  });
  await waitFor(() =>
    expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,aGVsbG8="),
  );
  expect(openExternalLink).not.toHaveBeenCalled();
  expect(jump).not.toHaveBeenCalled();
  fireEvent.error(container.querySelector("img")!);
  expect(container.querySelector("img")).toBeNull();
  expect(getWebsitePreview).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Open Example" }));
  expect(openExternalLink).toHaveBeenCalledWith(links[0].destination);
});
it("cancels pending requests when the note leaves and ignores their late result", async () => {
  let resolve!: (value: { imageDataUrl: string; url: string }) => void;
  const getWebsitePreview = vi.fn().mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const cancelWebsitePreview = vi.fn().mockResolvedValue(undefined);
  window.api = { ...originalApi, getWebsitePreview, cancelWebsitePreview };
  const { unmount } = render(<NoteLinks sourcePath="/notes/a.md" links={links} />);
  fireEvent.click(screen.getByRole("button", { name: "Load preview for Example" }));
  unmount();
  expect(cancelWebsitePreview).toHaveBeenCalledWith(getWebsitePreview.mock.calls[0][1].requestId);
  resolve({ imageDataUrl: "data:image/png;base64,aGVsbG8=", url: links[0].destination });
  await Promise.resolve();
});
it("reports an unavailable section when the active pane has no editor", () => {
  render(
    <NoteLinks
      sourcePath="/notes/a.md"
      links={[{ kind: "internal", text: "Intro", destination: "#intro", line: 2 }]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Intro" }));
  expect(screen.getByRole("alert").textContent).toBe("Section not found in this note.");
  expect(openFile).not.toHaveBeenCalled();
});
it("opens relative note links using the source note path", () => {
  render(
    <NoteLinks
      sourcePath="/notes/folder/a.md"
      links={[{ kind: "note", text: "Other", destination: "./b.md", line: 3 }]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Other" }));
  expect(openFile).toHaveBeenCalledWith("./b.md", "/notes/folder/a.md");
  expect(jump).not.toHaveBeenCalled();
});

it.each(["file:///outside/My%20Note.md", "FILE:///outside/code.ts"])(
  "opens local file URLs externally without a workspace lookup or website preview: %s",
  async (destination) => {
    const openExternalLink = vi.fn().mockResolvedValue({ success: true });
    const getWebsitePreview = vi.fn();
    window.api = { ...originalApi, openExternalLink, getWebsitePreview };
    render(<NoteLinks sourcePath="/notes/a.md" links={[{ kind: "external", text: "File", destination, line: 3 }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Open File" }));
    await waitFor(() => expect(openExternalLink).toHaveBeenCalledExactlyOnceWith(destination));
    expect(openFile).not.toHaveBeenCalled();
    expect(getWebsitePreview).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /preview/ })).toBeNull();
  },
);

it("shows local file opening errors from the operating system", async () => {
  window.api = {
    ...originalApi,
    openExternalLink: vi.fn().mockResolvedValue({ success: false, error: "File does not exist" }),
  };
  render(
    <NoteLinks
      sourcePath="/notes/a.md"
      links={[{ kind: "external", text: "Missing", destination: "file:///outside/missing.md", line: 3 }]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open Missing" }));
  expect((await screen.findByRole("alert")).textContent).toBe("File does not exist");
  expect(openFile).not.toHaveBeenCalled();
});
