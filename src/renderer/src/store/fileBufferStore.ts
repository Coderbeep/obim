import { isWorkspaceTransitionActive } from "./workspaceTransitionStore";
import { atom } from "jotai";
import { selectAtom } from "jotai/utils";
import { currentFilePathAtom } from "./workspaceResourceStore";
import type { WorkspaceFileVersion } from "@shared/file-item";
import { resolvePdfWorkspaceDestination, isPdfWorkspaceDestination } from "@shared/pdf-workspace-destination";
import { joinFsPath } from "@shared/pathUtils";
import { markdownSourceLinks } from "@shared/markdown-link-source";
import { fileSaveStatesByPathAtom } from "./fileSaveStore";
import { rewriteNoteLinks, type AmbiguousMovedPdfLink } from "@shared/note-link-updates";
import { isMarkdownFile } from "@shared/mime-types";
import type { NoteLinkMovePaths, NoteLinkUpdate } from "@shared/file-operations";

export interface FileBufferState {
  savedText: string;
  editorText: string;
  version?: WorkspaceFileVersion;
  /** Transient identities captured for ambiguous links typed after move preflight. */
  pdfLinkConflicts?: AmbiguousMovedPdfLink[];
}

export const PDF_LINK_CONFLICT_MESSAGE =
  "A PDF link typed during the move has more than one possible target. Open the underlined link and choose Repair this link, or edit its destination before saving.";
export const pdfLinkConflict = (buffer: FileBufferState | undefined, destination: string) =>
  buffer?.pdfLinkConflicts?.find((conflict) => conflict.destination === destination);
export const hasPdfLinkConflicts = (buffer: FileBufferState | undefined) => Boolean(buffer?.pdfLinkConflicts?.length);

export const EMPTY_BUFFER: FileBufferState = { savedText: "", editorText: "" };

const buffersAtom = atom<Record<string, FileBufferState>>({});
/** A committed link transaction owns the frozen, saved snapshots of all open notes. */
export const applyNoteLinkUpdatesAtom = atom(null, (get, set, updates: NoteLinkUpdate[]) => {
  const buffers = { ...get(buffersAtom) };
  for (const update of updates) {
    const buffer = buffers[update.path];
    if (!buffer || buffer.savedText !== update.previousContent) continue;
    buffers[update.path] = {
      ...buffer,
      savedText: update.content,
      editorText: buffer.editorText === update.previousContent ? update.content : buffer.editorText,
      version: update.version,
    };
  }
  set(buffersAtom, buffers);
});
/** Rewrites the latest draft, including typing accepted while the disk transaction was running. */
export const applyBackgroundNoteLinkMoveAtom = atom(
  null,
  (
    get,
    set,
    {
      updates,
      move,
      root,
      beforeSources,
      authoredPaths,
    }: {
      updates: NoteLinkUpdate[];
      move: NoteLinkMovePaths;
      root: string;
      beforeSources?: ReadonlyMap<string, string>;
      authoredPaths?: ReadonlyMap<string, string>;
    },
  ) => {
    const previous = get(buffersAtom);
    const buffers = { ...previous };
    for (const update of updates) {
      const buffer = buffers[update.path];
      if (!buffer || buffer.savedText !== update.previousContent) continue;
      buffers[update.path] = { ...buffer, savedText: update.content, version: update.version };
    }
    const remap = new Map(move.beforePaths.map((path, index) => [path, move.afterPaths[index]]));
    for (const [path, buffer] of Object.entries(buffers)) {
      if (!isMarkdownFile(null, path)) continue;
      const sourceAfter = path.slice(root.replace(/\/$/, "").length + 1);
      const index = move.afterPaths.indexOf(sourceAfter);
      if (index < 0) continue;
      const conflicts = [...(buffer.pdfLinkConflicts ?? [])];
      const sourceBefore = move.beforePaths[index];
      const baseline = beforeSources?.get(joinFsPath(root, sourceBefore)) ?? previous[path].savedText;
      const current = previous[path].editorText;
      // The displayed path changes optimistically. Only destinations outside the changed source
      // region can be proven to belong to the previous folder; new links use the displayed folder.
      let prefix = 0;
      while (prefix < baseline.length && prefix < current.length && baseline[prefix] === current[prefix]) prefix++;
      let suffix = 0;
      while (
        suffix < baseline.length - prefix &&
        suffix < current.length - prefix &&
        baseline[baseline.length - suffix - 1] === current[current.length - suffix - 1]
      )
        suffix++;
      const original = markdownSourceLinks(baseline).links;
      const contexts = new Map<string, Set<"before" | "after" | "uncertain">>();
      for (const link of markdownSourceLinks(current).links) {
        if (!isPdfWorkspaceDestination(link.destination)) continue;
        const span = link.destinationSpan;
        const unchanged = span.to <= prefix || span.from >= current.length - suffix;
        const context = unchanged
          ? "before"
          : original.some((old) => old.destination === link.destination)
            ? "uncertain"
            : "after";
        const values = contexts.get(link.destination) ?? new Set();
        values.add(context);
        contexts.set(link.destination, values);
      }
      const authoredBefore = move.beforePaths.map((value) => authoredPaths?.get(value) ?? value);
      const authoredSource = authoredPaths?.get(sourceBefore) ?? sourceAfter;
      const authoredRemap = new Map(authoredBefore.map((value, index) => [value, move.afterPaths[index]]));
      const afterAuthored = new Set<string>();
      const skip = new Set(conflicts.map((conflict) => conflict.destination));
      const capture = (destination: string, candidates: string[]) => {
        if (!conflicts.some((conflict) => conflict.destination === destination))
          conflicts.push({ destination, candidates: [...new Set(candidates)].sort() });
        skip.add(destination);
      };
      for (const [destination, contextsForLink] of contexts) {
        if (skip.has(destination) || (contextsForLink.size === 1 && contextsForLink.has("before"))) continue;
        const before = resolvePdfWorkspaceDestination(destination, {
          paths: move.beforePaths,
          sourcePath: sourceBefore,
          workspaceRoot: root,
        });
        const after = resolvePdfWorkspaceDestination(destination, {
          paths: authoredBefore,
          sourcePath: authoredSource,
          workspaceRoot: root,
        });
        const candidates = [
          ...(before.status === "resolved"
            ? [remap.get(before.path) ?? before.path]
            : before.status === "ambiguous"
              ? before.candidates.map((value) => remap.get(value) ?? value)
              : []),
          ...(after.status === "resolved"
            ? [authoredRemap.get(after.path) ?? after.path]
            : after.status === "ambiguous"
              ? after.candidates.map((value) => authoredRemap.get(value) ?? value)
              : []),
        ];
        const affectedAmbiguity =
          before.status === "ambiguous" &&
          (sourceBefore !== sourceAfter || before.candidates.some((value) => remap.get(value) !== value));
        if (
          affectedAmbiguity ||
          (sourceBefore !== sourceAfter &&
            (contextsForLink.has("uncertain") || contextsForLink.size > 1) &&
            new Set(candidates).size > 1)
        )
          capture(destination, candidates);
        else if (contextsForLink.size === 1 && contextsForLink.has("after")) afterAuthored.add(destination);
      }
      const editorText = rewriteNoteLinks(current, {
        ...move,
        sourceBefore: move.beforePaths[index],
        sourceAfter,
        skipPdfDestinations: skip,
        pdfContext: (destination) =>
          afterAuthored.has(destination)
            ? { beforePaths: authoredBefore, afterPaths: move.afterPaths, sourceBefore: authoredSource, sourceAfter }
            : undefined,
        onAmbiguousPdf: (link) => {
          const contextRemap = afterAuthored.has(link.destination) ? authoredRemap : remap;
          capture(
            link.destination,
            link.candidates.map((candidate) => contextRemap.get(candidate) ?? candidate),
          );
        },
      });
      buffers[path] = { ...buffer, editorText, ...(conflicts.length ? { pdfLinkConflicts: conflicts } : {}) };
    }
    // Publish persisted versions, rebased typing and unresolved identities as one buffer transaction.
    set(buffersAtom, buffers);
    set(fileSaveStatesByPathAtom, (states) => ({
      ...states,
      ...Object.fromEntries(
        Object.entries(buffers)
          .filter(([, buffer]) => hasPdfLinkConflicts(buffer))
          .map(([path]) => [path, { phase: "error" as const, message: PDF_LINK_CONFLICT_MESSAGE }]),
      ),
    }));
  },
);
type BufferUpdate =
  Record<string, FileBufferState> | ((buffers: Record<string, FileBufferState>) => Record<string, FileBufferState>);
export const fileBuffersByPathAtom = atom(
  (get) => get(buffersAtom),
  (get, set, update: BufferUpdate) => {
    const previous = get(buffersAtom);
    let next = typeof update === "function" ? update(previous) : update;
    if (isWorkspaceTransitionActive()) {
      next = Object.fromEntries(
        Object.entries(next).flatMap(([path, buffer]) => {
          const old = previous[path];
          if (old && old.editorText !== buffer.editorText) return [[path, { ...buffer, editorText: old.editorText }]];
          if (!old && buffer.editorText !== buffer.savedText && !Object.values(previous).includes(buffer)) return [];
          return [[path, buffer]];
        }),
      );
    }
    next = Object.fromEntries(
      Object.entries(next).map(([path, buffer]) => {
        if (!buffer.pdfLinkConflicts?.length || previous[path]?.editorText === buffer.editorText) return [path, buffer];
        const destinations = new Set(markdownSourceLinks(buffer.editorText).links.map((link) => link.destination));
        const conflicts = buffer.pdfLinkConflicts.filter((conflict) => destinations.has(conflict.destination));
        return conflicts.length === buffer.pdfLinkConflicts.length
          ? [path, buffer]
          : [path, { ...buffer, pdfLinkConflicts: conflicts.length ? conflicts : undefined }];
      }),
    );
    set(buffersAtom, next);
  },
);

// Stable identities survive edits and path remapping without becoming persisted document data.
export const fileBufferIdentitiesAtom = atom<Record<string, object>>({});

export const createEditorTextAtom = (filePath: string) =>
  selectAtom(fileBuffersByPathAtom, (buffers) => buffers[filePath]?.editorText ?? "");

const currentBufferAtom = atom((get) => {
  const currentFilePath = get(currentFilePathAtom);
  if (!currentFilePath) return EMPTY_BUFFER;
  return get(fileBuffersByPathAtom)[currentFilePath] ?? EMPTY_BUFFER;
});

export const noteTextAtom = atom(
  (get) => get(currentBufferAtom).savedText,
  (get, set, value: string) => {
    const currentFilePath = get(currentFilePathAtom);
    if (!currentFilePath) return;

    set(fileBuffersByPathAtom, (prev) => {
      const previousBuffer = prev[currentFilePath] ?? EMPTY_BUFFER;
      return {
        ...prev,
        [currentFilePath]: {
          ...previousBuffer,
          savedText: value,
        },
      };
    });
  },
);

export const editorNoteTextAtom = atom(
  (get) => get(currentBufferAtom).editorText,
  (get, set, value: string) => {
    const currentFilePath = get(currentFilePathAtom);
    if (!currentFilePath) return;

    set(fileBuffersByPathAtom, (prev) => {
      const previousBuffer = prev[currentFilePath] ?? EMPTY_BUFFER;
      return {
        ...prev,
        [currentFilePath]: {
          ...previousBuffer,
          editorText: value,
        },
      };
    });
  },
);
