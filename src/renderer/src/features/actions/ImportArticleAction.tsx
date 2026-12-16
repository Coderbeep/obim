import { IconFolder, IconSearch } from "@pierre/icons";
import { useSetAtom } from "jotai";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { getWorkspacePath } from "@renderer/config";
import { useFileOpen } from "@renderer/features/files/useFileOpen";
import { importExternalFiles } from "@renderer/features/files/workspaceFileService";
import { Button } from "@renderer/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@renderer/shared/ui/dialog";
import { Alert, AlertTitle, AlertDescription } from "@renderer/shared/ui/alert";
import { Card, CardHeader, CardTitle, CardDescription, CardAction } from "@renderer/shared/ui/card";
import { FieldGroup, Field, FieldLabel } from "@renderer/shared/ui/field";
import { InputGroup, InputGroupInput, InputGroupAddon } from "@renderer/shared/ui/input-group";
import { reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
} from "@renderer/store/workspaceTransitionStore";
import { normalizePdfArticleReference } from "@shared/pdf-article-import";
import type { FileItem } from "@shared/file-item";
import { getRelativePathFromPath } from "@shared/pathUtils";

type Operation = "download" | "local" | "article-page";

const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

export const ImportArticleAction = ({ onClose }: { onClose: () => void }) => {
  const requestReload = useSetAtom(reloadRevisionAtom);
  const notify = useSetAtom(addNotificationAtom);
  const { open } = useFileOpen();
  const localPdfInputRef = useRef<HTMLInputElement>(null);
  const [referenceInput, setReferenceInput] = useState("");
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [landingPage, setLandingPage] = useState<string | null>(null);
  const busy = operation !== null;
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A dispatched write still belongs to the original folder. Only this dialog may present its result.
  const beginOperation = (kind: Operation) => {
    const workspacePath = getWorkspacePath();
    const generation = getWorkspaceTransitionGeneration();
    const current = () =>
      mounted.current && generation === getWorkspaceTransitionGeneration() && workspacePath === getWorkspacePath();
    setOperation(kind);
    setError(null);
    return { workspacePath, current };
  };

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
    if (!files.length || busy || isWorkspaceTransitionActive()) return;
    if (files.some((file) => !/\.pdf$/iu.test(file.name))) {
      setError("Choose PDF files to import.");
      return;
    }
    const { workspacePath, current } = beginOperation("local");
    try {
      const result = await importExternalFiles(files, workspacePath);
      if (!current()) return;
      if (result.importedPaths.length) {
        requestReload((revision) => revision + 1);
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
          message: `${result.importedPaths.length} PDF${result.importedPaths.length === 1 ? "" : "s"} added to this workspace.`,
          ...(importedFile ? { action: openImportedFileAction(importedFile, workspacePath), timeout: 0 } : {}),
          timestamp: Date.now(),
        });
      }
      if (result.errors.length) setError(result.errors.join("\n"));
      else onClose();
    } catch (cause) {
      if (current()) setError(errorMessage(cause));
    } finally {
      setOperation(null);
    }
  };

  const downloadArticle = async () => {
    if (busy || isWorkspaceTransitionActive()) return;
    const reference = normalizePdfArticleReference(referenceInput);
    if (!reference) {
      setError("Enter a valid DOI or arXiv link, such as https://arxiv.org/abs/1706.03762.");
      return;
    }
    if (typeof window.api.importPdfArticle !== "function") {
      setError("Article download is unavailable until Obim is restarted.");
      return;
    }
    const { workspacePath, current } = beginOperation("download");
    try {
      const result = await window.api.importPdfArticle(reference.doi);
      if (!current()) return;
      if (!result.success) {
        if (result.landingPage) setLandingPage(result.landingPage);
        setError(result.error);
        return;
      }
      requestReload((revision) => revision + 1);
      notify({
        id: crypto.randomUUID(),
        level: NotificationLevel.INFO,
        title: "PDF downloaded",
        message: `${result.file.filename} was added to this workspace.`,
        path: result.file.path,
        action: openImportedFileAction(result.file, workspacePath),
        timeout: 0,
        timestamp: Date.now(),
      });
      onClose();
    } catch (cause) {
      if (current()) setError(errorMessage(cause));
    } finally {
      setOperation(null);
    }
  };

  const openArticlePage = async () => {
    if (!landingPage || busy || isWorkspaceTransitionActive()) return;
    const { current } = beginOperation("article-page");
    try {
      const result = await window.api.openExternalLink(landingPage);
      if (current() && !result.success) setError(result.error ?? "Could not open the article page. Try again.");
    } catch (cause) {
      if (current()) setError(errorMessage(cause));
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
      <DialogContent className="w-[min(34rem,calc(100vw-2rem))]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Import article</DialogTitle>
          <DialogDescription>Copy PDFs from your computer, or download one by DOI or arXiv link.</DialogDescription>
        </DialogHeader>

        <Card className="py-4">
          <CardHeader className="px-4">
            <CardTitle>From your computer</CardTitle>
            <CardDescription>Choose PDF files to copy into this workspace.</CardDescription>
            <CardAction>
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
                <IconFolder data-icon="inline-start" aria-hidden="true" />{" "}
                {operation === "local" ? "Importing…" : "Choose"}
              </Button>
            </CardAction>
          </CardHeader>
        </Card>

        <form onSubmit={submitDownload}>
          <FieldGroup>
            <Field data-disabled={busy} data-invalid={Boolean(error)}>
              <FieldLabel htmlFor="action-import-article-input">DOI or arXiv</FieldLabel>
              <div className="flex items-center gap-2">
                <InputGroup>
                  <InputGroupAddon>
                    <IconSearch aria-hidden="true" />
                  </InputGroupAddon>
                  <InputGroupInput
                    id="action-import-article-input"
                    value={referenceInput}
                    onChange={(event) => {
                      setReferenceInput(event.target.value);
                      setError(null);
                      setLandingPage(null);
                    }}
                    placeholder="10.1234/article-id or https://arxiv.org/abs/1706.03762"
                    aria-label="DOI or arXiv article to download"
                    aria-invalid={Boolean(error)}
                    disabled={busy}
                    autoFocus
                  />
                </InputGroup>
                <Button type="submit" disabled={busy || !referenceInput.trim()}>
                  {operation === "download" ? "Downloading…" : landingPage ? "Retry download" : "Download PDF"}
                </Button>
              </div>
            </Field>
          </FieldGroup>
        </form>

        {landingPage ? (
          <Alert role="region" aria-label="Article download recovery">
            <AlertTitle>PDF unavailable</AlertTitle>
            <AlertDescription>
              <p>
                Open the article page to download the PDF, then choose the downloaded file here. Your reference will
                stay in this dialog.
              </p>
              <div className="flex flex-wrap gap-2 mt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void openArticlePage()}
                >
                  {operation === "article-page" ? "Opening…" : "Open article page"}
                </Button>
                <Button type="button" size="sm" disabled={busy} onClick={() => localPdfInputRef.current?.click()}>
                  {operation === "local" ? "Importing…" : "Choose downloaded PDF"}
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        ) : null}

        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};
