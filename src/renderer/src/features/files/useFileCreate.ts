import { getWorkspaceTransitionGeneration } from "@renderer/store/workspaceTransitionStore";
import { createFile } from "./workspaceFileService";
import { fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import {
  fileTreeAtom,
  expandedDirectoriesAtom,
  fileExplorerRevealRequestAtom,
  reloadRevisionAtom,
  renamingRequestAtom,
} from "@renderer/store/fileExplorerStore";
import { currentFileAtom, currentFilePathAtom } from "@renderer/store/workspaceResourceStore";
import { useStore } from "jotai";
import type { FileItem } from "@shared/file-item";
import { PDF_NOTES_SUFFIX } from "@shared/explorer-pdf-notes";
import { workspaceMutationApi } from "./workspaceMutationApi";
import { isLargeTextFile } from "@shared/large-files";
import { isEditableFile, isPdfFile } from "@shared/mime-types";
import { getWorkspacePath } from "@renderer/config";
import { findDirectoryNode, generateNumberedName } from "./fileTreeUtils";
import { getExt, joinFsPath, stripLastExt } from "@shared/pathUtils";
import { saveDirtyFileBuffer } from "./dirtyFileBuffers";
import { useFileOpen } from "./useFileOpen";
import { notifyFileOperationError } from "./fileOperationNotifications";

interface UseFileCreateResult {
  createPdfNote: (pdf: FileItem) => Promise<void>;
  createNewFile: (folderPath?: string) => Promise<void>;
  createMarkdownFile: (
    directoryPath: string,
    filename: string,
    content: string,
    openAfterCreation: boolean,
    options?: { numberOnCollision?: boolean; openInNewTab?: boolean },
  ) => Promise<FileItem | null>;
}

/**
 * Creates a new note in a target folder and opens it in a dedicated tab.
 */
export const useFileCreate = (): UseFileCreateResult => {
  const store = useStore();
  const { open } = useFileOpen();

  const getFiles = () => store.get(fileTreeAtom);
  const requestReload = () => store.set(reloadRevisionAtom, (revision) => revision + 1);

  const saveCurrentFile = async () => {
    const currentFilename = store.get(currentFilePathAtom);
    const currentFile = store.get(currentFileAtom);

    if (!currentFilename) return true;
    if (!currentFile || !isEditableFile(currentFile.mimeType, currentFile.path) || isLargeTextFile(currentFile))
      return true;

    const buffer = store.get(fileBuffersByPathAtom)[currentFilename];
    return !buffer || (await saveDirtyFileBuffer(store, currentFilename, buffer.editorText)).success;
  };

  const createMarkdownFile = async (
    directoryPath: string,
    filename: string,
    content: string,
    openAfterCreation: boolean,
    options: { numberOnCollision?: boolean; openInNewTab?: boolean } = {},
  ) => {
    const openInNewTab = options.openInNewTab ?? true;
    if (!(await saveCurrentFile())) return null;

    const extension = getExt(filename);
    const baseName = stripLastExt(filename);
    let collisionIndex = 1;
    let created: Awaited<ReturnType<typeof createFile>>;
    do {
      const candidate = collisionIndex === 1 ? filename : `${baseName} ${collisionIndex}${extension}`;
      created = await createFile(directoryPath, candidate, content);
      collisionIndex += 1;
    } while (!created.success && created.error === "Destination file already exists" && options.numberOnCollision);
    if (!created.success) {
      notifyFileOperationError(store, "Could not create note", created.error, joinFsPath(directoryPath, filename));
      return null;
    }

    requestReload();
    if (openAfterCreation) await open(created.file, { openInNewTab, skipSave: true });
    return created.file;
  };

  const createNewFile = async (folderPath: string = getWorkspacePath()) => {
    let filename: string;
    const files = getFiles();

    if (folderPath === getWorkspacePath()) {
      filename = generateNumberedName(files, "Untitled", ".md");
    } else {
      const targetFolder = findDirectoryNode(files, folderPath);
      if (!targetFolder) return;

      filename = generateNumberedName(targetFolder.children || [], "Untitled", ".md");
    }

    const created = await createMarkdownFile(folderPath, filename, "", true);
    if (created && store.get(currentFilePathAtom) === created.path) {
      store.set(renamingRequestAtom, { filePath: created.path, target: "note-header" });
    }
  };

  const createPdfNote = async (pdf: FileItem) => {
    const generation = getWorkspaceTransitionGeneration();
    const root = getWorkspacePath();
    if (pdf.isDirectory || !isPdfFile(pdf.mimeType, pdf.path) || !(await saveCurrentFile())) return;
    const companionPath = `${pdf.path}${PDF_NOTES_SUFFIX}`;
    const companion = findDirectoryNode(getFiles(), companionPath);
    const filename = generateNumberedName(companion?.children ?? [], "Untitled", ".md");
    try {
      if (typeof window.api.createPdfNote !== "function")
        throw new Error("Restart obim to enable PDF notes operations.");
      const result = await workspaceMutationApi.createPdfNote({ pdfPath: pdf.path, filename, content: "" });
      if (!result.success) {
        notifyFileOperationError(store, "Could not create note", result.error, pdf.path);
        requestReload();
        return;
      }
      let snapshot: Awaited<ReturnType<Window["api"]["getExplorerSnapshot"]>> | undefined;
      try {
        snapshot = await window.api.getExplorerSnapshot();
      } catch {
        notifyFileOperationError(
          store,
          "Note created",
          "The note was saved. Refresh the explorer to see its location.",
          result.file.path,
        );
      }
      if (generation !== getWorkspaceTransitionGeneration() || root !== getWorkspacePath()) return;
      if (snapshot) store.set(fileTreeAtom, snapshot.items);
      const relativeCompanion = `${pdf.relativePath}${PDF_NOTES_SUFFIX}`;
      store.set(expandedDirectoriesAtom, (paths) => new Set([...paths, relativeCompanion]));
      store.set(fileExplorerRevealRequestAtom, { relativePath: result.file.relativePath });
      requestReload();
      await open(result.file, { openInNewTab: true, skipSave: true });
      store.set(renamingRequestAtom, { filePath: result.file.path, target: "note-header" });
    } catch (error) {
      requestReload();
      notifyFileOperationError(
        store,
        "Could not create note",
        error instanceof Error ? error.message : String(error),
        pdf.path,
      );
    }
  };
  return { createMarkdownFile, createNewFile, createPdfNote };
};
