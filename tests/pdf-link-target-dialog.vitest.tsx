import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PdfLinkTargetDialog } from "../src/renderer/src/features/files/PdfLinkTargetDialog";
import { pdfLinkTargetRequestAtom } from "../src/renderer/src/store/pdfLinkTargetStore";
import { normalizeMarkdownTarget } from "@obim/editor/extensions/shared/OverlayMarkdown";
import { resolveWorkspaceLinkStatus } from "../src/renderer/src/features/files/workspaceFileResolver";

vi.mock("../src/renderer/src/features/files/workspaceFileService", () => ({
  readTextFile: vi.fn(),
  saveFile: vi.fn(),
}));
afterEach(cleanup);
describe("ambiguous PDF destination feedback", () => {
  it("opens only the chosen PDF and leaves source repair as a separate action", async () => {
    const store = createStore();
    const open = vi.fn().mockResolvedValue(true);
    store.set(pdfLinkTargetRequestAtom, {
      destination: "My%20Paper.pdf#page=2&selection=0,0,0,4",
      sourcePath: "/w/n.md",
      candidates: ["My Paper.pdf", "My%20Paper.pdf"],
      open,
    });
    render(
      <Provider store={store}>
        <PdfLinkTargetDialog />
      </Provider>,
    );
    expect(screen.getByRole("button", { name: "Repair this link" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "My%20Paper.pdf" }));
    fireEvent.click(screen.getByRole("button", { name: "Open PDF" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith("My%2520Paper.pdf#page=2&selection=0,0,0,4"));
    await waitFor(() => expect(store.get(pdfLinkTargetRequestAtom)).toBe(null));
  });
  it("uses the same entity-decoded current fragment and rejects obsolete destinations", () => {
    const target = normalizeMarkdownTarget("w/Paper.pdf#page=1&amp;annotation=123R");
    expect(target).toBe("w/Paper.pdf#page=1&annotation=123R");
    const files = ["Paper.pdf", "w/Paper.pdf"].map((relativePath) => ({
      id: relativePath,
      filename: relativePath,
      relativePath,
      path: `/w/${relativePath}`,
      mimeType: "application/pdf",
      isDirectory: false as const,
    }));
    expect(resolveWorkspaceLinkStatus(target, "markdown", files)).toEqual({ status: "resolved" });
    expect(resolveWorkspaceLinkStatus("/w/Paper.pdf#page=1&obim-scope=workspace", "markdown", files)).toEqual({
      status: "missing",
    });
  });
});

it("an older asynchronous choice never closes a newer chooser", async () => {
  const store = createStore();
  let finish!: (value: boolean) => void;
  const previous = {
    destination: "Paper.pdf#page=1",
    candidates: ["A/Paper.pdf", "B/Paper.pdf"],
    open: vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve))),
  };
  store.set(pdfLinkTargetRequestAtom, previous);
  render(
    <Provider store={store}>
      <PdfLinkTargetDialog />
    </Provider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open PDF" }));
  const next = { destination: "Other.pdf#page=1", candidates: ["A/Other.pdf", "B/Other.pdf"], open: vi.fn() };
  store.set(pdfLinkTargetRequestAtom, next);
  finish(true);
  await waitFor(() => expect(screen.getByRole("radio", { name: "A/Other.pdf" })).toBeTruthy());
  expect(store.get(pdfLinkTargetRequestAtom)).toBe(next);
  store.set(pdfLinkTargetRequestAtom, { ...next, candidates: ["B/Other.pdf", "C/Other.pdf"] });
  await waitFor(() =>
    expect(screen.getByRole("radio", { name: "B/Other.pdf" }).getAttribute("aria-checked")).toBe("true"),
  );
  expect((screen.getByRole("button", { name: "Open PDF" }) as HTMLButtonElement).disabled).toBe(false);
});

it("retains a pending choice through Escape and allows recovery after failure", async () => {
  const user = userEvent.setup();
  const store = createStore();
  let finish!: (value: boolean) => void;
  const request = {
    destination: "Paper.pdf",
    candidates: ["A/Paper.pdf", "B/Paper.pdf"],
    open: vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    ),
  };
  store.set(pdfLinkTargetRequestAtom, request);
  render(
    <Provider store={store}>
      <PdfLinkTargetDialog />
    </Provider>,
  );
  await user.click(screen.getByRole("radio", { name: "B/Paper.pdf" }));
  await user.click(screen.getByRole("button", { name: "Open PDF" }));
  expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(true);
  await user.keyboard("{Escape}");
  expect(store.get(pdfLinkTargetRequestAtom)).toBe(request);
  await act(async () => finish(false));
  expect(screen.getByRole("alert").textContent).toContain("could not be opened");
  expect(screen.getByRole("radio", { name: "B/Paper.pdf" }).getAttribute("aria-checked")).toBe("true");
  await user.keyboard("{Escape}");
  expect(store.get(pdfLinkTargetRequestAtom)).toBeNull();
});
