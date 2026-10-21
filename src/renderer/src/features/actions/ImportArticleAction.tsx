import { IconPdfResearch } from "@renderer/shared/icons/IconPdfResearch";
import { IconFolder, IconSearch } from "@pierre/icons";
import { useSetAtom } from "jotai";
import { useRef, useState, type FormEvent } from "react";

import { getWorkspacePath } from "@renderer/config";
import { useFileOpen } from "@renderer/features/files/fileActions";
import { importExternalFiles } from "@renderer/features/files/workspaceFileService";
import { Button } from "@renderer/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@renderer/shared/ui/dialog";
import { Input } from "@renderer/shared/ui/input";
import { reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import { normalizePdfArticleReference } from "@shared/pdf-article-import";
import type { FileItem } from "@shared/file-item";
import { getRelativePathFromPath } from "@shared/pathUtils";

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export const ImportArticleAction = ({ onClose }: { onClose: () => void }) => {
  const requestReload = useSetAtom(reloadRevisionAtom);
  const notify = useSetAtom(addNotificationAtom);
  const { open } = useFileOpen();
  const localPdfInputRef = useRef<HTMLInputElement>(null);
  const [referenceInput, setReferenceInput] = useState("");
  const [operation, setOperation] = useState<"download" | "local" | "article-page" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [landingPage, setLandingPage] = useState<string | null>(null);
  const busy = operation !== null;

  const openImportedFileAction = (file: FileItem, workspacePath: string) => ({
    label: "Open PDF",
    onClick: async () => {
      if (getWorkspacePath() !== workspacePath) {
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.WARNING,
          title: "PDF belongs to another workspace",
          message: "Switch back to the workspace where you imported this PDF to open it.",
          path: file.path,
          timestamp: Date.now(),
        });
        return;
      }
      await open(file, { openInNewTab: true, focusEditor: true });
    },
  });

  const importLocalPdfs = async (files: File[]) => {
    if (!files.length || busy) return;
    if (files.some((file) => !/\.pdf$/iu.test(file.name))) {
      setError("Choose PDF files to import.");
      return;
    }
    const workspacePath = getWorkspacePath();
    setOperation("local");
    setError(null);
    try {
      const result = await importExternalFiles(files, workspacePath);
      if (result.importedPaths.length) {
        if (getWorkspacePath() === workspacePath) requestReload((revision) => revision + 1);
        const importedPath = result.importedPaths.length === 1 ? result.importedPaths[0] : null;
        const importedFile: FileItem | null = importedPath
          ? {
              id: importedPath,
              path: importedPath,
              relativePath: getRelativePathFromPath(importedPath, workspacePath),
              filename: importedPath.replaceAll("\\", "/").split("/").at(-1) ?? importedPath,
              isDirectory: false,
              mimeType: "application/pdf",
            }
          : null;
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.INFO,
          title: "PDFs imported",
          message: `${result.importedPaths.length} PDF${result.importedPaths.length === 1 ? "" : "s"} added to ${getWorkspacePath() === workspacePath ? "this" : "the original"} workspace.`,
          ...(importedFile ? { action: openImportedFileAction(importedFile, workspacePath), timeout: 0 } : {}),
          timestamp: Date.now(),
        });
      }
      if (result.errors.length) setError(result.errors.join("\n"));
      else onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setOperation(null);
    }
  };

  const downloadArticle = async () => {
    if (busy) return;
    const reference = normalizePdfArticleReference(referenceInput);
    if (!reference) {
      setError("Enter a valid DOI or arXiv link, such as https://arxiv.org/abs/1706.03762.");
      return;
    }
    if (typeof window.api.importPdfArticle !== "function") {
      setError("Article download is unavailable until Obim is restarted.");
      return;
    }
    const workspacePath = getWorkspacePath();
    setOperation("download");
    setError(null);
    try {
      const result = await window.api.importPdfArticle(reference.doi);
      if (!result.success) {
        if (result.landingPage) setLandingPage(result.landingPage);
        setError(result.error);
        return;
      }
      if (getWorkspacePath() === workspacePath) requestReload((revision) => revision + 1);
      notify({
        id: crypto.randomUUID(),
        level: NotificationLevel.INFO,
        title: "PDF downloaded",
        message: `${result.file.filename} was added to ${getWorkspacePath() === workspacePath ? "this" : "the original"} workspace.`,
        path: result.file.path,
        action: openImportedFileAction(result.file, workspacePath),
        timeout: 0,
        timestamp: Date.now(),
      });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setOperation(null);
    }
  };

  const openArticlePage = async () => {
    if (!landingPage || busy) return;
    setOperation("article-page");
    setError(null);
    try {
      const result = await window.api.openExternalLink(landingPage);
      if (!result.success) setError(result.error ?? "Could not open the article page. Try again.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setOperation(null);
    }
  };

  const submitDownload = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void downloadArticle();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="w-[min(30rem,calc(100vw-2rem))] gap-3 p-4" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Import article</DialogTitle>
          <DialogDescription>Copy PDFs from your computer, or download one by DOI or arXiv link.</DialogDescription>
        </DialogHeader>

        <div className="flex items-start justify-between gap-3 rounded-md border border-border p-3">
          <div className="flex items-start gap-2">
            <IconPdfResearch size={18} aria-hidden="true" className="mt-0.5 text-ui-control" />
            <div>
              <strong>From your computer</strong>
              <p className="text-ui-control">Choose PDF files to copy into this workspace.</p>
            </div>
          </div>
          <input
            ref={localPdfInputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            hidden
            aria-label="Choose PDF files"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void importLocalPdfs(files);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => localPdfInputRef.current?.click()}
          >
            <IconFolder size={15} aria-hidden="true" /> {operation === "local" ? "Importing…" : "Choose"}
          </Button>
        </div>

        <form className="space-y-2" onSubmit={submitDownload}>
          <label htmlFor="action-import-article-input" className="text-sm font-medium">
            DOI or arXiv
          </label>
          <div className="flex items-center gap-2">
            <div className="flex flex-1 items-center gap-2 rounded-md border border-border px-2 py-1.5">
              <IconSearch size={15} aria-hidden="true" className="text-ui-control" />
              <Input
                id="action-import-article-input"
                value={referenceInput}
                onChange={(event) => {
                  setReferenceInput(event.target.value);
                  setError(null);
                  setLandingPage(null);
                }}
                placeholder="10.1234/article-id or https://arxiv.org/abs/1706.03762"
                aria-label="DOI or arXiv article to download"
                disabled={busy}
                autoFocus
                className="border-0 p-0 shadow-none focus-visible:ring-0"
              />
            </div>
            <Button type="submit" size="sm" disabled={busy || !referenceInput.trim()}>
              {operation === "download" ? "Downloading…" : landingPage ? "Retry download" : "Download PDF"}
            </Button>
          </div>
        </form>

        {landingPage ? (
          <section
            aria-label="Article download recovery"
            className="space-y-3 rounded-md border border-[var(--border-default)] bg-[var(--surface-2)] p-3"
          >
            <div className="space-y-1 text-ui-body">
              <strong>PDF unavailable</strong>
              <p className="text-muted-foreground">
                Open the article page to download the PDF, then choose the downloaded file here. Your reference will
                stay in this dialog.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void openArticlePage()}>
                {operation === "article-page" ? "Opening…" : "Open article page"}
              </Button>
              <Button type="button" size="sm" disabled={busy} onClick={() => localPdfInputRef.current?.click()}>
                {operation === "local" ? "Importing…" : "Choose downloaded PDF"}
              </Button>
            </div>
          </section>
        ) : null}

        {error ? (
          <div role="alert" className="text-destructive text-sm">
            {error}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
