import type { EditorHost } from "@obim/editor/host";
import { isShortcut } from "@renderer/shared/keyboardShortcuts";
import { buttonVariants } from "@renderer/shared/ui/button";
import { inputVariants } from "@renderer/shared/ui/input";
import { isWorkspaceTransitionActive, setEditorComposing } from "@renderer/store/workspaceTransitionStore";

export const editorHost: EditorHost = {
  isShortcut,
  isEditBlocked: isWorkspaceTransitionActive,
  setComposing: setEditorComposing,
  focusWindow: () => window.api.focusAppWindow(),
  findInputClassName: inputVariants({ appearance: "embedded" }),
  findButtonClassName: buttonVariants({ variant: "ghost", size: "icon-sm" }),
};
