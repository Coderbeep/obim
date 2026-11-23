import { createEditorExtensions as createExtensions, type EditorExtensionsOptions } from "@obim/editor/setup";
import type { Notification } from "@renderer/features/notifications/notifications";
import { createEditorPasteHost } from "./editorAssetHost";
import { editorHost } from "./editorHost";
import { fileDropExtension } from "./editorInput";
import { imageSourceUrl } from "../files/imageSource";
import { buttonVariants } from "@renderer/shared/ui/button";

export { composeEditorExtensions, resetEditorHistory } from "@obim/editor/setup";
export type { EditorExtensionParts } from "@obim/editor/setup";

export function createEditorExtensions({
  notify,
  onFilesCreated,
  imageActions,
  ...options
}: EditorExtensionsOptions & {
  notify(notification: Notification): void;
  onFilesCreated?(): void;
}) {
  return createExtensions({
    ...options,
    host: editorHost,
    pasteHost: createEditorPasteHost(notify, onFilesCreated),
    fileDrop: fileDropExtension,
    imageActions: {
      resolveSource: (src) => src,
      open: () => {},
      contextMenu: () => {},
      ...imageActions,
      sourceUrl: imageSourceUrl,
      cacheScope: () => window.config?.getMainDirectoryPathSync().replace(/\\/g, "/") ?? "",
      sourceButtonClassName: buttonVariants({ variant: "outline", size: "icon-sm" }),
    },
  });
}
