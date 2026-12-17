import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getFrontmatterProperty, getFrontmatterStringList, parseFrontmatter } from "../src/shared/frontmatter";
import {
  cleanupNoteDetailsTestHarness,
  NoteDetailsHarness,
  overrideNoteDetailsApi,
  setWorkspaceFields,
  setupNoteDetailsTestHarness,
} from "./note-details-test-harness";

const latestSource = (onSourceChange: ReturnType<typeof vi.fn>) => onSourceChange.mock.lastCall?.[0] as string;

const openDetails = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Show note details" }));
};

const addNamedField = async (user: ReturnType<typeof userEvent.setup>, key: string) => {
  const input = screen.getByRole("combobox", { name: "New field name" });
  await user.type(input, key);
  await user.keyboard("{Enter}");
};

const openTypeMenu = async (user: ReturnType<typeof userEvent.setup>, key: string) => {
  await user.click(screen.getByRole("button", { name: `Open ${key} field menu` }));
  await user.hover(screen.getByRole("menuitem", { name: "Field type" }));
  await screen.findAllByRole("menuitemradio");
};

describe("Note Details", () => {
  beforeEach(setupNoteDetailsTestHarness);
  afterEach(cleanupNoteDetailsTestHarness);

  it("shows managed properties in source order and leaves type in YAML", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <NoteDetailsHarness initialSource={"---\ntype: task\nstatus: draft\ntags: [one, two]\n---\nBody"} />,
    );

    expect(container.querySelector(".note-details-summary")?.textContent).toContain("2 fields");
    await openDetails(user);

    expect(
      Array.from(
        container.querySelectorAll<HTMLInputElement>(".note-details-property-key-input"),
        ({ value }) => value,
      ),
    ).toEqual(["status", "tags"]);
    expect(screen.queryByDisplayValue("type")).toBeNull();
  });

  it("creates built-ins with their required local type", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource="# Note" onSourceChange={onSourceChange} />);

    await openDetails(user);
    await user.click(screen.getByRole("option", { name: "tags" }));
    expect(onSourceChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Field type: List" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(getFrontmatterStringList(parseFrontmatter(latestSource(onSourceChange)), "tags")).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Add tags item" }));
  });

  it("turns Add details into a stable Hide details toggle for an empty note", async () => {
    const user = userEvent.setup();
    render(<NoteDetailsHarness initialSource="# Note" />);

    const show = screen.getByRole("button", { name: "Show note details" });
    expect(show.textContent).toContain("Add details");
    await user.click(show);

    const hide = screen.getByRole("button", { name: "Hide note details" });
    expect(hide.textContent).toContain("Hide details");
    expect(screen.getByRole("form", { name: "Add note field" })).toBeTruthy();
    await user.click(hide);

    expect(screen.queryByRole("form", { name: "Add note field" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show note details" }).textContent).toContain("Add details");
  });

  it("creates an unknown field as Text even when workspace suggestions fail", async () => {
    overrideNoteDetailsApi({ listWorkspaceFrontmatterFields: vi.fn(async () => Promise.reject(new Error("offline"))) });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource="# Note" onSourceChange={onSourceChange} />);

    await openDetails(user);
    await addNamedField(user, "citation-key");

    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "citation-key")?.value).toEqual({
      kind: "string",
      value: "",
    });
  });

  it("uses an exact unanimous observed type only as a creation hint", async () => {
    setWorkspaceFields({ projects: "list" });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource="# Note" onSourceChange={onSourceChange} />);

    await openDetails(user);
    await user.click(await screen.findByRole("option", { name: "projects" }));
    expect(onSourceChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(getFrontmatterStringList(parseFrontmatter(latestSource(onSourceChange)), "projects")).toEqual([]);
    expect(window.api.saveFile).not.toHaveBeenCalled();
    expect(window.api.upsertFile).not.toHaveBeenCalled();
  });

  it("creates a dismissed workspace suggestion as directly entered Text", async () => {
    setWorkspaceFields({ author: "list" });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource="# Note" onSourceChange={onSourceChange} />);

    await openDetails(user);
    const input = screen.getByRole("combobox", { name: "New field name" });
    await user.type(input, "author");
    await screen.findByRole("option", { name: "author" });
    await user.keyboard("{Escape}{Enter}");

    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "author")?.value).toEqual({
      kind: "string",
      value: "",
    });
  });

  it("falls back to Text for mixed observations of the same exact key", async () => {
    overrideNoteDetailsApi({
      listWorkspaceFrontmatterFields: vi.fn<Window["api"]["listWorkspaceFrontmatterFields"]>(async () => [
        { key: "rating", type: "number", count: 1 },
        { key: "rating", type: "text", count: 2 },
      ]),
    });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource="# Note" onSourceChange={onSourceChange} />);

    await openDetails(user);
    await user.click(await screen.findByRole("option", { name: "rating" }));
    await user.click(screen.getByRole("button", { name: "Add" }));

    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "rating")?.value).toEqual({
      kind: "string",
      value: "",
    });
  });

  it("adds the typed name with the chosen type even when a longer suggestion matches", async () => {
    setWorkspaceFields({ "reference-code": "list" });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource="# Note" onSourceChange={onSourceChange} />);

    await openDetails(user);
    await user.click(screen.getByRole("button", { name: "Field type: Text" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Number" }));
    const name = screen.getByRole("combobox", { name: "New field name" });
    await user.type(name, "reference");
    await screen.findByRole("option", { name: "reference-code" });
    expect(name.getAttribute("aria-activedescendant")).toBeNull();
    await user.keyboard("{Enter}");

    const parsed = parseFrontmatter(latestSource(onSourceChange));
    expect(getFrontmatterProperty(parsed, "reference")?.value).toMatchObject({ kind: "number", value: 0 });
    expect(getFrontmatterProperty(parsed, "reference-code")).toBeUndefined();
    expect(document.activeElement).toBe(screen.getByRole("spinbutton", { name: "Edit reference value" }));
  });

  it("reports invalid new names and returns focus to the disclosure after canceling the first field", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource="# Note" onSourceChange={onSourceChange} />);

    await openDetails(user);
    await user.click(screen.getByRole("button", { name: "Add" }));
    const name = screen.getByRole("combobox", { name: "New field name" });
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(name);
    expect(screen.getByRole("alert").textContent).toBe("Enter a field name.");
    await user.type(name, "type{Enter}");
    expect(screen.getByRole("alert").textContent).toBe("Set “type” directly in the file’s YAML.");
    await user.click(screen.getByRole("button", { name: "Cancel adding field" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show note details" }));
    expect(onSourceChange).not.toHaveBeenCalled();
  });

  it("changes a type only in the current note and ignores workspace observations", async () => {
    setWorkspaceFields({ author: "number" });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource={'---\nauthor: "Ada"\n---\nBody'} onSourceChange={onSourceChange} />);

    await openDetails(user);
    await openTypeMenu(user, "author");
    expect(screen.getByRole("menuitemradio", { name: "Number" }).getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "List" }));
    await waitFor(() => expect(onSourceChange).toHaveBeenCalledTimes(1));

    expect(getFrontmatterStringList(parseFrontmatter(latestSource(onSourceChange)), "author")).toEqual(["Ada"]);
    expect(window.api.saveFile).not.toHaveBeenCalled();
    expect(window.api.upsertFile).not.toHaveBeenCalled();
  });

  it("confirms before discarding a current-note value for a type change", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(
      <NoteDetailsHarness initialSource={"---\nprojects: [one, two]\n---\nBody"} onSourceChange={onSourceChange} />,
    );

    await openDetails(user);
    await openTypeMenu(user, "projects");

    for (const label of ["Date", "Date & time", "Number", "Checkbox", "Text"]) {
      expect(screen.getByRole("menuitemradio", { name: label }).getAttribute("aria-disabled")).toBeNull();
    }

    fireEvent.click(screen.getByRole("menuitemradio", { name: "Checkbox" }));
    expect(screen.getByRole("alertdialog", { name: "Change projects to Checkbox?" })).toBeTruthy();
    expect(screen.getByText(/will discard its current value in this note/i)).toBeTruthy();
    expect(onSourceChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onSourceChange).not.toHaveBeenCalled();

    await openTypeMenu(user, "projects");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Checkbox" }));
    await user.click(screen.getByRole("button", { name: "Change type" }));

    await waitFor(() => expect(onSourceChange).toHaveBeenCalledTimes(1));
    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "projects")?.value).toEqual({
      kind: "boolean",
      value: false,
    });
  });

  it("changes an empty value to any type without confirmation", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource={"---\nprojects: []\n---\nBody"} onSourceChange={onSourceChange} />);

    await openDetails(user);
    await openTypeMenu(user, "projects");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Checkbox" }));

    await waitFor(() => expect(onSourceChange).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "projects")?.value).toEqual({
      kind: "boolean",
      value: false,
    });
  });

  it("renames locally without adopting the observed type of the destination name", async () => {
    setWorkspaceFields({ projects: "list" });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource={'---\nauthor: "Ada"\n---\nBody'} onSourceChange={onSourceChange} />);

    await openDetails(user);
    const keyInput = screen.getByRole("combobox", { name: "Edit author field name" });
    await user.clear(keyInput);
    await user.type(keyInput, "projects");
    await user.click(await screen.findByRole("option", { name: "projects" }));

    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "projects")?.value).toEqual({
      kind: "string",
      value: "Ada",
    });
  });

  it("rejects case-insensitive UI collisions and the reserved type field", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(
      <NoteDetailsHarness
        initialSource={'---\nAuthor: "Ada"\nproject: "Obim"\n---\nBody'}
        onSourceChange={onSourceChange}
      />,
    );

    await openDetails(user);
    const projectKey = screen.getByRole("combobox", { name: "Edit project field name" });
    await user.clear(projectKey);
    await user.type(projectKey, "author{Enter}");
    expect(screen.getByText("Field “author” already exists.")).toBeTruthy();

    await user.clear(projectKey);
    await user.type(projectKey, "type{Enter}");
    expect(screen.getByText("Set “type” directly in the file’s YAML.")).toBeTruthy();
    expect(onSourceChange).not.toHaveBeenCalled();
  });

  it("opens the field menu on the same click that commits a rename and preserves numeric text on conversion", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(
      <NoteDetailsHarness initialSource={'---\ncount-as-text: "42"\n---\nBody'} onSourceChange={onSourceChange} />,
    );

    await openDetails(user);
    const key = screen.getByRole("combobox", { name: "Edit count-as-text field name" });
    await user.clear(key);
    await user.type(key, "count");
    await openTypeMenu(user, "count-as-text");
    expect(screen.getByRole("button", { name: "Open count field menu" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Number" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "count")?.value).toMatchObject({
      kind: "number",
      value: 42,
    });
  });

  it("keeps an invalid date visible for correction and clears its inline error on a successful edit", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource={"---\ndue: 2026-07-14\n---\nBody"} onSourceChange={onSourceChange} />);

    await openDetails(user);
    const date = screen.getByRole<HTMLInputElement>("textbox", { name: "Edit due value" });
    await user.clear(date);
    await user.type(date, "2026-02-30{Enter}");
    await waitFor(() => expect(document.activeElement).toBe(date));
    expect(date.value).toBe("2026-02-30");
    expect(date.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Enter a valid date (YYYY-MM-DD).");
    expect(onSourceChange).not.toHaveBeenCalled();

    await user.clear(date);
    await user.type(date, "2026-02-28{Enter}");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "due")?.value).toMatchObject({
      kind: "date",
      source: "2026-02-28",
    });
  });

  it("keeps an empty number available for correction and restores the saved value on Escape", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource={"---\ncount: 12\n---\nBody"} onSourceChange={onSourceChange} />);
    await openDetails(user);
    const count = screen.getByRole<HTMLInputElement>("spinbutton", { name: "Edit count value" });
    await user.clear(count);
    await user.keyboard("{Enter}");
    expect(count.value).toBe("");
    expect(count.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(document.activeElement).toBe(count);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(count.value).toBe("12");
    expect(onSourceChange).not.toHaveBeenCalled();
  });

  it("edits each managed scalar through its value-native control", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    const { container } = render(
      <NoteDetailsHarness
        initialSource={
          "---\nstatus: draft\ncount: 2\npublished: false\ndue: 2026-07-14\ncreated: 2026-07-14T10:30:00Z\n---\nBody"
        }
        onSourceChange={onSourceChange}
      />,
    );

    await openDetails(user);
    const row = (key: string) => container.querySelector<HTMLElement>(`[data-property-key='${key}']`);

    const status = screen.getByRole("combobox", { name: "Edit status value" });
    await user.clear(status);
    await user.type(status, "false{Enter}");
    expect(document.activeElement).toBe(row("status"));

    const count = screen.getByRole("spinbutton", { name: "Edit count value" });
    await user.clear(count);
    await user.type(count, "3.5{Enter}");

    const published = screen.getByRole("checkbox", { name: "Edit published value" });
    await user.click(published);

    const due = screen.getByRole("textbox", { name: "Edit due value" });
    await user.clear(due);
    await user.type(due, "2026-07-16{Enter}");

    const created = screen.getByLabelText<HTMLInputElement>("Edit created value");
    expect(created.type).toBe("text");
    created.focus();
    fireEvent.change(created, { target: { value: "2026-07-15T11:45:00" } });
    fireEvent.keyDown(created, { key: "Enter" });

    const parsed = parseFrontmatter(latestSource(onSourceChange));
    expect(getFrontmatterProperty(parsed, "status")?.value).toEqual({ kind: "string", value: "false" });
    expect(getFrontmatterProperty(parsed, "count")?.value).toEqual({ kind: "number", source: "3.5", value: 3.5 });
    expect(getFrontmatterProperty(parsed, "published")?.value).toEqual({ kind: "boolean", value: true });
    expect(getFrontmatterProperty(parsed, "due")?.value).toMatchObject({
      kind: "date",
      dateOnly: true,
      source: "2026-07-16",
    });
    expect(getFrontmatterProperty(parsed, "created")?.value).toMatchObject({
      kind: "date",
      dateOnly: false,
      value: "2026-07-15T11:45:00.000Z",
    });
  });

  it("uses the app calendar and time controls for date-time fields", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(
      <NoteDetailsHarness
        initialSource={"---\ncreated: 2026-07-14T10:30:45Z\n---\nBody"}
        onSourceChange={onSourceChange}
      />,
    );

    await openDetails(user);
    await user.click(screen.getByRole("button", { name: "Open created calendar" }));
    expect(document.querySelector(".task-calendar")).toBeTruthy();

    const julyFifteenth = document.querySelector<HTMLButtonElement>('[data-day="2026-07-15"] button');
    expect(julyFifteenth).toBeTruthy();
    await user.click(julyFifteenth!);
    const time = screen.getByRole("textbox", { name: "Edit created time" });
    expect((time as HTMLInputElement).value).toBe("10:30:45");
    fireEvent.change(time, { target: { value: "12:15:30" } });
    expect(onSourceChange).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Apply date and time" }));

    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "created")?.value).toMatchObject({
      kind: "date",
      dateOnly: false,
      value: "2026-07-15T12:15:30.000Z",
    });
  });

  it("restricts task priority to the predefined values", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(
      <NoteDetailsHarness
        initialSource={"---\ntype: task\ntask-priority: high\n---\nBody"}
        onSourceChange={onSourceChange}
      />,
    );

    await openDetails(user);
    const priority = screen.getByRole("combobox", { name: "Edit task-priority value" });
    expect(priority.getAttribute("readonly")).not.toBeNull();
    priority.focus();
    await user.keyboard("custom");
    expect((priority as HTMLInputElement).value).toBe("high");

    await user.click(priority);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "high",
      "medium",
      "low",
    ]);
    await user.click(priority);
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
    await user.click(priority);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "high",
      "medium",
      "low",
    ]);
    expect(screen.queryByRole("option", { name: "custom" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "medium" }));

    expect(getFrontmatterProperty(parseFrontmatter(latestSource(onSourceChange)), "task-priority")?.value).toEqual({
      kind: "string",
      value: "medium",
    });
  });

  it("opens priority from the keyboard, starts on the saved choice and reopens after Escape", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    const { container } = render(
      <NoteDetailsHarness initialSource={"---\ntask-priority: medium\n---\nBody"} onSourceChange={onSourceChange} />,
    );
    await openDetails(user);
    const priority = screen.getByRole("combobox", { name: "Edit task-priority value" });
    priority.focus();
    for (const key of ["{Enter}", " ", "{ArrowDown}"]) {
      await user.keyboard(key);
      const current = await screen.findByRole("option", { name: "medium" });
      expect(priority.getAttribute("aria-activedescendant")).toBe(current.id);
      await user.keyboard("{Escape}");
      expect(priority.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(priority);
    }
    expect(onSourceChange).not.toHaveBeenCalled();
    await user.click(priority);
    await screen.findByRole("option", { name: "low" });
    await user.keyboard("{ArrowDown}{Enter}");
    expect(latestSource(onSourceChange)).toContain("task-priority: low");
    expect(document.activeElement).toBe(container.querySelector("[data-property-key='task-priority']"));
  });

  it("saves literal text unless a suggestion is selected", async () => {
    overrideNoteDetailsApi({
      queryWorkspaceProperty: async () => [
        {
          file: {
            id: "/workspace/other.md",
            path: "/workspace/other.md",
            relativePath: "other.md",
            filename: "other",
            isDirectory: false,
            mimeType: "text/markdown",
          },
          values: [{ type: "string", value: "article" }],
        },
      ],
    });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(<NoteDetailsHarness initialSource={'---\ncategory: ""\n---\nBody'} onSourceChange={onSourceChange} />);
    await openDetails(user);
    const category = screen.getByLabelText("Edit category value");
    await user.type(category, "art");
    await screen.findByRole("option", { name: "article" });
    await user.keyboard("{Enter}");
    expect(latestSource(onSourceChange)).toContain("category: art\n");
    await user.click(category);
    await screen.findByRole("option", { name: "article" });
    await user.keyboard("{ArrowDown}{Enter}");
    expect(latestSource(onSourceChange)).toContain("category: article\n");
  });

  it("retains date and time when a timestamp is edited to midnight", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(
      <NoteDetailsHarness
        initialSource={"---\ncreated: 2026-07-14T10:30:45Z\n---\nBody"}
        onSourceChange={onSourceChange}
      />,
    );
    await openDetails(user);
    const created = screen.getByLabelText("Edit created value");
    await user.clear(created);
    await user.type(created, "2026-07-15T00:00:00{Enter}");
    expect(latestSource(onSourceChange)).toContain("2026-07-15T00:00:00");
    await user.click(screen.getByRole("button", { name: "Open created calendar" }));
    expect(screen.getByLabelText<HTMLInputElement>("Edit created time").value).toBe("00:00:00");
  });

  it("keeps list drafts local until accepted and supports item editing", async () => {
    overrideNoteDetailsApi({
      queryWorkspaceProperty: vi.fn<Window["api"]["queryWorkspaceProperty"]>(async ({ key }) =>
        key === "tags"
          ? [
              {
                file: {
                  id: "/workspace/notes/suggestions.md",
                  path: "/workspace/notes/suggestions.md",
                  relativePath: "notes/suggestions.md",
                  filename: "suggestions",
                  isDirectory: false,
                  mimeType: "text/markdown",
                },
                values: [
                  { type: "string", value: "research" },
                  { type: "string", value: "writing" },
                ],
              },
            ]
          : [],
      ),
    });
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    render(
      <NoteDetailsHarness
        initialSource={'---\ntags: [one]\nauthors: ["Ada Lovelace"]\n---\nBody'}
        onSourceChange={onSourceChange}
      />,
    );

    await openDetails(user);
    const tags = screen.getByRole("combobox", { name: "Add tags item" });
    const authors = screen.getByRole("combobox", { name: "Add authors item" });

    await user.type(tags, "machine learning");
    await user.click(authors);
    expect(onSourceChange).not.toHaveBeenCalled();
    expect((tags as HTMLInputElement).value).toBe("machine learning");

    await user.click(tags);
    await user.keyboard("{Enter}");
    expect(getFrontmatterStringList(parseFrontmatter(latestSource(onSourceChange)), "tags")).toEqual([
      "one",
      "machine learning",
    ]);
    expect(await screen.findByRole("option", { name: "research" })).toBeTruthy();
    expect(document.activeElement).toBe(tags);

    await user.click(screen.getByRole("button", { name: "Edit Ada Lovelace" }));
    const editAuthor = screen.getByRole("combobox", { name: "Edit authors item Ada Lovelace" });
    expect(
      editAuthor.closest(".note-details-token")?.querySelector(".note-details-token-remove-placeholder"),
    ).toBeTruthy();
    await user.clear(editAuthor);
    await user.type(editAuthor, "Grace Hopper{Enter}");

    expect(getFrontmatterStringList(parseFrontmatter(latestSource(onSourceChange)), "authors")).toEqual([
      "Grace Hopper",
    ]);
  });

  it("preserves row keyboard navigation after the field model simplification", async () => {
    const user = userEvent.setup();
    const { container } = render(<NoteDetailsHarness initialSource={"---\nstatus: draft\nauthor: Ada\n---\nBody"} />);

    await openDetails(user);
    await user.keyboard("{ArrowDown}");
    const statusRow = container.querySelector<HTMLElement>("[data-property-key='status']");
    const authorRow = container.querySelector<HTMLElement>("[data-property-key='author']");
    expect(document.activeElement).toBe(statusRow);

    await user.keyboard("{Enter}");
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Edit status value" }));
    await user.keyboard("{Escape}{ArrowDown}");
    expect(document.activeElement).toBe(authorRow);
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add field" }));
  });

  it("leaves Note Details when Escape follows a dismissed empty add-field menu", async () => {
    const user = userEvent.setup();
    const onReturnToEditor = vi.fn();
    render(<NoteDetailsHarness initialSource={"---\ntags: [one]\n---\nBody"} onReturnToEditor={onReturnToEditor} />);

    await openDetails(user);
    await user.click(screen.getByRole("button", { name: "Add field" }));
    const input = screen.getByRole("combobox", { name: "New field name" });
    await screen.findByRole("option", { name: "task-project" });

    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(input);
    expect(onReturnToEditor).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onReturnToEditor).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Show note details" })).toBeTruthy();
    expect(screen.queryByRole("form", { name: "Add note field" })).toBeNull();
  });

  it("collapses cleanly after deleting the final field", async () => {
    const user = userEvent.setup();
    render(<NoteDetailsHarness initialSource={"---\ntags: [one]\n---\nBody"} />);

    await openDetails(user);
    await user.click(screen.getByRole("button", { name: "Open tags field menu" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete field" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Show note details" })).toBeTruthy());
    expect(screen.getByRole("button", { name: "Show note details" }).getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Show note details" }));
  });

  it.each(["Enter", "blur"])("clearing a task project with %s respects the next focus target", async (action) => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    const { container } = render(
      <NoteDetailsHarness
        initialSource={"---\ntask-project: Research\nstatus: draft\n---\nBody"}
        onSourceChange={onSourceChange}
      />,
    );
    await openDetails(user);
    await user.clear(screen.getByLabelText("Edit task-project value"));
    const status = screen.getByLabelText("Edit status value");
    if (action === "Enter") await user.keyboard("{Enter}");
    else await user.click(status);
    expect(latestSource(onSourceChange)).not.toContain("task-project");
    expect(document.activeElement).toBe(
      action === "Enter" ? container.querySelector("[data-property-key='status']") : status,
    );
  });

  it("keeps keyboard navigation on the next surviving field when a row is deleted", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <NoteDetailsHarness initialSource={"---\nfirst: a\nsecond: b\nthird: c\n---\nBody"} />,
    );
    await openDetails(user);
    for (const [remove, focus] of [
      ["second", "third"],
      ["third", "first"],
    ]) {
      await user.click(screen.getByRole("button", { name: `Open ${remove} field menu` }));
      await user.click(screen.getByRole("menuitem", { name: "Delete field" }));
      expect(document.activeElement).toBe(container.querySelector(`[data-property-key='${focus}']`));
    }
  });

  it("dismisses suggestions before cancelling a named field and returning to Add field", async () => {
    const user = userEvent.setup();
    const onSourceChange = vi.fn();
    const onReturnToEditor = vi.fn();
    render(
      <NoteDetailsHarness
        initialSource={"---\nstatus: draft\n---\nBody"}
        onSourceChange={onSourceChange}
        onReturnToEditor={onReturnToEditor}
      />,
    );
    await openDetails(user);
    await user.keyboard("{Control>}{Enter}{/Control}ta");
    await screen.findByRole("option", { name: "tags" });
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByDisplayValue("ta"));
    await user.keyboard("{Escape}");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add field" }));
    expect(onSourceChange).not.toHaveBeenCalled();
    expect(onReturnToEditor).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onReturnToEditor).toHaveBeenCalledOnce();
  });

  it("crosses between field name and value only at the caret boundary", async () => {
    const user = userEvent.setup();
    render(<NoteDetailsHarness initialSource={"---\nstatus: draft\n---\nBody"} />);
    await openDetails(user);
    const name = screen.getByLabelText<HTMLInputElement>("Edit status field name");
    const value = screen.getByLabelText<HTMLInputElement>("Edit status value");
    await user.click(value);
    value.setSelectionRange(3, 3);
    await user.click(name);
    name.setSelectionRange(1, name.value.length);
    expect(fireEvent.keyDown(name, { key: "ArrowRight" })).toBe(true);
    name.setSelectionRange(name.value.length, name.value.length);
    expect(fireEvent.keyDown(name, { key: "ArrowRight", altKey: true })).toBe(true);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(value);
    expect([value.selectionStart, value.selectionEnd]).toEqual([0, 0]);
    expect(fireEvent.keyDown(value, { key: "ArrowLeft", altKey: true })).toBe(true);
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(name);
    expect(name.selectionStart).toBe(name.value.length);
  });

  it("leaves native text navigation available until a suggestion is highlighted", async () => {
    const user = userEvent.setup();
    render(<NoteDetailsHarness initialSource="Body" />);
    await openDetails(user);
    const input = screen.getByLabelText<HTMLInputElement>("New field name");
    await user.keyboard("ta");
    await screen.findByRole("option", { name: "tags" });
    await user.keyboard("{Home}");
    expect(input.selectionStart).toBe(0);
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(fireEvent.keyDown(input, { key: "ArrowDown", shiftKey: true })).toBe(true);
    await user.keyboard("{End}");
    expect(input.selectionStart).toBe(2);
  });

  it("selects a newly created date for replacement and keeps modified arrows in the input", async () => {
    const user = userEvent.setup();
    render(<NoteDetailsHarness initialSource="Body" />);
    await openDetails(user);
    await addNamedField(user, "task-due");
    const date = screen.getByLabelText<HTMLInputElement>("Edit task-due value");
    expect(document.activeElement).toBe(date);
    expect([date.selectionStart, date.selectionEnd]).toEqual([0, date.value.length]);
    await user.keyboard("2027-01-02");
    expect(date.value).toBe("2027-01-02");
    expect(fireEvent.keyDown(date, { key: "ArrowRight", shiftKey: true })).toBe(true);
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(screen.getByLabelText("Open task-due calendar"));
    await user.keyboard("{ArrowLeft}");
    expect([date.selectionStart, date.selectionEnd]).toEqual([date.value.length, date.value.length]);
  });

  it("leaves native number keys and composition with the focused input", async () => {
    const user = userEvent.setup();
    render(<NoteDetailsHarness initialSource={"---\ncount: 12\nname: original\n---\nBody"} />);
    await openDetails(user);
    const count = screen.getByLabelText("Edit count value");
    await user.click(count);
    for (const key of ["ArrowLeft", "ArrowUp", "ArrowDown"]) {
      expect(fireEvent.keyDown(count, { key })).toBe(true);
      expect(document.activeElement).toBe(count);
    }
    const name = screen.getByLabelText("Edit name value");
    await user.click(name);
    fireEvent.keyDown(name, { key: "ArrowUp", isComposing: true });
    fireEvent.keyDown(name, { key: "Enter", ctrlKey: true, isComposing: true });
    expect(document.activeElement).toBe(name);
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("keeps an empty add row ephemeral when focus leaves the workflow", async () => {
    const user = userEvent.setup();
    render(
      <>
        <button type="button">Outside</button>
        <NoteDetailsHarness initialSource="# Note" />
      </>,
    );

    await openDetails(user);
    expect(screen.getByRole("combobox", { name: "New field name" })).toBeTruthy();
    fireEvent.blur(screen.getByRole("combobox", { name: "New field name" }), {
      relatedTarget: screen.getByRole("button", { name: "Outside" }),
    });

    await waitFor(() => expect(screen.queryByRole("combobox", { name: "New field name" })).toBeNull());
    expect(screen.getByRole("button", { name: "Show note details" })).toBeTruthy();
  });
});
