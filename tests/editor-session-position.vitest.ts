import { EditorSelection, EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import {
  createSessionTextPoint,
  readEditorSessionPosition,
  resolveSessionTextPoint,
  restoreEditorSessionPosition,
} from "../src/renderer/src/features/editor/editorViewPosition";
import {
  parseWorkspaceSessionViewPosition,
  type WorkspaceSessionEditorPosition,
} from "../src/shared/workspace-session";

describe("serializable editor restart anchors", () => {
  const source = Array.from({ length: 30 }, (_, i) => `Distinct line ${i}: a paragraph worth returning to.\n`).join("");
  it("captures cursor and visible line independently without serializing the document", () => {
    const state = EditorState.create({ doc: source, selection: EditorSelection.range(410, 427) });
    const position = readEditorSessionPosition({
      state,
      scrollDOM: { scrollTop: 247, scrollLeft: 13 },
      documentPadding: { top: 10 },
      lineBlockAtHeight: () => ({ from: 210, top: 230 }),
    } as unknown as EditorView)!;
    expect(position.ranges[0].head.offset).toBe(427);
    expect(position.top.offset).toBe(210);
    expect(position.topOffset).toBe(-7);
    expect(JSON.stringify(position)).not.toContain(source);
    expect(parseWorkspaceSessionViewPosition(JSON.parse(JSON.stringify(position)))).toEqual(position);
  });
  it("relocates anchors when text is inserted before them and clamps replaced/shortened files", () => {
    const point = createSessionTextPoint(source, 427);
    const prefix = "A newly inserted introduction.\n";
    expect(resolveSessionTextPoint(prefix + source, point)).toBe(prefix.length + 427);
    expect(resolveSessionTextPoint("short", point)).toBe(5);
    expect(resolveSessionTextPoint("", point)).toBe(0);
  });
  it("restores selection and relative scroll after a serialized restart and external edit", () => {
    const position: WorkspaceSessionEditorPosition = {
      kind: "editor",
      ranges: [{ anchor: createSessionTextPoint(source, 410), head: createSessionTextPoint(source, 427) }],
      mainIndex: 0,
      top: createSessionTextPoint(source, 210),
      topOffset: -7,
      scrollLeft: 13,
    };
    const prefix = "Inserted before restart\n";
    const state = EditorState.create({ doc: prefix + source });
    const scrollDOM = { scrollTop: 0, scrollLeft: 0 };
    const dispatch = vi.fn();
    const lineBlockAt = vi.fn(() => ({ top: 300 }));
    const view = {
      state,
      scrollDOM,
      dispatch,
      lineBlockAt,
      documentPadding: { top: 10 },
      requestMeasure: ({ read, write }: { read: () => number; write: (value: number) => void }) => write(read()),
    } as unknown as EditorView;
    const frames: FrameRequestCallback[] = [];
    const animationFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    try {
      restoreEditorSessionPosition(view, JSON.parse(JSON.stringify(position)));
      expect(lineBlockAt).not.toHaveBeenCalled();
      frames[0](0);
    } finally {
      animationFrame.mockRestore();
    }
    const selection = dispatch.mock.calls[0][0].selection as EditorSelection;
    expect(selection.main.anchor).toBe(prefix.length + 410);
    expect(selection.main.head).toBe(prefix.length + 427);
    expect(lineBlockAt).toHaveBeenCalledWith(prefix.length + 210);
    expect(scrollDOM).toEqual({ scrollTop: 317, scrollLeft: 13 });
  });
  it.each(["selection", "document"] as const)(
    "does not override a newer %s navigation during the deferred scroll frame",
    (change) => {
      const point = createSessionTextPoint(source, 210);
      const position: WorkspaceSessionEditorPosition = {
        kind: "editor",
        ranges: [{ anchor: point, head: point }],
        mainIndex: 0,
        top: point,
        topOffset: -4,
        scrollLeft: 0,
      };
      const requestMeasure = vi.fn();
      const view = {
        state: EditorState.create({ doc: source }),
        dispatch: vi.fn(),
        requestMeasure,
      } as unknown as EditorView;
      const frames: FrameRequestCallback[] = [];
      const animationFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });
      try {
        restoreEditorSessionPosition(view, position);
        Reflect.set(
          view,
          "state",
          view.state.update(
            change === "selection" ? { selection: { anchor: 5 } } : { changes: { from: 0, insert: "new" } },
          ).state,
        );
        frames[0](0);
        expect(requestMeasure).not.toHaveBeenCalled();
      } finally {
        animationFrame.mockRestore();
      }
    },
  );
});
