import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export function installCodeMirrorDomPolyfills() {
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();

  if (typeof window.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (media: string) => ({
        matches: false,
        media,
        onchange: null,
        addListener() {},
        removeListener() {},
        addEventListener() {},
        removeEventListener() {},
        dispatchEvent: () => false,
      }),
    });
  }

  if (typeof globalThis.PointerEvent !== "function") {
    Object.defineProperty(globalThis, "PointerEvent", { configurable: true, value: MouseEvent });
  }

  if (typeof window.ResizeObserver !== "function") {
    class TestResizeObserver implements ResizeObserver {
      disconnect() {}
      observe() {}
      unobserve() {}
    }
    Object.defineProperty(window, "ResizeObserver", { configurable: true, value: TestResizeObserver });
  }

  for (const [name, value] of [
    ["setPointerCapture", () => {}],
    ["releasePointerCapture", () => {}],
    ["hasPointerCapture", () => false],
  ] as const) {
    if (!(name in HTMLElement.prototype)) {
      Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value });
    }
  }
}

export function markdownStateFromText(text: string, selection: { from: number; to: number }) {
  const anchor = selection.from;
  const head = selection.to;

  return EditorState.create({
    doc: text,
    selection: { anchor, head },
    extensions: [markdown({ base: markdownLanguage })],
  });
}

export function fakeView(state: EditorState) {
  return {
    state,
    visibleRanges: [{ from: 0, to: state.doc.length }],
  } as unknown as EditorView;
}
