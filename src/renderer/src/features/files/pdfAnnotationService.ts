import type { PdfAnnotationSaveRequest } from "@shared/pdf-annotations";
import { runWorkspaceMutation, waitForBackgroundWorkspaceOperation } from "@renderer/store/workspaceTransitionStore";

export const readPdfAnnotations = async (path: string) => {
  await waitForBackgroundWorkspaceOperation();
  return window.api.readPdfAnnotations(path);
};

export const savePdfAnnotation = (request: PdfAnnotationSaveRequest) =>
  runWorkspaceMutation(() => window.api.savePdfAnnotation(request));
