import { trustedIpcMain as ipcMain } from "./trusted-ipc";
import { readPdfAnnotations, savePdfAnnotation } from "./pdf-annotations";

export const registerPdfAnnotationsIpc = (getWorkspacePath: () => Promise<string>) => {
  ipcMain.handle("read-pdf-annotations", async (_event, path: unknown) =>
    readPdfAnnotations(await getWorkspacePath(), path),
  );
  ipcMain.handle("save-pdf-annotation", async (_event, request: unknown) =>
    savePdfAnnotation(await getWorkspacePath(), request),
  );
};
