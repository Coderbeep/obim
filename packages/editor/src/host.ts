import type { EditorView, Panel } from "@codemirror/view";

export type EditorShortcutId = "find-note" | "bold" | "italic" | "inline-code" | "insert-link";
export type EditorShortcutMatcher = (id: EditorShortcutId, event: KeyboardEvent) => boolean;

export const defaultEditorShortcut: EditorShortcutMatcher = (id, event) => {
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  const modifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  const key = { "find-note": "f", bold: "b", italic: "i", "inline-code": "e", "insert-link": "k" }[id];
  return modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === key;
};

export interface EditorHost {
  isShortcut?: EditorShortcutMatcher;
  isEditBlocked?(): boolean;
  setComposing?(owner: string, composing: boolean): void;
  focusWindow?(): void;
  createFindPanel?(view: EditorView): Panel;
  findInputClassName?: string;
  findButtonClassName?: string;
}

export type EditorOverlayScope = "images" | "links";
export type EditorOverlayHotkey = "ArrowUp" | "ArrowDown" | "Enter";

export interface EditorOverlayRequest {
  owner: string;
  scope: EditorOverlayScope;
  source: string;
  notePath?: string;
  anchor: { left: number; top: number };
  select(path: string): void;
  close(): void;
}

export interface EditorOverlayPort {
  open(request: EditorOverlayRequest): void;
  close(owner: string): void;
  hotkey(owner: string, key: EditorOverlayHotkey): void;
}
