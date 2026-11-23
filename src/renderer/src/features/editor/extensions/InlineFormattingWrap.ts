import { createFormattingKeymap } from "@obim/editor/extensions/InlineFormattingWrap";
import { isShortcut } from "@renderer/shared/keyboardShortcuts";
export { toggleWrap, toggleWrapSelection, toggleLink } from "@obim/editor/extensions/InlineFormattingWrap";
export default createFormattingKeymap(isShortcut);
