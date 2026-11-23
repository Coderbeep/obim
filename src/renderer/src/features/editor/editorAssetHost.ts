import type { EditorPasteHost } from "@obim/editor/assetHost";
import { buildPastedImagePath } from "@obim/editor/extensions/PasteExtension";
import {
  hasClipboardImageFiles,
  importClipboardImages,
  saveBinaryFile,
} from "@renderer/features/files/workspaceFileService";
import { NotificationLevel, type Notification } from "@renderer/features/notifications/notifications";
import { appDndBridge } from "@renderer/shared/dnd/bridge";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
  trackWorkspaceActivity,
} from "@renderer/store/workspaceTransitionStore";
import { FILE_DRAG_DATA_MIME } from "@shared/drag-data";

export function createEditorPasteHost(
  notify: (notification: Notification) => void,
  onFilesCreated: () => void = () => {},
): EditorPasteHost {
  return {
    async importImages(files) {
      const paths = await Promise.all(
        files.map(async (file, index) => {
          const relativePath = buildPastedImagePath(
            file.type,
            `${Date.now()}-${index}-${crypto.randomUUID().slice(0, 8)}`,
            file.name,
          );
          if (!relativePath) return null;
          const saved = await saveBinaryFile(relativePath, await file.arrayBuffer());
          return saved.success ? relativePath : null;
        }),
      );
      return paths.filter((path): path is string => path !== null);
    },
    hasClipboardImages: hasClipboardImageFiles,
    importClipboardImages: async () => (await importClipboardImages()).relativePaths,
    isEditBlocked: isWorkspaceTransitionActive,
    generation: getWorkspaceTransitionGeneration,
    trackActivity: trackWorkspaceActivity,
    onFilesCreated,
    onImageError: () =>
      notify({
        id: crypto.randomUUID(),
        level: NotificationLevel.ERROR,
        title: "Image paste failed",
        message: "The image could not be saved to the notes folder.",
        timestamp: Date.now(),
      }),
    isNativeFileTransfer: (data) => {
      const types = Array.from(data?.types ?? []);
      return types.includes("Files") && !types.includes(FILE_DRAG_DATA_MIME);
    },
    onFileDragover: (supported) =>
      appDndBridge.updateTarget({
        valid: supported,
        key: "editor:image",
        label: "editor image insertion point",
      }),
    canDropFiles: () => appDndBridge.canCommit("external-files"),
    onFileDrop: () => appDndBridge.complete(),
  };
}
