import { atom } from "jotai";

import type { EditorOverlayRequest, EditorOverlayHotkey } from "@obim/editor/host";
export type {
  EditorOverlayScope,
  EditorOverlayHotkey,
  EditorOverlayRequest,
  EditorOverlayPort,
} from "@obim/editor/host";

export interface EditorOverlayState extends EditorOverlayRequest {
  hotkey: { key: EditorOverlayHotkey; revision: number } | null;
}

export const editorOverlayRequestAtom = atom<EditorOverlayState | null>(null);

export const openEditorOverlayAtom = atom(null, (get, set, request: EditorOverlayRequest) => {
  const current = get(editorOverlayRequestAtom);
  if (current && (current.owner !== request.owner || current.scope !== request.scope)) current.close();
  set(editorOverlayRequestAtom, { ...request, hotkey: null });
});

export const closeEditorOverlayAtom = atom(null, (get, set, owner: string) => {
  if (get(editorOverlayRequestAtom)?.owner === owner) set(editorOverlayRequestAtom, null);
});

export const routeEditorOverlayHotkeyAtom = atom(
  null,
  (get, set, { owner, key }: { owner: string; key: EditorOverlayHotkey }) => {
    const current = get(editorOverlayRequestAtom);
    if (!current || current.owner !== owner) return;
    set(editorOverlayRequestAtom, {
      ...current,
      hotkey: { key, revision: (current.hotkey?.revision ?? 0) + 1 },
    });
  },
);
