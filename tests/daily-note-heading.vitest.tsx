import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { useAtomValue } from "jotai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { APP_CONFIG_CHANGED_EVENT } from "../src/renderer/src/config";
import { DailyNoteHeading } from "../src/renderer/src/features/daily-notes/DailyNoteHeading";
import { dailyNoteDirectoryAtom } from "../src/renderer/src/store/dailyNoteDirectoryStore";
import { FrontmatterExtension } from "@obim/editor/extensions/FrontmatterExtension";
import { createNoteHeaderExtension } from "../src/renderer/src/features/editor/extensions/NoteHeaderExtension";
import { obimMarkdown } from "@obim/editor/language";
import { installCodeMirrorDomPolyfills } from "./cm-extension-test-utils";
import { createNoteDetailsApi } from "./note-details-test-harness";

installCodeMirrorDomPolyfills();
const views: EditorView[] = [];
beforeEach(() => vi.stubGlobal("api", createNoteDetailsApi()));
afterEach(async () => {
  cleanup();
  for (const view of views.splice(0)) {
    const parent = view.dom.parentElement;
    view.destroy();
    parent?.remove();
  }
  await Promise.resolve();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("uses a local calendar title with the weekday, Today badge, and ISO week metadata", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 9, 22, 12));
  const { container } = render(<DailyNoteHeading date={new Date(2026, 9, 22)} />);
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Thursday, October 22, 2026");
  expect(container.querySelector("time")?.getAttribute("datetime")).toBe("2026-10-22");
  expect(screen.getByText("Today")).toBeTruthy();
  expect(screen.getByText("Week 43")).toBeTruthy();
  expect(screen.getByText("Daily note")).toBeTruthy();
});

test("shows the ISO week year at a calendar-year boundary", () => {
  render(<DailyNoteHeading date={new Date(2027, 0, 1)} />);
  expect(screen.getByText("Week 53 · 2026")).toBeTruthy();
});

test("daily editor header preserves authored source and properties without a filename rename or type conversion", async () => {
  const source = "---\nauthor: Ada\n---\n# Thursday, October 22, 2026\n\nOriginal daily note.";
  const parent = document.body.appendChild(document.createElement("div"));
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: source,
      extensions: [
        obimMarkdown(),
        FrontmatterExtension,
        createNoteHeaderExtension("2026-10-22", vi.fn(), undefined, new Date(2026, 9, 22)),
      ],
    }),
  });
  views.push(view);
  await waitFor(() =>
    expect(within(view.dom).getByRole("heading", { name: "Thursday, October 22, 2026" })).toBeTruthy(),
  );
  expect(within(view.dom).queryByRole("button", { name: /Rename/ })).toBeNull();
  expect(within(view.dom).queryByRole("button", { name: /Note type:/ })).toBeNull();
  expect(within(view.dom).getByRole("group", { name: "Note details" })).toBeTruthy();
  expect(within(view.dom).getByText("Daily note")).toBeTruthy();
  expect(view.state.doc.toString()).toBe(source);
});

test("a slow initial directory read cannot overwrite a newer config change", async () => {
  let finishInitial!: (value: string) => void;
  const getConfigValue = vi
    .fn()
    .mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finishInitial = resolve;
      }),
    )
    .mockResolvedValueOnce("Journal/Daily");
  vi.stubGlobal("config", { getConfigValue });
  const { result } = renderHook(() => useAtomValue(dailyNoteDirectoryAtom));
  expect(result.current).toBeNull();
  act(() =>
    window.dispatchEvent(new CustomEvent(APP_CONFIG_CHANGED_EVENT, { detail: { key: "dailyNoteCreationDirectory" } })),
  );
  await waitFor(() => expect(result.current).toBe("Journal/Daily"));
  const nextEditor = renderHook(() => useAtomValue(dailyNoteDirectoryAtom));
  expect(nextEditor.result.current).toBe("Journal/Daily");
  expect(getConfigValue).toHaveBeenCalledTimes(2);
  await act(async () => finishInitial("Old"));
  expect(result.current).toBe("Journal/Daily");
});
