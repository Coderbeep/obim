import {
  markdownSourceLinks,
  recolorMarkdownSourceLinks,
  rewriteMarkdownSourceLinkDestinations,
} from "@shared/markdown-link-source";
import { parsePdfDestination, serializePdfTextSelection, scopedPdfWorkspaceDestination } from "@shared/pdf-reference";
import { fileTreeAtom } from "@renderer/store/fileExplorerStore";
import { resolvePdfWorkspaceLink } from "./workspaceFileResolver";
import { stageExternalFileEditAtom, settleExternalFileEditAtom } from "@renderer/store/fileLifecycleStore";
import {
  fileBuffersByPathAtom,
  hasPdfLinkConflicts,
  pdfLinkConflict,
  PDF_LINK_CONFLICT_MESSAGE,
} from "@renderer/store/fileBufferStore";
import type { PdfReferenceColor } from "@renderer/shared/pdfReference";
import type { IndexedPdfReference } from "@shared/workspace-index";
import { createStore } from "jotai";

import { saveDirtyFileBuffer } from "./dirtyFileBuffers";
import { readTextFile, saveFile } from "./workspaceFileService";

/** A compatibility helper for one parsed occurrence; ambiguity fails without guessing. */
export const recolorPdfReferenceSource = (
  source: string,
  reference: IndexedPdfReference,
  color: PdfReferenceColor,
): string | null => {
  const projection = markdownSourceLinks(source);
  const matches = projection.links.filter((link) => !link.image && link.destination === reference.destination);
  const onLine = matches.filter((link) => link.line === reference.line);
  const candidates = onLine.length ? onLine : matches;
  if (candidates.length !== 1) return null;
  return recolorMarkdownSourceLinks(source, projection, candidates, color);
};

/** Persists all matching links in one note with one version-aware write. */
const recolorNoteReferences = async (
  store: ReturnType<typeof createStore>,
  references: readonly IndexedPdfReference[],
  color: PdfReferenceColor,
): Promise<{ success: true; changed: boolean } | { success: false; error: string }> => {
  const notePath = references[0]?.notePath;
  if (!notePath || references.some((reference) => reference.notePath !== notePath))
    return { success: false, error: "References must belong to one note." };
  let existing = store.get(fileBuffersByPathAtom)[notePath];
  const loaded = existing ? null : await readTextFile(notePath);
  if (loaded && !loaded.success) return { success: false, error: loaded.error };
  // A note may have opened, or gained a newer draft, while the disk read was pending.
  existing = store.get(fileBuffersByPathAtom)[notePath];
  const source = existing?.editorText ?? loaded?.content;
  const version = existing?.version ?? loaded?.version;
  if (source === undefined || !version) return { success: false, error: "The source note has no save version." };
  if (hasPdfLinkConflicts(existing)) return { success: false, error: PDF_LINK_CONFLICT_MESSAGE };
  const tree = store.get(fileTreeAtom);
  const targets = references.flatMap((reference) => {
    const parsed = parsePdfDestination(reference.destination);
    const resolved = resolvePdfWorkspaceLink(reference.destination, tree, notePath);
    return parsed?.selection && resolved.status === "resolved"
      ? [{ path: resolved.path, page: parsed.page, range: serializePdfTextSelection(parsed.selection) }]
      : [];
  });
  const projection = markdownSourceLinks(source);
  const selected = projection.links.filter((link) => {
    if (link.image) return false;
    const parsed = parsePdfDestination(link.destination);
    if (!parsed?.selection) return false;
    const resolved = resolvePdfWorkspaceLink(link.destination, tree, notePath);
    return (
      resolved.status === "resolved" &&
      targets.some(
        (target) =>
          target.path === resolved.path &&
          target.page === parsed.page &&
          target.range === serializePdfTextSelection(parsed.selection!),
      )
    );
  });
  if (!selected.length)
    return {
      success: false,
      error: "The PDF references changed or their target is ambiguous. Open the note to repair the link.",
    };
  const next = recolorMarkdownSourceLinks(source, projection, selected, color);
  if (next === source) return { success: true, changed: false };
  const staged = existing
    ? store.set(stageExternalFileEditAtom, {
        path: notePath,
        expectedText: source,
        nextText: next,
      })
    : false;
  if (existing && !staged) return { success: false, error: "The source note changed while updating its link." };
  const result = await saveFile(notePath, next, version);
  if (staged)
    store.set(settleExternalFileEditAtom, {
      path: notePath,
      expectedText: source,
      nextText: next,
      success: result.success,
      ...(result.success ? { version: result.version } : {}),
    });
  return result.success ? { success: true, changed: true } : { success: false, error: result.error };
};

/** Updates all links to one PDF passage, counting only notes whose content changed. */
export const recolorPdfReferences = async (
  store: ReturnType<typeof createStore>,
  references: readonly IndexedPdfReference[],
  color: PdfReferenceColor,
): Promise<{ updatedNotes: number; failures: { notePath: string; error: string }[] }> => {
  const byNote = new Map<string, IndexedPdfReference[]>();
  for (const reference of references)
    byNote.set(reference.notePath, [...(byNote.get(reference.notePath) ?? []), reference]);
  let updatedNotes = 0;
  const failures: { notePath: string; error: string }[] = [];
  for (const [notePath, noteReferences] of byNote) {
    try {
      const result = await recolorNoteReferences(store, noteReferences, color);
      if (!result.success) failures.push({ notePath, error: result.error });
      else if (result.changed) updatedNotes += 1;
    } catch (error) {
      failures.push({ notePath, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return { updatedNotes, failures };
};

/** Repairs one explicitly chosen source occurrence; repeated destinations need an in-note edit. */
export const repairPdfReferenceTarget = async (
  store: ReturnType<typeof createStore>,
  notePath: string,
  destination: string,
  targetPath: string,
): Promise<{ success: true } | { success: false; error: string }> => {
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
  const chosen = resolvePdfWorkspaceLink(scopedPdfWorkspaceDestination(targetPath, destination), tree, notePath);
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
  const canonical = scopedPdfWorkspaceDestination(targetPath, destination);
  const next = rewriteMarkdownSourceLinkDestinations(source, projection, selected, (raw) =>
    raw.includes("\\&")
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
    return saveDirtyFileBuffer(store, notePath, next);
  }
  const result = await saveFile(notePath, next, version);
  if (staged)
    store.set(settleExternalFileEditAtom, {
      path: notePath,
      expectedText: source,
      nextText: next,
      success: result.success,
      ...(result.success ? { version: result.version } : {}),
    });
  return result.success ? { success: true } : result;
};
