import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { TimeInput } from "../src/renderer/src/shared/ui/time-input";

afterEach(cleanup);

function setup(initial = "10:17", required = true) {
  const change = vi.fn();
  const outerKey = vi.fn();
  function Harness({ disabled = false }: { disabled?: boolean }) {
    const [value, setValue] = useState(initial);
    return (
      <div onKeyDown={outerKey}>
        <TimeInput
          label="Start time"
          value={value}
          disabled={disabled}
          required={required}
          aria-describedby="time-hint"
          onChange={(next) => {
            change(next);
            setValue(next);
          }}
        />
        <p id="time-hint">Use 24-hour time.</p>
        <button>Outside action</button>
      </div>
    );
  }
  const view = render(<Harness />);
  return {
    ...view,
    change,
    outerKey,
    disable: (disabled: boolean) => view.rerender(<Harness disabled={disabled} />),
    input: screen.getByRole<HTMLInputElement>("textbox", { name: "Start time" }),
    trigger: screen.getByRole<HTMLButtonElement>("button", { name: "Choose start time" }),
  };
}

const part = (label: "Hours" | "Minutes") => screen.getByRole<HTMLInputElement>("spinbutton", { name: label });

it.each([
  { typed: "0917", displayed: "09:17", invalid: false },
  { typed: "10:17", displayed: "10:17", invalid: false },
  { typed: "9:15", displayed: "09:15", invalid: false },
  { typed: "25:00", displayed: "25:00", invalid: true },
  { typed: "12:", displayed: "12:", invalid: true },
])("accepts $typed while retaining the intended text and validity", async ({ typed, displayed, invalid }) => {
  const user = userEvent.setup();
  const { input } = setup("");
  expect(input.type).toBe("text");
  expect(input.placeholder).toBe("HH:mm");
  expect(input.getAttribute("aria-describedby")).toBe("time-hint");
  await user.type(input, typed);
  expect(input.value).toBe(displayed);
  expect(input.getAttribute("aria-invalid")).toBe(String(invalid));
  await user.tab();
  expect(input.value).toBe(displayed);
});

it.each(["12345", "09437", "10:17:42", "12:345", "12x34"])(
  "retains pasted invalid time %s without truncation or an invented picker selection",
  async (invalid) => {
    const user = userEvent.setup();
    const { input, trigger, change } = setup("");
    await user.click(input);
    await user.paste(invalid);
    expect(input.value).toBe(invalid);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(change).toHaveBeenCalledExactlyOnceWith(invalid);
    change.mockClear();
    await user.click(trigger);
    expect(part("Hours").value).toBe("");
    expect(part("Minutes").value).toBe("");
    expect(part("Hours").getAttribute("aria-valuenow")).toBeNull();
    expect(part("Minutes").getAttribute("aria-valuenow")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Apply time" }).disabled).toBe(true);
    expect(input.value).toBe(invalid);
    expect(change).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
    expect(input.value).toBe(invalid);
    expect(change).not.toHaveBeenCalled();
  },
);

it("does not force a colon back into a time while deleting", async () => {
  const user = userEvent.setup();
  const { input } = setup();
  act(() => {
    input.focus();
    input.setSelectionRange(3, 3);
  });
  await user.keyboard("{Backspace}");
  expect(input.value).toBe("1017");
  expect(input.getAttribute("aria-invalid")).toBe("true");
});

it.each([
  { part: "hours", start: 0, end: 2, typed: "12", expected: "12:37", caret: 2 },
  { part: "minutes", start: 3, end: 5, typed: "17", expected: "09:17", caret: 5 },
])(
  "replaces selected $part without shifting the caret or changing the other part",
  async ({ start, end, typed, expected, caret }) => {
    const user = userEvent.setup();
    const { input } = setup("09:37");
    act(() => {
      input.focus();
      input.setSelectionRange(start, end);
    });
    await user.keyboard(typed);
    expect(input.value).toBe(expected);
    expect(input.selectionStart).toBe(caret);
    expect(input.selectionEnd).toBe(caret);
    expect(input.getAttribute("aria-invalid")).toBe("false");
  },
);

it("keeps a single replacement hour editable and pads it only on blur", async () => {
  const user = userEvent.setup();
  const { input, change } = setup("09:37");
  act(() => {
    input.focus();
    input.setSelectionRange(0, 2);
  });
  await user.keyboard("1");
  expect(input.value).toBe("1:37");
  expect(input.selectionStart).toBe(1);
  expect(input.selectionEnd).toBe(1);
  expect(change).toHaveBeenLastCalledWith("1:37");
  await user.tab();
  expect(input.value).toBe("01:37");
  expect(change).toHaveBeenLastCalledWith("01:37");
  expect(input.getAttribute("aria-invalid")).toBe("false");
});

it("preserves exact minutes and applies compact picker changes only when explicitly confirmed", async () => {
  const user = userEvent.setup();
  const { input, trigger, change } = setup();
  await user.click(trigger);
  expect(part("Hours").value).toBe("10");
  expect(part("Minutes").value).toBe("17");
  expect(part("Hours").getAttribute("aria-valuemin")).toBe("0");
  expect(part("Hours").getAttribute("aria-valuemax")).toBe("23");
  expect(part("Minutes").getAttribute("aria-valuemax")).toBe("59");
  expect(document.activeElement).toBe(part("Hours"));
  expect(part("Hours").selectionStart).toBe(0);
  expect(part("Hours").selectionEnd).toBe(2);
  expect(change).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Increase hours" }));
  expect(part("Hours").value).toBe("11");
  expect(part("Minutes").value).toBe("17");
  await user.click(screen.getByRole("button", { name: "Decrease hours" }));
  expect(part("Hours").value).toBe("10");
  await user.click(screen.getByRole("button", { name: "Increase minutes" }));
  expect(part("Minutes").value).toBe("22");
  await user.click(screen.getByRole("button", { name: "Decrease minutes" }));
  expect(part("Minutes").value).toBe("17");
  await user.clear(part("Minutes"));
  await user.type(part("Minutes"), "55");
  await user.click(screen.getByRole("button", { name: "Increase minutes" }));
  expect(part("Minutes").value).toBe("00");
  await user.click(screen.getByRole("button", { name: "Decrease minutes" }));
  expect(part("Minutes").value).toBe("55");
  expect(part("Hours").value).toBe("10");
  await user.clear(part("Hours"));
  await user.type(part("Hours"), "23");
  await user.clear(part("Minutes"));
  await user.type(part("Minutes"), "59");
  expect(input.value).toBe("10:17");
  expect(change).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Apply time" }));
  await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
  expect(input.value).toBe("23:59");
  expect(change).toHaveBeenCalledExactlyOnceWith("23:59");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it("focuses the numeric input when its visible label is clicked without stepping its value", async () => {
  const user = userEvent.setup();
  const { trigger, input, change } = setup();
  await user.click(trigger);
  await user.click(part("Minutes"));
  for (const label of ["Hours", "Minutes"] as const) {
    await user.click(screen.getByText(label, { selector: "label" }));
    expect(document.activeElement).toBe(part(label));
    expect(part("Hours").value).toBe("10");
    expect(part("Minutes").value).toBe("17");
  }
  expect(input.value).toBe("10:17");
  expect(change).not.toHaveBeenCalled();
});

it("replaces the whole part when an already-focused hour is clicked before typing", async () => {
  const user = userEvent.setup();
  const { trigger, input, change } = setup("17:37");
  await user.click(trigger);
  const hours = part("Hours");
  expect(document.activeElement).toBe(hours);
  await user.click(hours);
  expect(hours.selectionStart).toBe(0);
  expect(hours.selectionEnd).toBe(2);
  await user.keyboard("08");
  expect(hours.value).toBe("08");
  expect(part("Minutes").value).toBe("37");
  await user.click(part("Minutes"));
  await user.keyboard("13");
  expect(part("Minutes").value).toBe("13");
  expect(input.value).toBe("17:37");
  expect(change).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Apply time" }));
  expect(input.value).toBe("08:13");
  expect(change).toHaveBeenCalledExactlyOnceWith("08:13");
});

it.each(["Cancel", "Escape", "outside"] as const)(
  "discards local choices on %s without changing the parent value",
  async (dismissal) => {
    const user = userEvent.setup();
    const { input, trigger, change } = setup();
    await user.click(trigger);
    await user.click(screen.getByRole("button", { name: "Increase hours" }));
    if (dismissal === "Cancel") await user.click(screen.getByRole("button", { name: "Cancel" }));
    else if (dismissal === "Escape") await user.keyboard("{Escape}");
    else await user.click(screen.getByRole("button", { name: "Outside action" }));
    await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
    expect(input.value).toBe("10:17");
    expect(change).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        dismissal === "outside" ? screen.getByRole("button", { name: "Outside action" }) : trigger,
      ),
    );
    await user.click(trigger);
    expect(part("Hours").value).toBe("10");
    expect(part("Minutes").value).toBe("17");
  },
);

it("does not invent a selection for an invalid time and requires both picker parts", async () => {
  const user = userEvent.setup();
  const { input, trigger, change } = setup("25:00");
  await user.click(trigger);
  expect(part("Hours").value).toBe("");
  expect(part("Minutes").value).toBe("");
  const apply = screen.getByRole<HTMLButtonElement>("button", { name: "Apply time" });
  expect(apply.disabled).toBe(true);
  await user.type(part("Hours"), "9");
  expect(apply.disabled).toBe(true);
  await user.type(part("Minutes"), "7");
  expect(apply.disabled).toBe(false);
  expect(input.value).toBe("25:00");
  expect(change).not.toHaveBeenCalled();
  await user.click(apply);
  expect(input.value).toBe("09:07");
  expect(input.getAttribute("aria-invalid")).toBe("false");
});

it("bounds keyboard steps without carrying into another part and keeps shortcuts inside the picker", async () => {
  const user = userEvent.setup();
  const { trigger, input, outerKey, change } = setup();
  await user.click(trigger);
  await user.keyboard("{ArrowUp}");
  expect(part("Hours").value).toBe("11");
  await user.keyboard("{Home}{ArrowDown}");
  expect(part("Hours").value).toBe("00");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Decrease hours" }).disabled).toBe(true);
  await user.keyboard("{End}{ArrowUp}");
  expect(part("Hours").value).toBe("23");
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Increase hours" }).disabled).toBe(true);
  expect(part("Minutes").value).toBe("17");
  await user.tab();
  expect(document.activeElement).toBe(part("Minutes"));
  await user.keyboard("{ArrowUp}");
  expect(part("Minutes").value).toBe("22");
  await user.keyboard("{ArrowDown}");
  expect(part("Minutes").value).toBe("17");
  await user.clear(part("Minutes"));
  await user.type(part("Minutes"), "54");
  await user.keyboard("{ArrowUp}");
  expect(part("Minutes").value).toBe("00");
  await user.keyboard("{End}{ArrowUp}");
  expect(part("Minutes").value).toBe("00");
  await user.keyboard("{Home}{ArrowDown}");
  expect(part("Minutes").value).toBe("55");
  await user.keyboard("{ArrowUp}");
  expect(part("Minutes").value).toBe("00");
  expect(part("Hours").value).toBe("23");
  fireEvent.keyDown(part("Minutes"), { key: "Enter", metaKey: true });
  fireEvent.keyDown(part("Minutes"), { key: "Enter", ctrlKey: true });
  expect(input.value).toBe("10:17");
  expect(change).not.toHaveBeenCalled();
  expect(outerKey).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(change).toHaveBeenCalledExactlyOnceWith("23:00");
  await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
});

it("keeps a valid local time open during IME Enter and applies it only on normal Enter", async () => {
  const user = userEvent.setup();
  const { trigger, input, change, outerKey } = setup();
  await user.click(trigger);
  await user.keyboard("{ArrowUp}");
  expect(part("Hours").value).toBe("11");
  fireEvent.keyDown(part("Hours"), { key: "Enter", code: "Enter", isComposing: true });
  expect(part("Hours").value).toBe("11");
  expect(input.value).toBe("10:17");
  expect(change).not.toHaveBeenCalled();
  expect(outerKey).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
  expect(change).toHaveBeenCalledExactlyOnceWith("11:17");
  expect(input.value).toBe("11:17");
});

it.each([
  { label: "Hours" as const, typed: "24" },
  { label: "Hours" as const, typed: "123" },
  { label: "Minutes" as const, typed: "60" },
  { label: "Minutes" as const, typed: "123" },
])("retains invalid local $label value $typed and blocks Apply and Enter", async ({ label, typed }) => {
  const user = userEvent.setup();
  const { input, trigger, change } = setup();
  await user.click(trigger);
  const field = part(label);
  await user.clear(field);
  await user.type(field, typed);
  expect(field.value).toBe(typed);
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(field.getAttribute("aria-valuenow")).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Apply time" }).disabled).toBe(true);
  await user.keyboard("{Enter}");
  expect(part(label)).toBe(field);
  expect(field.value).toBe(typed);
  await user.tab();
  expect(field.value).toBe(typed);
  expect(input.value).toBe("10:17");
  expect(change).not.toHaveBeenCalled();
});

it("closes and discards the picker when disabled and cannot apply a stale local choice", async () => {
  const user = userEvent.setup();
  const { trigger, input, disable, change } = setup();
  await user.click(trigger);
  await user.click(screen.getByRole("button", { name: "Increase hours" }));
  disable(true);
  await waitFor(() => expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull());
  expect(input.disabled).toBe(true);
  expect(trigger.disabled).toBe(true);
  expect(input.value).toBe("10:17");
  expect(change).not.toHaveBeenCalled();
  await user.click(trigger);
  expect(screen.queryByRole("spinbutton", { name: "Hours" })).toBeNull();
  disable(false);
  await user.click(trigger);
  expect(part("Hours").value).toBe("10");
});
