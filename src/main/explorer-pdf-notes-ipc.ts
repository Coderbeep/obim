import { trustedIpcMain as ipcMain } from "./trusted-ipc";
import { attachPdfNote, createPdfNote, getExplorerSnapshot, movePdfWithNotes } from "./explorer-pdf-notes";

/** These commands remain separate from generic file operations and require a future explorer adapter. */
export const registerExplorerPdfNotesIpc = (getWorkspacePath: () => Promise<string>) => {
  ipcMain.handle("get-explorer-snapshot", async () => getExplorerSnapshot(await getWorkspacePath()));
  ipcMain.handle("create-pdf-note", async (_event, request: unknown) =>
    createPdfNote(await getWorkspacePath(), request),
  );
  ipcMain.handle("attach-pdf-note", async (_event, request: unknown) =>
    attachPdfNote(await getWorkspacePath(), request),
  );
  ipcMain.handle("move-pdf-with-notes", async (_event, request: unknown) =>
    movePdfWithNotes(await getWorkspacePath(), request),
  );
};
