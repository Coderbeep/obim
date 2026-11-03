import { createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";
import { saveDirtyFileBuffer, saveDirtyFileBuffers } from "../src/renderer/src/features/files/dirtyFileBuffers";
import {
  applyBackgroundNoteLinkMoveAtom,
  fileBuffersByPathAtom,
  hasPdfLinkConflicts,
  PDF_LINK_CONFLICT_MESSAGE,
} from "../src/renderer/src/store/fileBufferStore";
import { stageExternalFileEditAtom } from "../src/renderer/src/store/fileLifecycleStore";
import { beginWorkspaceTransition } from "../src/renderer/src/store/workspaceTransitionStore";
import { resolvePdfWorkspaceDestination } from "../src/shared/pdf-workspace-destination";
import { markdownSourceLinks } from "../src/shared/markdown-link-source";

vi.mock("../src/renderer/src/features/files/workspaceFileService", () => ({ saveFile: vi.fn() }));

const root = "/workspace";
const note = `${root}/Notes/n.md`;
const opened = { id: "opened", mtimeMs: 1, sizeBytes: 5 };
const rewritten = { id: "rewritten", mtimeMs: 2, sizeBytes: 25 };
const seed = (savedText = "Existing text\r\n", editorText = `${savedText}[new](Paper.pdf#page=1)\r\n`) => {
  const store = createStore();
  store.set(fileBuffersByPathAtom, { [note]: { savedText, editorText, version: opened } });
  return store;
};

describe("PDF links authored during background moves", () => {
  it("quarantines wiki PDF identities across a note move and clears them after a literal target repair", () => {
    const before = "Notes/n.md";
    const after = "Archive/n.md";
    const path = `${root}/${after}`;
    const target = "./My paper.pdf#page=1&annotation=123R";
    const canonical = "./My%20paper.pdf#page=1&annotation=123R";
    const original = `[[${target}|First]]\n`;
    const draft = `${original}[[${target}|Second]]\n`;
    const store = createStore();
    store.set(fileBuffersByPathAtom, { [path]: { savedText: original, editorText: draft, version: opened } });
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: [],
      root,
      move: {
        beforePaths: [before, "Notes/My paper.pdf", "Archive/My paper.pdf"],
        afterPaths: [after, "Notes/My paper.pdf", "Archive/My paper.pdf"],
        workspaceRoot: root,
      },
      beforeSources: new Map([[`${root}/${before}`, original]]),
    });
    expect(store.get(fileBuffersByPathAtom)[path]).toMatchObject({
      editorText: draft,
      pdfLinkConflicts: [{ destination: canonical, candidates: ["Archive/My paper.pdf", "Notes/My paper.pdf"] }],
    });
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      [path]: { ...buffers[path], editorText: draft.replaceAll(target, "Notes/My paper.pdf#page=1&annotation=123R") },
    }));
    expect(hasPdfLinkConflicts(store.get(fileBuffersByPathAtom)[path])).toBe(false);
  });

  it("resolves a newly authored explicit relative link in the optimistically displayed folder", () => {
    const before = "Notes/n.md";
    const after = "Archive/n.md";
    const path = `${root}/${after}`;
    const original = "Keep this text\n";
    const draft = `${original}[new](./Paper.pdf#page=1&selection=new)\n`;
    const store = createStore();
    store.set(fileBuffersByPathAtom, { [path]: { savedText: original, editorText: draft, version: opened } });
    const pathsBefore = [before, "Notes/Paper.pdf", "Archive/Paper.pdf"];
    const pathsAfter = [after, "Notes/Paper.pdf", "Archive/Paper.pdf"];
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: [],
      move: { beforePaths: pathsBefore, afterPaths: pathsAfter, workspaceRoot: root },
      root,
      beforeSources: new Map([[`${root}/${before}`, original]]),
    });
    const result = store.get(fileBuffersByPathAtom)[path];
    expect(result.editorText).toBe(draft);
    expect(hasPdfLinkConflicts(result)).toBe(false);
    const link = markdownSourceLinks(result.editorText).links[0];
    expect(
      resolvePdfWorkspaceDestination(link.destination, {
        paths: pathsAfter,
        sourcePath: after,
        workspaceRoot: root,
      }),
    ).toEqual({ status: "resolved", path: "Archive/Paper.pdf" });
  });

  it("quarantines conflicting current relative links until an explicit repair", async () => {
    const before = "Notes/n.md";
    const after = "Archive/n.md";
    const path = `${root}/${after}`;
    const relative = "./Paper.pdf#page=1&selection=0,0,0,4";
    const original = `[old](${relative})\n`;
    const draft = `${original}[new](${relative})\n`;
    const store = createStore();
    store.set(fileBuffersByPathAtom, { [path]: { savedText: original, editorText: draft, version: opened } });
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: [],
      root,
      move: {
        beforePaths: [before, "Notes/Paper.pdf", "Archive/Paper.pdf"],
        afterPaths: [after, "Notes/Paper.pdf", "Archive/Paper.pdf"],
        workspaceRoot: root,
      },
      beforeSources: new Map([[`${root}/${before}`, original]]),
    });
    expect(store.get(fileBuffersByPathAtom)[path]).toMatchObject({
      editorText: draft,
      pdfLinkConflicts: [{ destination: relative, candidates: ["Archive/Paper.pdf", "Notes/Paper.pdf"] }],
    });
    const save = vi.fn().mockResolvedValue({ success: true, version: rewritten });
    expect(await saveDirtyFileBuffer(store, path, draft, save)).toEqual({
      success: false,
      error: PDF_LINK_CONFLICT_MESSAGE,
    });
    expect(save).not.toHaveBeenCalled();
    const corrected = draft.replaceAll(relative, "Notes/Paper.pdf#page=1&selection=0,0,0,4");
    expect(store.set(stageExternalFileEditAtom, { path, expectedText: draft, nextText: corrected })).toBe(false);
    expect(
      store.set(stageExternalFileEditAtom, {
        path,
        expectedText: draft,
        nextText: corrected,
        allowPdfLinkConflictRepair: true,
      }),
    ).toBe(true);
    expect(hasPdfLinkConflicts(store.get(fileBuffersByPathAtom)[path])).toBe(false);
    expect((await saveDirtyFileBuffer(store, path, corrected, save)).success).toBe(true);
    expect(save).toHaveBeenCalledExactlyOnceWith(path, corrected, opened);
  });

  it("rebases a new relative link from the provisional displayed path to a collision-renamed PDF", () => {
    const original = "Before the move\n";
    const path = `${root}/Archive/n-1.md`;
    const draft = `${original}[new](./Paper.pdf#page=1&selection=new)\n`;
    const store = createStore();
    store.set(fileBuffersByPathAtom, { [path]: { savedText: original, editorText: draft, version: opened } });
    const pathsAfter = ["Archive/n-1.md", "Archive/Paper-1.pdf"];
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: [],
      root,
      move: {
        beforePaths: ["Notes/n.md", "Notes/Paper.pdf"],
        afterPaths: pathsAfter,
        workspaceRoot: root,
      },
      beforeSources: new Map([[note, original]]),
      authoredPaths: new Map([
        ["Notes/n.md", "Archive/n.md"],
        ["Notes/Paper.pdf", "Archive/Paper.pdf"],
      ]),
    });
    const result = store.get(fileBuffersByPathAtom)[path];
    expect(result.editorText).toBe(`${original}[new](./Paper-1.pdf#page=1&selection=new)\n`);
    expect(hasPdfLinkConflicts(result)).toBe(false);
    expect(
      resolvePdfWorkspaceDestination(markdownSourceLinks(result.editorText).links[0].destination, {
        paths: pathsAfter,
        sourcePath: "Archive/n-1.md",
        workspaceRoot: root,
      }),
    ).toEqual({ status: "resolved", path: "Archive/Paper-1.pdf" });
  });

  it("saves the immutable pre-projection snapshot while preserving edits made before the flush starts", async () => {
    const original = "Before optimistic path projection\n";
    const draft = `${original}[after projection](./Paper.pdf#page=1)\n`;
    const store = seed(original, draft);
    const save = vi.fn().mockResolvedValue({ success: true, version: rewritten });
    // The snapshot already equals disk. A later draft must remain dirty rather than being flushed
    // into the backend transaction under the previous source folder.
    expect(
      await saveDirtyFileBuffers(
        store,
        () => true,
        save,
        true,
        () => original,
      ),
    ).toEqual({ success: true });
    expect(save).not.toHaveBeenCalled();
    expect(store.get(fileBuffersByPathAtom)[note]).toEqual({ savedText: original, editorText: draft, version: opened });
  });

  it("persists an already-dirty pre-projection snapshot without adopting newer typing as saved", async () => {
    const original = "Dirty before path projection\n";
    const draft = `${original}[after projection](./Paper.pdf#page=1)\n`;
    const store = seed("Old disk bytes\n", draft);
    const save = vi.fn().mockResolvedValue({ success: true, version: rewritten });
    expect(
      await saveDirtyFileBuffers(
        store,
        () => true,
        save,
        true,
        () => original,
      ),
    ).toEqual({ success: true });
    expect(save).toHaveBeenCalledExactlyOnceWith(note, original, opened);
    expect(store.get(fileBuffersByPathAtom)[note]).toEqual({
      savedText: original,
      editorText: draft,
      version: rewritten,
    });
  });

  it("rejects external draft edits while a background transaction owns reconciliation", () => {
    const store = seed();
    const draft = store.get(fileBuffersByPathAtom)[note].editorText;
    const lease = beginWorkspaceTransition(store, "Moving notes", true);
    expect(lease).not.toBeNull();
    try {
      expect(
        store.set(stageExternalFileEditAtom, { path: note, expectedText: draft, nextText: `${draft}external` }),
      ).toBe(false);
      expect(store.get(fileBuffersByPathAtom)[note].editorText).toBe(draft);
    } finally {
      lease?.release();
    }
  });
});
