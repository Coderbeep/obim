import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TaskBoardProjectsPopover,
  TaskBoardProjectTabs,
} from "../src/renderer/src/features/task-board/TaskBoardProjects";

afterEach(cleanup);
const setup = (overrides = {}) => {
  const props = {
    open: true,
    onOpenChange: vi.fn(),
    disabled: false,
    projects: [{ name: "Research", colorId: "blue" }],
    usageCountByProjectName: { Research: 2 },
    onCreateProject: vi.fn(async () => ({ name: "Writing", colorId: "teal" })),
    onUpdateProject: vi.fn(async () => true),
    onDeleteProject: vi.fn(async () => true),
    ...overrides,
  };
  render(<TaskBoardProjectsPopover {...props} />);
  return { props, user: userEvent.setup() };
};
describe("TaskBoardProjectsPopover", () => {
  it("explains visibility scope and toggles the actual project", async () => {
    const { user, props } = setup();
    expect(screen.queryByText(/Choose which sections appear on the board/)).toBeNull();
    const row = screen
      .getByRole("button", { name: "Hide Research project" })
      .closest<HTMLElement>(".task-board-project-manager-row")!;
    expect(row.draggable).toBe(false);
    expect(row.querySelector("[data-app-drag-handle]")).toBeNull();
    expect(row.hasAttribute("data-project-drop-edge")).toBe(false);
    expect(screen.queryByRole("button", { name: /Drag .* project to reorder/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Hide Research project" }));
    expect(props.onUpdateProject).toHaveBeenCalledWith("Research", { hidden: true });
  });
  it("filters and creates a project from the search field", async () => {
    const { user, props } = setup();
    await user.type(screen.getByRole("textbox"), "Writing");
    expect(screen.queryByRole("button", { name: "Hide Research project" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Add project" }));
    expect(props.onCreateProject).toHaveBeenCalledWith({ name: "Writing", colorId: "teal" });
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
  });
  it("rejects duplicate names and allows Inbox as a project", async () => {
    const { user, props } = setup();
    await user.type(screen.getByRole("textbox"), "research");
    expect((screen.getByRole("button", { name: "Add project" }) as HTMLButtonElement).disabled).toBe(true);
    await user.clear(screen.getByRole("textbox"));
    await user.type(screen.getByRole("textbox"), "Inbox");
    await user.click(screen.getByRole("button", { name: "Add project" }));
    expect(props.onCreateProject).toHaveBeenCalledWith({ name: "Inbox", colorId: "teal" });
  });
  it("retains a failed creation draft and displays recovery feedback", async () => {
    const { user } = setup({ onCreateProject: vi.fn(async () => null) });
    await user.type(screen.getByRole("textbox"), "Writing");
    await user.click(screen.getByRole("button", { name: "Add project" }));
    expect(screen.getByRole("alert")).toBeTruthy();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("Writing");
  });
  it("prevents duplicate visibility writes while saving", async () => {
    let finish!: (success: boolean) => void;
    const onUpdateProject = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    const { user } = setup({ onUpdateProject });
    const toggle = screen.getByRole("button", { name: "Hide Research project" });
    await user.click(toggle);
    await user.click(toggle);
    expect(onUpdateProject).toHaveBeenCalledOnce();
    finish(true);
  });
  it("renames from the name and recolors from the swatch", async () => {
    const onProjectRenamed = vi.fn();
    const { user, props } = setup({ onProjectRenamed });
    expect(screen.queryByRole("button", { name: "Edit Research project" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Rename Research project" }));
    const name = screen.getByRole("textbox", { name: "Project name for Research" });
    await waitFor(() => expect(document.activeElement).toBe(name));
    fireEvent.change(name, { target: { value: "Writing" } });
    fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() => expect(props.onUpdateProject).toHaveBeenCalledWith("Research", { name: "Writing" }));
    await waitFor(() => expect(onProjectRenamed).toHaveBeenCalledWith("Research", "Writing"));

    await user.click(screen.getByRole("button", { name: "Change color for Research" }));
    await user.click(screen.getByRole("button", { name: "Use Red for Research" }));
    expect(props.onUpdateProject).toHaveBeenCalledWith("Research", { colorId: "rose" });
  });

  it.each([
    ["Yellow", "yellow"],
    ["Light blue", "teal"],
    ["Indigo", "indigo"],
    ["Pink", "pink"],
    ["Beige", "beige"],
    ["Gray", "gray"],
    ["Blush", "blush"],
  ])("offers the reference palette and saves %s", async (label, colorId) => {
    const { user, props } = setup();
    await user.click(screen.getByRole("button", { name: "Change color for Research" }));
    const colors = within(screen.getByRole("group", { name: "Color for Research" }));
    expect(colors.getAllByRole("button").map((button) => button.title)).toEqual([
      "Red",
      "Orange",
      "Yellow",
      "Green",
      "Light blue",
      "Blue",
      "Indigo",
      "Pink",
      "Purple",
      "Beige",
      "Gray",
      "Blush",
    ]);
    expect(colors.getByRole("button", { name: "Use Blue for Research" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(colors.getByRole("button", { name: `Use ${label} for Research` }));
    expect(props.onUpdateProject).toHaveBeenCalledWith("Research", { colorId });
  });

  it("requires confirmation before deleting a project", async () => {
    const { user, props } = setup();
    await user.click(screen.getByRole("button", { name: "Delete Research project" }));
    expect(props.onDeleteProject).not.toHaveBeenCalled();
    const confirmation = screen.getByRole("dialog", { name: "Delete Research project" });
    expect(confirmation.classList).toContain("task-board-project-delete-popover");
    expect(confirmation.dataset.side).toBe("bottom");
    expect(document.querySelector(".task-board-project-danger")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(props.onDeleteProject).toHaveBeenCalledWith("Research");
  });
});

it.each(["Inbox", "inbox", "INBOX"])("distinguishes %s while preserving project selection", async (name) => {
  const onSelect = vi.fn();
  const props = {
    projects: [
      { name, colorId: "teal" },
      { name: "Research", colorId: "blue" },
    ],
    selectedProject: "Research",
    canReorder: true,
    onMove: vi.fn(async () => true),
    onSelect,
  };
  const { rerender } = render(<TaskBoardProjectTabs {...props} />);
  const inbox = screen.getByRole("button", { name });
  const research = screen.getByRole("button", { name: "Research" });
  expect(inbox.dataset.inbox).toBe("true");
  expect(inbox.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  expect(inbox.title).toContain("tasks without a project assignment");
  expect(inbox.getAttribute("aria-pressed")).toBe("false");
  expect(inbox.draggable).toBe(true);
  expect(research.hasAttribute("data-inbox")).toBe(false);
  expect(research.querySelector("svg")).toBeNull();
  await userEvent.setup().click(inbox);
  expect(onSelect).toHaveBeenCalledWith(name);
  rerender(<TaskBoardProjectTabs {...props} selectedProject={name} />);
  expect(inbox.getAttribute("aria-pressed")).toBe("true");
  expect(inbox.dataset.inbox).toBe("true");
});
