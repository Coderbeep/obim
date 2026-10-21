import { createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";
import { saveDirtyFileBuffer, saveDirtyFileBuffers } from "../src/renderer/src/features/files/dirtyFileBuffers";
import { saveFile } from "../src/renderer/src/features/files/workspaceFileService";
import {
  applyBackgroundNoteLinkMoveAtom,
  fileBuffersByPathAtom,
  hasPdfLinkConflicts,
  PDF_LINK_CONFLICT_MESSAGE,
  type FileBufferState,
} from "../src/renderer/src/store/fileBufferStore";
import { remapFileReferencesAtom, stageExternalFileEditAtom } from "../src/renderer/src/store/fileLifecycleStore";
import { fileSaveStatesByPathAtom } from "../src/renderer/src/store/fileSaveStore";
import { beginWorkspaceTransition } from "../src/renderer/src/store/workspaceTransitionStore";
import { resolvePdfWorkspaceDestination } from "../src/shared/pdf-workspace-destination";
import { markdownSourceLinks } from "../src/shared/markdown-link-source";

vi.mock("../src/renderer/src/features/files/workspaceFileService", () => ({ saveFile: vi.fn() }));

const root = "/workspace";
const note = `${root}/Notes/n.md`;
const opened = { id: "opened", mtimeMs: 1, sizeBytes: 5 };
const rewritten = { id: "rewritten", mtimeMs: 2, sizeBytes: 25 };
const destination = "Paper.pdf#page=1&selection=late&color=yellow";
const lateLink = `[late](${destination})`;
const beforePaths = ["Notes/n.md", "Paper.pdf", "Notes/Paper.pdf"];
const afterPaths = ["Notes/n.md", "Renamed.pdf", "Notes/Paper.pdf"];

const seed = (savedText = "Existing text\r\n", editorText = `${savedText}${lateLink}\r\n`) => {
  const store = createStore();
  store.set(fileBuffersByPathAtom, { [note]: { savedText, editorText, version: opened } });
  return store;
};

const reconcileLateLink = (store: ReturnType<typeof createStore>) => {
  const savedText = store.get(fileBuffersByPathAtom)[note].savedText;
  store.set(applyBackgroundNoteLinkMoveAtom, {
    updates: [],
    move: { beforePaths, afterPaths, workspaceRoot: root },
    root,
    beforeSources: new Map([[note, savedText]]),
  });
};

describe("PDF links authored during background moves", () => {
  it("retains a late ambiguous link after disk preflight, even when the resulting tree has one match", () => {
    const store = seed();
    const draft = store.get(fileBuffersByPathAtom)[note].editorText;
    expect(
      resolvePdfWorkspaceDestination(destination, {
        paths: afterPaths,
        sourcePath: "Notes/n.md",
        workspaceRoot: root,
      }),
    ).toEqual({ status: "resolved", path: "Notes/Paper.pdf" });

    expect(() => reconcileLateLink(store)).not.toThrow();
    expect(store.get(fileBuffersByPathAtom)[note]).toMatchObject({
      savedText: "Existing text\r\n",
      editorText: draft,
      version: opened,
      pdfLinkConflicts: [{ destination, candidates: ["Notes/Paper.pdf", "Renamed.pdf"] }],
    });
    expect(store.get(fileSaveStatesByPathAtom)[note]).toEqual({
      phase: "error",
      message: PDF_LINK_CONFLICT_MESSAGE,
    });
  });

  it("publishes the persisted rewrite and latest exact draft together, with the returned disk version", () => {
    const persisted = "[old](./Paper.pdf#page=1&selection=old)\r\n";
    const persistedAfter = "[old](./New.pdf#page=1&selection=old)\r\n";
    const draft = `${persisted}\r\nStill typing: café 👩🏽‍💻  \r\n${lateLink}\r\n`;
    const store = seed(persisted, draft);
    const observations: Record<string, FileBufferState>[] = [];
    const unsubscribe = store.sub(fileBuffersByPathAtom, () => observations.push(store.get(fileBuffersByPathAtom)));
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: [{ path: note, previousContent: persisted, content: persistedAfter, version: rewritten }],
      move: {
        beforePaths,
        afterPaths: ["Notes/n.md", "Paper.pdf", "Notes/New.pdf"],
        workspaceRoot: root,
      },
      root,
      beforeSources: new Map([[note, persisted]]),
    });
    unsubscribe();
    const result = store.get(fileBuffersByPathAtom)[note];
    expect(result.savedText).toBe(persistedAfter);
    expect(result.version).toEqual(rewritten);
    expect(result.editorText).toBe(draft.replace("./Paper.pdf#page=1&selection=old", "./New.pdf#page=1&selection=old"));
    expect(result.pdfLinkConflicts).toEqual([{ destination, candidates: ["Notes/New.pdf", "Paper.pdf"] }]);
    expect(observations).toHaveLength(1);
    expect(observations[0][note]).toEqual(result);
    expect(result.editorText).not.toBe(result.savedText);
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

  it("does not guess when the same relative destination has old and newly authored consumers", () => {
    const before = "Notes/n.md";
    const after = "Archive/n.md";
    const path = `${root}/${after}`;
    const relative = "./Paper.pdf#page=1&selection=same";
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

  it("captures final candidate identities for a newly ambiguous provisional destination", () => {
    const original = "Before the move\n";
    const path = `${root}/Archive/n-1.md`;
    const draft = `${original}${lateLink}\n`;
    const store = createStore();
    store.set(fileBuffersByPathAtom, { [path]: { savedText: original, editorText: draft, version: opened } });
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: [],
      root,
      move: {
        beforePaths: ["Notes/n.md", "Paper.pdf", "Other/Paper.pdf"],
        afterPaths: ["Archive/n-1.md", "Paper.pdf", "Archive/Paper-1.pdf"],
        workspaceRoot: root,
      },
      beforeSources: new Map([[note, original]]),
      authoredPaths: new Map([
        ["Notes/n.md", "Archive/n.md"],
        ["Paper.pdf", "Paper.pdf"],
        ["Other/Paper.pdf", "Archive/Paper.pdf"],
      ]),
    });
    expect(store.get(fileBuffersByPathAtom)[path]).toMatchObject({
      editorText: draft,
      pdfLinkConflicts: [{ destination, candidates: ["Archive/Paper-1.pdf", "Paper.pdf"] }],
    });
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

  it("blocks writes until the conflicting destination is explicitly corrected", async () => {
    const store = seed();
    reconcileLateLink(store);
    const save = vi.fn().mockResolvedValue({ success: true, version: rewritten });
    let draft = store.get(fileBuffersByPathAtom)[note].editorText;
    expect((await saveDirtyFileBuffer(store, note, draft, save)).success).toBe(false);
    expect(save).not.toHaveBeenCalled();
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      [note]: { ...buffers[note], editorText: `${buffers[note].editorText}\nUnrelated typing.\n` },
    }));
    draft = store.get(fileBuffersByPathAtom)[note].editorText;
    expect(hasPdfLinkConflicts(store.get(fileBuffersByPathAtom)[note])).toBe(true);
    expect((await saveDirtyFileBuffer(store, note, draft, save)).success).toBe(false);
    expect(save).not.toHaveBeenCalled();

    const corrected = draft.replace(
      destination,
      "/Renamed.pdf#page=1&selection=late&color=yellow&obim-scope=workspace",
    );
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      [note]: { ...buffers[note], editorText: corrected },
    }));
    expect(hasPdfLinkConflicts(store.get(fileBuffersByPathAtom)[note])).toBe(false);
    expect((await saveDirtyFileBuffer(store, note, corrected, save)).success).toBe(true);
    expect(save).toHaveBeenCalledExactlyOnceWith(note, corrected, opened);
    expect(store.get(fileBuffersByPathAtom)[note]).toMatchObject({
      savedText: corrected,
      editorText: corrected,
      version: rewritten,
    });
  });

  it("rechecks conflicts after a save that started earlier waits for background reconciliation", async () => {
    const store = seed();
    const draft = store.get(fileBuffersByPathAtom)[note].editorText;
    const lease = beginWorkspaceTransition(store, "Moving PDF", true);
    expect(lease).not.toBeNull();
    const saving = saveDirtyFileBuffer(store, note, draft);
    try {
      reconcileLateLink(store);
    } finally {
      lease?.release();
    }
    expect(await saving).toEqual({ success: false, error: PDF_LINK_CONFLICT_MESSAGE });
    expect(saveFile).not.toHaveBeenCalled();
    expect(store.get(fileBuffersByPathAtom)[note].editorText).toBe(draft);
  });

  it("carries unresolved candidate identities through later PDF and note remaps", () => {
    const store = seed();
    reconcileLateLink(store);
    const nextNote = `${root}/Archive/n.md`;
    store.set(remapFileReferencesAtom, {
      notesDirectoryPath: root,
      remapPath: (path) => (path === note ? nextNote : path === `${root}/Renamed.pdf` ? `${root}/Final.pdf` : path),
    });
    expect(store.get(fileBuffersByPathAtom)[note]).toBeUndefined();
    expect(store.get(fileBuffersByPathAtom)[nextNote].pdfLinkConflicts).toEqual([
      { destination, candidates: ["Notes/Paper.pdf", "Final.pdf"] },
    ]);
    // A later completed move must not resolve this captured ambiguity from its now-unique text.
    store.set(applyBackgroundNoteLinkMoveAtom, {
      updates: [],
      root,
      move: {
        beforePaths: ["Notes/n.md", "Renamed.pdf", "Notes/Paper.pdf"],
        afterPaths: ["Archive/n.md", "Final.pdf", "Notes/Paper.pdf"],
        workspaceRoot: root,
      },
      beforeSources: new Map([[note, "Existing text\r\n"]]),
    });
    expect(store.get(fileBuffersByPathAtom)[nextNote].editorText).toBe(`Existing text\r\n${lateLink}\r\n`);
    expect(store.get(fileBuffersByPathAtom)[nextNote].pdfLinkConflicts).toEqual([
      { destination, candidates: ["Notes/Paper.pdf", "Final.pdf"] },
    ]);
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

  it("requires the repair-specific external edit path for a quarantined destination", () => {
    const store = seed();
    reconcileLateLink(store);
    const draft = store.get(fileBuffersByPathAtom)[note].editorText;
    const corrected = draft.replace(destination, "/Renamed.pdf#obim-scope=workspace");
    expect(store.set(stageExternalFileEditAtom, { path: note, expectedText: draft, nextText: corrected })).toBe(false);
    expect(
      store.set(stageExternalFileEditAtom, {
        path: note,
        expectedText: draft,
        nextText: corrected,
        allowPdfLinkConflictRepair: true,
      }),
    ).toBe(true);
    expect(store.get(fileBuffersByPathAtom)[note].editorText).toBe(corrected);
    expect(hasPdfLinkConflicts(store.get(fileBuffersByPathAtom)[note])).toBe(false);
  });
});
