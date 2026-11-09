import type { FileOperationResult } from "@shared/file-operations";
import { markdownSourceLinks, rewriteMarkdownSourceLinkDestinations } from "@shared/markdown-link-source";
import { decodePdfWorkspaceUriPath, pdfWikiDestination, pdfWorkspaceDestination } from "@shared/pdf-reference";
import { fileTreeAtom } from "@renderer/store/fileExplorerStore";
import { resolvePdfWorkspaceLink } from "./workspaceFileResolver";
import { stageExternalFileEditAtom, settleExternalFileEditAtom } from "@renderer/store/fileLifecycleStore";
import { fileBuffersByPathAtom, hasPdfLinkConflicts, pdfLinkConflict } from "@renderer/store/fileBufferStore";
import { createStore } from "jotai";

import { runFileOperation, persistReconciledFile, saveDirtyFileBuffer } from "./dirtyFileBuffers";
import { readTextFile } from "./workspaceFileService";

/** Repairs one explicitly chosen source occurrence; repeated destinations need an in-note edit. */
export const repairPdfReferenceTarget = async (
  store: ReturnType<typeof createStore>,
  notePath: string,
  destination: string,
  targetPath: string,
): Promise<{ success: true } | { success: false; error: string }> => {
  return runFileOperation<FileOperationResult<{ needsSave?: boolean }>>(notePath, async () => {
    let existing = store.get(fileBuffersByPathAtom)[notePath];
    const loaded = existing ? null : await readTextFile(notePath);
    if (loaded && !loaded.success) return loaded;
    existing = store.get(fileBuffersByPathAtom)[notePath];
    const source = existing?.editorText ?? loaded?.content;
    const version = existing?.version ?? loaded?.version;
    if (source === undefined || !version) return { success: false, error: "The source note has no save version." };
    const tree = store.get(fileTreeAtom);
    const captured = pdfLinkConflict(existing, destination);
    const resolved = resolvePdfWorkspaceLink(destination, tree, notePath);
    const chosen = resolvePdfWorkspaceLink(pdfWorkspaceDestination(targetPath, destination), tree, notePath);
    if (
      (captured
        ? !captured.candidates.includes(targetPath)
        : resolved.status !== "ambiguous" || !resolved.candidates.includes(targetPath)) ||
      chosen.status !== "resolved"
    )
      return { success: false, error: "The PDF choices changed. Open the link again before repairing it." };
    const projection = markdownSourceLinks(source);
    const selected = projection.links.filter((link) => !link.image && link.destination === destination);
    if (selected.length !== 1)
      return {
        success: false,
        error: "This destination occurs more than once or changed. Edit the intended link in the note.",
      };
    const canonical = pdfWorkspaceDestination(targetPath, destination);
    const selectedLink = selected[0];
    const hash = canonical.lastIndexOf("#");
    const literalPath = decodePdfWorkspaceUriPath(hash < 0 ? canonical : canonical.slice(0, hash));
    const wikiTarget = literalPath === null ? null : `${literalPath}${hash < 0 ? "" : canonical.slice(hash)}`;
    const wikiFallback = selectedLink.syntax === "wiki" && (!wikiTarget || !pdfWikiDestination(wikiTarget));
    const next = wikiFallback
      ? source.slice(0, selectedLink.from) +
        `[${selectedLink.label.replace(/[\\`*_{}[\]()#+\-.!<>|&$~]/g, "\\$&")}](${canonical})` +
        source.slice(selectedLink.to)
      : rewriteMarkdownSourceLinkDestinations(source, projection, selected, (raw) =>
          selectedLink.syntax === "wiki"
            ? wikiTarget!
            : raw.includes("\\&")
              ? canonical.replaceAll("&", "\\&")
              : raw.includes("&amp;")
                ? canonical.replaceAll("&", "&amp;")
                : canonical,
        );
    const staged = existing
      ? store.set(stageExternalFileEditAtom, {
          path: notePath,
          expectedText: source,
          nextText: next,
          allowPdfLinkConflictRepair: Boolean(captured),
        })
      : false;
    if (existing && !staged) return { success: false, error: "The source note changed while repairing its link." };
    if (captured) {
      // Keep each explicit choice as a dirty draft until all pending identities have been repaired.
      if (hasPdfLinkConflicts(store.get(fileBuffersByPathAtom)[notePath])) return { success: true };
      return { success: true, needsSave: true };
    }
    const result = await persistReconciledFile(store, notePath, next, existing?.savedText ?? source, version);
    if (staged)
      store.set(settleExternalFileEditAtom, {
        path: notePath,
        expectedText: source,
        nextText: result.success ? result.content : next,
        success: result.success,
        ...(result.success ? { version: result.version } : {}),
      });
    return result.success ? { success: true } : result;
  }).then(async (result) => {
    if (result.success && "needsSave" in result) {
      const buffer = store.get(fileBuffersByPathAtom)[notePath];
      return buffer
        ? saveDirtyFileBuffer(store, notePath, buffer.editorText)
        : { success: false as const, error: "The source note closed during repair." };
    }
    return result;
  });
};
