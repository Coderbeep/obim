import { createPasteExtension as createPaste } from "@obim/editor/extensions/PasteExtension";
import type { Notification } from "@renderer/features/notifications/notifications";
import { createEditorPasteHost } from "../editorAssetHost";
export {
  buildPastedImagePath,
  parseCsvRows,
  clipboardTableToMarkdown,
  csvTextToMarkdownTable,
} from "@obim/editor/extensions/PasteExtension";
export const createPasteExtension = (notify: (notification: Notification) => void, onFilesCreated?: () => void) =>
  createPaste(createEditorPasteHost(notify, onFilesCreated));
