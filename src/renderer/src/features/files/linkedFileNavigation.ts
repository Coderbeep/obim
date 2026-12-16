import type { PdfLinkTargetRequest } from "@renderer/store/pdfLinkTargetStore";
import { isPdfWorkspaceDestination } from "@shared/pdf-workspace-destination";
import { resolvePdfWorkspaceLink, resolveLinkedWorkspaceItem } from "./workspaceFileResolver";
import { canLinkToSections, SECTION_LINK_FILENAME_MESSAGE } from "@shared/section-links";
import { isFileWorkspaceItem, type WorkspaceItem } from "@shared/workspace";
import type { FileItem } from "@shared/file-item";
import { isPdfFile, isMarkdownFile } from "@shared/mime-types";
import { Notifications } from "@renderer/features/notifications/notifications";
import { NotificationLevel, type Notification } from "@renderer/store/NotificationsStore";
import { dispatchPdfDeepLink, parsePdfDeepLink } from "@renderer/shared/pdfDeepLink";

interface OpenLinkedFileRequest {
  path: string;
  sourceFilePath?: string;
  fileTree: FileItem[];
  openResource: (item: WorkspaceItem) => Promise<boolean>;
  notify: (notification: Notification) => void;
  requestHeading?: (filePath: string, fragment: string) => void;
  pdfConflictCandidates?: string[];
  choosePdfTarget?: (request: Pick<PdfLinkTargetRequest, "destination" | "sourcePath" | "candidates">) => void;
}

export const resolveLinkedFileTarget = (path: string, fileTree: FileItem[], sourceFilePath?: string) => {
  if (isPdfWorkspaceDestination(path)) return { exactItem: null, deepLink: parsePdfDeepLink(path) };
  const exactItem = resolveLinkedWorkspaceItem(path, fileTree, sourceFilePath, false);
  return { exactItem, deepLink: exactItem ? null : parsePdfDeepLink(path) };
};

export const openLinkedFile = async ({
  path,
  sourceFilePath,
  fileTree,
  openResource,
  notify,
  requestHeading,
  choosePdfTarget,
  pdfConflictCandidates,
}: OpenLinkedFileRequest): Promise<boolean> => {
  const { exactItem, deepLink } = resolveLinkedFileTarget(path, fileTree, sourceFilePath);
  const hash = deepLink || exactItem ? -1 : path.indexOf("#");
  const fragment = hash >= 0 ? path.slice(hash) : null;
  const targetPath = fragment
    ? path.slice(0, hash) || (sourceFilePath ? encodeURI(sourceFilePath).replace(/#/g, "%23") : "")
    : path;
  if (isPdfWorkspaceDestination(path)) {
    const resolution = pdfConflictCandidates
      ? { status: "ambiguous" as const, candidates: pdfConflictCandidates }
      : resolvePdfWorkspaceLink(path, fileTree, sourceFilePath);
    if (resolution.status === "ambiguous") {
      if (choosePdfTarget)
        choosePdfTarget({ destination: path, sourcePath: sourceFilePath, candidates: resolution.candidates });
      else
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.WARNING,
          title: "Ambiguous PDF link",
          message: `Choose the intended PDF by editing this link to an explicit workspace path: ${resolution.candidates.map((candidate) => `/${candidate}`).join(" or ")}.`,
          timestamp: Date.now(),
        });
      return false;
    }
  }
  const item =
    exactItem ??
    resolveLinkedWorkspaceItem(
      isPdfWorkspaceDestination(path) ? path : deepLink ? path : targetPath,
      fileTree,
      sourceFilePath,
    );
  if (item) {
    if (
      fragment &&
      isFileWorkspaceItem(item) &&
      isMarkdownFile(item.file.mimeType, item.file.path) &&
      !canLinkToSections(item.file.path)
    ) {
      notify({
        id: crypto.randomUUID(),
        level: NotificationLevel.INFO,
        title: "Section links unavailable",
        message: SECTION_LINK_FILENAME_MESSAGE,
        timestamp: Date.now(),
      });
      return false;
    }
    const opened = await openResource(item);
    if (opened && deepLink && isFileWorkspaceItem(item) && isPdfFile(item.file.mimeType, item.file.path)) {
      window.setTimeout(() => dispatchPdfDeepLink({ ...deepLink, path: item.file.path }), 0);
    }
    if (opened && fragment && isFileWorkspaceItem(item) && isMarkdownFile(item.file.mimeType, item.file.path)) {
      requestHeading?.(item.file.path, fragment);
    }
    return opened;
  }

  notify({
    id: crypto.randomUUID(),
    ...Notifications.FILE_NOT_FOUND(path),
    timestamp: Date.now(),
  });
  return false;
};
