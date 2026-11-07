import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({ openPath: vi.fn(), openExternal: vi.fn() }));
vi.mock("electron", () => ({ shell }));
import { openExternalUrl } from "../src/main/external-links";

beforeEach(() => {
  vi.resetAllMocks();
  shell.openPath.mockResolvedValue("");
  shell.openExternal.mockResolvedValue(undefined);
});

it("opens an outside file with decoded spaces, Unicode, hash, and literal percent in its default app", async () => {
  const filePath = path.resolve("..", "outside", "Zażółć 100%20 #notes.ts");
  await openExternalUrl(pathToFileURL(filePath).href);
  expect(shell.openPath).toHaveBeenCalledExactlyOnceWith(filePath);
  expect(shell.openExternal).not.toHaveBeenCalled();
});

it("accepts localhost file URLs and literal spaces", async () => {
  const filePath = path.resolve("..", "outside", "My notes.md");
  await openExternalUrl(pathToFileURL(filePath).href.replace("file:///", "file://localhost/").replace("%20", " "));
  expect(shell.openPath).toHaveBeenCalledExactlyOnceWith(filePath);
});

it.each([
  "file://remote-server/share/note.md",
  "file:relative.md",
  "file:///bad%escape.md",
  "file:///bad%2Fname.md",
  "file:///bad%00name.md",
  "file://user:password@localhost/note.md",
  "javascript:alert(1)",
  "data:text/html,hello",
])("rejects invalid, nonlocal, or unsupported destinations: %s", async (url) => {
  await expect(openExternalUrl(url)).rejects.toThrow();
  expect(shell.openPath).not.toHaveBeenCalled();
  expect(shell.openExternal).not.toHaveBeenCalled();
});

it.each(["File does not exist", "Permission denied", "No application can open this file"])(
  "propagates OS opening failures: %s",
  async (error) => {
    shell.openPath.mockResolvedValue(error);
    await expect(openExternalUrl(pathToFileURL(path.resolve("..", "outside", "note.md")).href)).rejects.toThrow(error);
    expect(shell.openExternal).not.toHaveBeenCalled();
  },
);

it("propagates rejected OS opening requests", async () => {
  shell.openPath.mockRejectedValue(new Error("OS unavailable"));
  await expect(openExternalUrl("file:///outside/note.md")).rejects.toThrow("OS unavailable");
});

it.each([
  ["www.example.com", "https://www.example.com/"],
  ["https://example.com/page", "https://example.com/page"],
  ["mailto:person@example.com", "mailto:person@example.com"],
  ["tel:+123456", "tel:+123456"],
])("preserves external URL opening: %s", async (input, expected) => {
  await openExternalUrl(input);
  expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith(expected, { activate: true });
  expect(shell.openPath).not.toHaveBeenCalled();
});
