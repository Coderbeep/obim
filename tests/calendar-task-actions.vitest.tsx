import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createStore, Provider } from "jotai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  boundaryMocks,
  fixtures,
  note,
  taskSource,
  frontmatterString,
  resetTaskBoardFixtures,
  cleanupTaskBoardFixtures,
} from "./task-board/fixtures";
import {
  CalendarTaskActionsHost,
  CalendarTaskRow,
  useCalendarTaskActions,
} from "../src/renderer/src/features/daily-notes/CalendarTaskActions";
import { parseTaskMarkdown } from "../src/renderer/src/features/task-board/taskBoardFiles";
import { notificationsAtom, NotificationLevel } from "../src/renderer/src/store/NotificationsStore";
import { calendarTaskDraftAtom } from "../src/renderer/src/store/calendarTaskActionsStore";

vi.mock("../src/renderer/src/features/task-board/TaskNoteHoverWindow", () => ({
  TaskNoteHoverWindow: ({ request, onClose }: { request: { task: { title: string } }; onClose(): void }) => (
    <div role="dialog" aria-label="Task hover window">
      {request.task.title}
      <button onClick={onClose}>Close hover</button>
    </div>
  ),
}));
const file = note("/notes/Task.md");
const source = () =>
  taskSource("Read paper").replace(
    "type: task",
    "type: task\ntask-title: Read paper\ntask-stage: doing\ntask-due: 2026-11-10\ntask-priority: high\ntags: [paper]\ncustom: preserved",
  ) + "Unchanged body.\n";
const task = () => parseTaskMarkdown(fixtures.sources[file.path], file)!;
const selectedDay = new Date(2026, 10, 12);
function Controls() {
  const actions = useCalendarTaskActions();
  return (
    <>
      <button disabled={!actions} onClick={() => actions?.newTask(selectedDay)}>
        New calendar task
      </button>
      <button disabled={!actions} onClick={() => actions?.editTask(task())}>
        Edit calendar task
      </button>
      <button disabled={!actions} onClick={() => actions?.rescheduleTask(task())}>
        Reschedule calendar task
      </button>
    </>
  );
}
function setup() {
  const store = createStore();
  const content = (host = true) => (
    <Provider store={store}>
      {host && <CalendarTaskActionsHost />}
      <Controls />
      <ul>
        <CalendarTaskRow task={task()} />
      </ul>
    </Provider>
  );
  return { store, content, ...render(content()) };
}
beforeEach(() => {
  resetTaskBoardFixtures();
  fixtures.sources[file.path] = source();
});
afterEach(cleanupTaskBoardFixtures);

it("completes off-board through the shared task action with its existing eight-second Undo", async () => {
  const { store } = setup();
  fireEvent.click(screen.getByRole("checkbox", { name: "Complete task Read paper" }));
  await waitFor(() => expect(frontmatterString(fixtures.sources[file.path], "task-status")).toBe("done"));
  const notification = store.get(notificationsAtom).find((entry) => entry.action?.label === "Undo")!;
  expect(notification.timeout).toBe(8000);
  await act(async () => notification.action!.onClick());
  expect(frontmatterString(fixtures.sources[file.path], "task-status")).toBe("open");
  expect(boundaryMocks.open).not.toHaveBeenCalled();
});

it.each([false, true])("defers from the task due date and guards Undo against a later edit (%s)", async (changed) => {
  const { store } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Move Read paper to next day" }));
  await waitFor(() => expect(store.get(notificationsAtom).some((n) => n.title === "Task rescheduled")).toBe(true));
  expect(fixtures.sources[file.path]).toBe(source().replace("2026-11-10", "2026-11-11"));
  if (changed) fixtures.sources[file.path] = source().replace("2026-11-10", "2026-12-01");
  const undo = store.get(notificationsAtom).find((n) => n.title === "Task rescheduled")!.action!;
  await act(async () => undo.onClick());
  expect(task().dueDate).toBe(changed ? "2026-12-01" : "2026-11-10");
});

it("keeps the title's existing hover opening preference separate from completion", async () => {
  window.config.getConfigValue = vi.fn(async () => "hover") as typeof window.config.getConfigValue;
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Open task Read paper" }));
  expect(await screen.findByRole("dialog", { name: "Task hover window" })).toBeTruthy();
  expect(boundaryMocks.open).not.toHaveBeenCalled();
  expect(boundaryMocks.saveFile).not.toHaveBeenCalled();
});

it("keeps failed completion visible and prevents duplicate completion while pending", async () => {
  let finish!: (result: { success: false; error: string }) => void;
  boundaryMocks.saveFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { store } = setup();
  const checkbox = screen.getByRole("checkbox", { name: "Complete task Read paper" });
  fireEvent.click(checkbox);
  fireEvent.click(checkbox);
  await waitFor(() => expect(boundaryMocks.saveFile).toHaveBeenCalledOnce());
  await act(async () => finish({ success: false, error: "Disk full" }));
  await waitFor(() =>
    expect(store.get(notificationsAtom).some((entry) => entry.title === "Task completion failed")).toBe(true),
  );
  expect((checkbox as HTMLButtonElement).disabled).toBe(false);
  expect(frontmatterString(fixtures.sources[file.path], "task-status")).not.toBe("done");
  expect(store.get(notificationsAtom).some((entry) => entry.action?.label === "Undo")).toBe(false);
});

it("does not report an already completed task as a completion failure", async () => {
  const { store } = setup();
  fixtures.sources[file.path] = source().replace("type: task", "type: task\ntask-status: done");
  fireEvent.click(screen.getByRole("checkbox", { name: "Complete task Read paper" }));
  await waitFor(() =>
    expect((screen.getByRole("checkbox", { name: "Complete task Read paper" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect(boundaryMocks.saveFile).not.toHaveBeenCalled();
  expect(store.get(notificationsAtom).some((entry) => entry.level === NotificationLevel.ERROR)).toBe(false);
  expect(screen.queryByText("Could not complete this task. Try again.")).toBeNull();
});

it("opens the shared edit and reschedule dialogs from the row menu", async () => {
  const user = userEvent.setup();
  setup();
  await user.click(screen.getByRole("button", { name: "Task actions for Read paper" }));
  await user.click(screen.getByRole("menuitem", { name: "Edit task" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect((screen.getByRole("textbox", { name: "Task name" }) as HTMLInputElement).value).toBe("Read paper");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Task actions for Read paper" }));
  await user.click(screen.getByRole("menuitem", { name: "Reschedule" }));
  expect((screen.getByLabelText("Due date") as HTMLInputElement).value).toBe("10-11-2026");
});

it("reschedules and clears only the due field while preserving unrelated metadata/body", async () => {
  const user = userEvent.setup();
  const { store } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Reschedule calendar task" }));
  const dialog = screen.getByRole("dialog");
  const input = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Due date" });
  expect(input.type).toBe("text");
  expect(input.placeholder).toBe("DD-MM-YYYY");
  await user.clear(input);
  await user.type(input, "13112026");
  expect(input.value).toBe("13-11-2026");
  expect(store.get(calendarTaskDraftAtom)?.draft.dueDate).toBe("2026-11-13");
  await user.click(within(dialog).getByRole("button", { name: /November 14.*2026/iu }));
  expect(input.value).toBe("14-11-2026");
  expect(store.get(calendarTaskDraftAtom)?.draft.dueDate).toBe("2026-11-14");
  fireEvent.click(within(dialog).getByRole("button", { name: "Save date" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(fixtures.sources[file.path]).toBe(source().replace("task-due: 2026-11-10", "task-due: 2026-11-14"));
  fireEvent.click(screen.getByRole("button", { name: "Reschedule calendar task" }));
  fireEvent.click(screen.getByRole("button", { name: "Clear date" }));
  fireEvent.click(screen.getByRole("button", { name: "Save date" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(fixtures.sources[file.path]).not.toContain("task-due:");
  expect(frontmatterString(fixtures.sources[file.path], "custom")).toBe("preserved");
  expect(frontmatterString(fixtures.sources[file.path], "task-priority")).toBe("high");
  expect(fixtures.sources[file.path]).toContain("Unchanged body.");
});

it("retains invalid typed due dates and disables the house date controls while rescheduling is pending", async () => {
  const user = userEvent.setup();
  const { store } = setup();
  await user.click(screen.getByRole("button", { name: "Reschedule calendar task" }));
  const dialog = screen.getByRole("dialog");
  const input = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Due date" });
  expect(dialog.querySelector('input[type="date"]')).toBeNull();
  await user.clear(input);
  await user.type(input, "31112026");
  expect(input.value).toBe("31-11-2026");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(within(dialog).getByRole<HTMLButtonElement>("button", { name: "Save date" }).disabled).toBe(true);
  expect(store.get(calendarTaskDraftAtom)?.draft.dueDate).toBe("31-11-2026");
  expect(boundaryMocks.saveFile).not.toHaveBeenCalled();
  let finish!: (result: { success: false; error: string }) => void;
  boundaryMocks.saveFile.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await user.clear(input);
  await user.type(input, "13112026");
  await user.click(within(dialog).getByRole("button", { name: "Save date" }));
  await waitFor(() => expect(store.get(calendarTaskDraftAtom)?.saving).toBe(true));
  expect(input.disabled).toBe(true);
  const day = within(dialog).getByRole<HTMLButtonElement>("button", { name: /November 14.*2026/iu });
  expect(day.disabled).toBe(true);
  await user.click(day);
  expect(input.value).toBe("13-11-2026");
  expect(store.get(calendarTaskDraftAtom)?.draft.dueDate).toBe("2026-11-13");
  expect(boundaryMocks.saveFile).toHaveBeenCalledOnce();
  await act(async () => finish({ success: false, error: "Disk full" }));
  await waitFor(() => expect(input.disabled).toBe(false));
  expect(input.value).toBe("13-11-2026");
  expect(fixtures.sources[file.path]).toBe(source());
});

it("retains a rescheduling conflict and its exact draft instead of overwriting the changed due date", async () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "Reschedule calendar task" }));
  fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-11-13" } });
  fixtures.sources[file.path] = source().replace("task-due: 2026-11-10", "task-due: 2026-11-14");
  fireEvent.click(screen.getByRole("button", { name: "Save date" }));
  await screen.findByText("Could not save the task. Your changes are kept.");
  expect((screen.getByLabelText("Due date") as HTMLInputElement).value).toBe("13-11-2026");
  expect(fixtures.sources[file.path]).toContain("task-due: 2026-11-14");
  expect(boundaryMocks.saveFile).not.toHaveBeenCalled();
});

it("uses the shared task editor for off-board edits and retains failed drafts across host remounts", async () => {
  const { content, rerender } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Edit calendar task" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Task name" }), { target: { value: "Revised title" } });
  boundaryMocks.saveFile.mockResolvedValueOnce({ success: false, error: "Disk full" });
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await screen.findByText("Could not save the task. Your changes are kept.");
  rerender(content(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  rerender(content());
  expect((screen.getByRole("textbox", { name: "Task name" }) as HTMLInputElement).value).toBe("Revised title");
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(task().title).toBe("Revised title");
  expect(fixtures.sources[file.path]).toContain("Unchanged body.");
  expect(frontmatterString(fixtures.sources[file.path], "custom")).toBe("preserved");
});

it("requires an explicit discard after closing an authored task draft", () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "New calendar task" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Task name" }), { target: { value: "Keep this draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Discard unsaved task changes?")).toBeTruthy();
  expect((screen.getByRole("textbox", { name: "Task name" }) as HTMLInputElement).value).toBe("Keep this draft");
  fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
  expect(screen.queryByText("Discard unsaved task changes?")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(boundaryMocks.createMarkdownFile).not.toHaveBeenCalled();
});

it("closes a clean composer without treating the default project normalization as authored changes", async () => {
  setup();
  fireEvent.click(screen.getByRole("button", { name: "New calendar task" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText("Discard unsaved task changes?")).toBeNull();
});

it("creates for the selected day only once even if the host remounts while saving", async () => {
  let finish!: (file: ReturnType<typeof note>) => void;
  boundaryMocks.createMarkdownFile.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { store, content, rerender } = setup();
  fireEvent.click(screen.getByRole("button", { name: "New calendar task" }));
  expect((screen.getByRole("textbox", { name: "Task date" }) as HTMLInputElement).value).toBe("12-11-2026");
  fireEvent.change(screen.getByRole("textbox", { name: "Task name" }), { target: { value: "New task" } });
  fireEvent.click(screen.getByRole("button", { name: "Add task" }));
  fireEvent.click(screen.getByRole("button", { name: "Add task" }));
  await waitFor(() => expect(boundaryMocks.createMarkdownFile).toHaveBeenCalledOnce());
  expect(store.get(calendarTaskDraftAtom)?.saving).toBe(true);
  rerender(content(false));
  rerender(content());
  expect((screen.getByRole("button", { name: "Add task" }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.getByRole("button", { name: "Add task" }).closest("fieldset")?.disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Add task" }));
  expect(boundaryMocks.createMarkdownFile).toHaveBeenCalledOnce();
  const created = note("/notes/Tasks/New task.md");
  const [, , markdown] = boundaryMocks.createMarkdownFile.mock.calls[0];
  fixtures.sources[created.path] = markdown;
  await act(async () => finish(created));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(markdown).toContain("task-due: 2026-11-12");
});

it("retains a draft but blocks writes after a workspace switch", async () => {
  const copy = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: copy } });
  const { store, content, rerender } = setup();
  fireEvent.click(screen.getByRole("button", { name: "Reschedule calendar task" }));
  fireEvent.change(screen.getByLabelText("Due date"), { target: { value: "2026-11-13" } });
  window.config.getMainDirectoryPathSync = () => "/other-workspace";
  rerender(content());
  expect(
    screen.getByText("The workspace changed. Saving is blocked. Copy this draft before discarding it."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Save date" }));
  expect(store.get(calendarTaskDraftAtom)?.draft.dueDate).toBe("2026-11-13");
  expect(boundaryMocks.saveFile).not.toHaveBeenCalled();
  copy.mockRejectedValueOnce(new Error("Clipboard unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Copy draft" }));
  await screen.findByText("Could not copy the draft. Your fields are still retained.");
  expect(store.get(calendarTaskDraftAtom)?.draft.dueDate).toBe("2026-11-13");
  fireEvent.click(screen.getByRole("button", { name: "Copy draft" }));
  await screen.findByText("Draft copied.");
  expect(copy).toHaveBeenCalledTimes(2);
  expect(copy.mock.lastCall?.[0]).toContain("task-title: Read paper");
  expect(copy.mock.lastCall?.[0]).toContain("task-due: 2026-11-13");
  expect(copy.mock.lastCall?.[0]).toContain("task-stage: doing");
});
