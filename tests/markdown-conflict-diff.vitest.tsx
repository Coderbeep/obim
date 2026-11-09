import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import MarkdownConflictDiff from "../src/renderer/src/features/files/MarkdownConflictDiff";

// JSDOM does not implement constructable stylesheets; Electron does.
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(CSSStyleSheet.prototype, "replaceSync", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove("dark");
});

it("compares Markdown source safely, highlights changed words and follows the application theme", async () => {
  const before = "---\ndue: 2026-11-18\n---\n# My **draft**\n<script>window.injected = true</script>\n";
  const after = before.replace("2026-11-18", "2026-11-19").replace("draft", "agent edit");
  const { container, rerender } = render(
    <MarkdownConflictDiff path="/notes/task.md" editorText={before} diskText={after} />,
  );
  expect(screen.getByRole("region", { name: "Markdown source comparison" })).toBeTruthy();
  const root = () => container.querySelector("diffs-container")?.shadowRoot;
  await waitFor(() => expect(root()?.textContent).toContain("agent edit"));
  expect(root()?.textContent).toContain("My **draft**");
  expect(root()?.textContent).toContain("2026-11-18");
  expect(root()?.textContent).toContain("2026-11-19");
  expect(root()?.querySelector("script")).toBeNull();
  expect(root()?.querySelector("[data-line-type='change-deletion']")).toBeTruthy();
  expect(root()?.querySelector("[data-line-type='change-addition']")).toBeTruthy();
  await waitFor(() => expect(root()?.querySelector("[data-line] span[style]")).toBeTruthy());
  act(() => document.documentElement.classList.add("dark"));
  await waitFor(() => expect(root()?.textContent).toContain("color-scheme: dark"));
  rerender(
    <MarkdownConflictDiff path="/notes/task.md" editorText={before + "My continued typing\n"} diskText={after} />,
  );
  await waitFor(() => expect(root()?.textContent).toContain("My continued typing"));
});
