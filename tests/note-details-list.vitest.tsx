import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getFrontmatterStringList, parseFrontmatter } from "../src/shared/frontmatter";
import {
  cleanupNoteDetailsTestHarness,
  renderNoteDetails,
  setupNoteDetailsTestHarness,
} from "./note-details-test-harness";

const openList = async (otherNote = "") => {
  const user = userEvent.setup();
  const onSourceChange = vi.fn<(source: string) => void>();
  const initialSource = "---\ntags: [one, two]\nauthor: Ada\n---\nBody";
  renderNoteDetails({
    initialSource,
    onSourceChange,
    buffers: { "/workspace/other.md": { savedText: "", editorText: otherNote } },
  });
  await user.click(screen.getByRole("button", { name: "Show note details" }));
  const tags = () =>
    getFrontmatterStringList(parseFrontmatter(onSourceChange.mock.lastCall?.[0] ?? initialSource), "tags");
  const addInput = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Add tags item" });
  return { addInput, onSourceChange, tags, user };
};

describe("Note Details lists", () => {
  beforeEach(setupNoteDetailsTestHarness);
  afterEach(cleanupNoteDetailsTestHarness);

  it.each(["caretPositionFromPoint", "caretRangeFromPoint"])(
    "starts at the clicked character using %s",
    async (api) => {
      const { user, tags } = await openList();
      const button = screen.getByRole("button", { name: "Edit one" });
      const position =
        api === "caretPositionFromPoint"
          ? { offsetNode: button.firstChild, offset: 1 }
          : { startContainer: button.firstChild, startOffset: 1 };
      const original = Object.getOwnPropertyDescriptor(document, api);
      const locate = vi.fn(() => position);
      Object.defineProperty(document, api, { configurable: true, value: locate });
      try {
        fireEvent.click(button, { detail: 1, clientX: 36, clientY: 72 });
      } finally {
        if (original) Object.defineProperty(document, api, original);
        else Reflect.deleteProperty(document, api);
      }

      expect(locate).toHaveBeenCalledWith(36, 72);
      const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Edit tags item one" });
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 1]);
      await user.keyboard("X");
      input.setSelectionRange(0, 0);
      fireEvent.click(input);
      await user.keyboard("Y{Enter}");
      expect(tags()).toEqual(["YoXne", "two"]);
    },
  );

  it("selects the whole tag for replacement when opened with the keyboard", async () => {
    const { user, tags } = await openList();
    screen.getByRole("button", { name: "Edit two" }).focus();
    await user.keyboard("{Enter}new{Enter}");
    expect(tags()).toEqual(["one", "new"]);
  });

  it("leaves modified arrow keys with the text input at the beginning of a draft", async () => {
    const { user, addInput } = await openList();
    const input = addInput();
    await user.type(input, "draft");
    input.setSelectionRange(0, 0);
    for (const modifier of ["shiftKey", "altKey", "metaKey", "ctrlKey"]) {
      expect(fireEvent.keyDown(input, { key: "ArrowLeft", [modifier]: true })).toBe(true);
      expect(document.activeElement).toBe(input);
    }
  });

  it("commits an edited item on blur without taking focus back from the next field", async () => {
    const { user, tags } = await openList();
    await user.click(screen.getByRole("button", { name: "Edit one" }));
    const edit = screen.getByRole("combobox", { name: "Edit tags item one" });
    await user.clear(edit);
    await user.type(edit, "changed");
    const author = screen.getByRole("combobox", { name: "Edit author value" });
    await user.click(author);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    expect(tags()).toEqual(["changed", "two"]);
    expect(document.activeElement).toBe(author);
  });

  it("returns to the unsubmitted add draft after editing an existing item", async () => {
    const { user, tags, addInput } = await openList();
    await user.type(addInput(), "pending");
    await user.click(screen.getByRole("button", { name: "Edit two" }));
    const edit = screen.getByRole("combobox", { name: "Edit tags item two" });
    expect(document.activeElement).toBe(edit);
    await user.clear(edit);
    await user.keyboard("new name{Enter}");

    expect(tags()).toEqual(["one", "new name"]);
    expect(document.activeElement).toBe(addInput());
    expect(addInput().value).toBe("pending");
    await user.keyboard("{Enter}another{Enter}");
    expect(tags()).toEqual(["one", "new name", "pending", "another"]);
  });

  it("allows another entry immediately after picking a suggestion and follows Tab out of the list", async () => {
    const { user, addInput, tags } = await openList("---\ntags: [research, writing]\n---\n");
    await user.click(addInput());
    await user.click(await screen.findByRole("option", { name: "writing" }));
    expect(document.activeElement).toBe(addInput());
    expect(await screen.findByRole("option", { name: "research" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "writing" })).toBeNull();
    await user.keyboard("plans{Enter}{Tab}");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    expect(tags()).toEqual(["one", "two", "writing", "plans"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open author field menu" }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("accepts a new tag even if a longer suggestion matches", async () => {
    const { user, addInput, tags } = await openList("---\ntags: [article]\n---\n");
    await user.type(addInput(), "art");
    await screen.findByRole("option", { name: "article" });
    await user.keyboard("{Enter}");
    expect(tags()).toEqual(["one", "two", "art"]);
    expect(document.activeElement).toBe(addInput());
  });

  it.each(["one", "TWO", ""])("keeps keyboard focus for an ignored edit to %j", async (draft) => {
    const { user, addInput, onSourceChange } = await openList();
    await user.click(screen.getByRole("button", { name: "Edit one" }));
    await user.clear(screen.getByRole("combobox", { name: "Edit tags item one" }));
    await user.keyboard(`${draft}{Enter}`);

    expect(onSourceChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(addInput());
  });

  it("lets composition own Backspace and keeps the text draft when navigating and removing items", async () => {
    const { user, addInput, tags, onSourceChange } = await openList();
    await user.click(addInput());
    fireEvent.keyDown(addInput(), { key: "Backspace", isComposing: true });
    expect(onSourceChange).not.toHaveBeenCalled();

    await user.keyboard("pending{Home}{ArrowLeft}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove two" }));
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove one" }));
    await user.keyboard("{Delete}");
    expect(tags()).toEqual(["two"]);
    expect(document.activeElement).toBe(addInput());
    expect(addInput().value).toBe("pending");
  });
});
