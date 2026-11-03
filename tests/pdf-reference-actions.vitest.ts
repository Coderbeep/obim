import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { repairPdfReferenceTarget } from "../src/renderer/src/features/files/pdfReferenceActions";
import { markdownSourceLinks } from "../src/shared/markdown-link-source";
import type { FileItem } from "../src/shared/file-item";

const mocks = vi.hoisted(() => ({ readTextFile: vi.fn(), saveFile: vi.fn() }));
vi.mock("../src/renderer/src/features/files/workspaceFileService", () => mocks);
const version = { id: "v1", mtimeMs: 1, sizeBytes: 12 };
const destination = "Paper.pdf#page=1&annotation=123R";
const file = (path: string, mimeType = "application/pdf"): FileItem => ({
  id: path,
  filename: path.split("/").at(-1)!,
  relativePath: path,
  path: `/w/${path}`,
  mimeType,
  isDirectory: false,
});
const create = (source: string, target = destination) => {
  const store = createStore();
  store.set(fileTreeAtom, [file("Paper.pdf"), file("Papers/New.pdf"), file("n.md", "text/markdown")]);
  store.set(fileBuffersByPathAtom, {
    "/w/n.md": {
      savedText: source,
      editorText: source,
      version,
      pdfLinkConflicts: [{ destination: target, candidates: ["Paper.pdf", "Papers/New.pdf"] }],
    },
  });
  return store;
};
beforeEach(() => {
  mocks.readTextFile.mockReset();
  mocks.saveFile.mockReset().mockResolvedValue({ success: true, version: { ...version, mtimeMs: 2 } });
});
describe("explicit current PDF reference repairs", () => {
  it("keeps wiki aliases literal when repair falls back to a Markdown wrapper", async () => {
    const alias = "*Literal* <tag> `code` &copy; $x$ ~strike~";
    const store = create(`[[${destination}|${alias}]]`);
    store.set(fileTreeAtom, [file("Paper.pdf"), file("Hash#paper.pdf"), file("n.md", "text/markdown")]);
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      "/w/n.md": {
        ...buffers["/w/n.md"],
        pdfLinkConflicts: [{ destination, candidates: ["Paper.pdf", "Hash#paper.pdf"] }],
      },
    }));
    expect(await repairPdfReferenceTarget(store, "/w/n.md", destination, "Hash#paper.pdf")).toEqual({ success: true });
    expect(store.get(fileBuffersByPathAtom)["/w/n.md"].editorText).toBe(
      "[\\*Literal\\* \\<tag\\> \\`code\\` \\&copy; \\$x\\$ \\~strike\\~](Hash%23paper.pdf#page=1&annotation=123R)",
    );
  });

  it("repairs a wiki PDF target literally while retaining its alias and exact percent filename", async () => {
    const canonical = "Papers/My%2520%20%E6%B8%AC%E8%A9%A6.pdf#page=2&annotation=123R";
    const original = "[[  Papers/My%20 測試.pdf#page=2&annotation=123R  | Precise alias ]]";
    const store = create(original, canonical);
    store.set(fileTreeAtom, [
      file("Papers/My%20 測試.pdf"),
      file("Archive/Final%20 結果.pdf"),
      file("n.md", "text/markdown"),
    ]);
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      "/w/n.md": {
        ...buffers["/w/n.md"],
        pdfLinkConflicts: [
          { destination: canonical, candidates: ["Papers/My%20 測試.pdf", "Archive/Final%20 結果.pdf"] },
        ],
      },
    }));
    expect(await repairPdfReferenceTarget(store, "/w/n.md", canonical, "Archive/Final%20 結果.pdf")).toEqual({
      success: true,
    });
    expect(store.get(fileBuffersByPathAtom)["/w/n.md"].editorText).toBe(
      "[[  Archive/Final%20 結果.pdf#page=2&annotation=123R  | Precise alias ]]",
    );
    expect(mocks.saveFile).toHaveBeenCalledWith(
      "/w/n.md",
      "[[  Archive/Final%20 結果.pdf#page=2&annotation=123R  | Precise alias ]]",
      version,
    );
  });

  it("converts a repaired wiki wrapper to Markdown when the chosen filename has a hash", async () => {
    const store = create(`[[${destination}|Passage]]`);
    store.set(fileTreeAtom, [file("Paper.pdf"), file("Hash#paper.pdf"), file("n.md", "text/markdown")]);
    store.set(fileBuffersByPathAtom, (buffers) => ({
      ...buffers,
      "/w/n.md": {
        ...buffers["/w/n.md"],
        pdfLinkConflicts: [{ destination, candidates: ["Paper.pdf", "Hash#paper.pdf"] }],
      },
    }));
    expect(await repairPdfReferenceTarget(store, "/w/n.md", destination, "Hash#paper.pdf")).toEqual({ success: true });
    expect(store.get(fileBuffersByPathAtom)["/w/n.md"].editorText).toBe(
      "[Passage](Hash%23paper.pdf#page=1&annotation=123R)",
    );
  });

  it("repairs one quarantined occurrence without changing its shared image consumer", async () => {
    const store = create(`[One][id] ![Preview][id]\n\n[id]: ${destination} "Title"`);
    expect(await repairPdfReferenceTarget(store, "/w/n.md", destination, "Papers/New.pdf")).toEqual({ success: true });
    const links = markdownSourceLinks(store.get(fileBuffersByPathAtom)["/w/n.md"].editorText).links;
    expect(links.find((link) => !link.image)?.destination).toBe("Papers/New.pdf#page=1&annotation=123R");
    expect(links.find((link) => link.image)?.destination).toBe(destination);
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });
  it("rejects repeated occurrences and obsolete schemas without writing", async () => {
    const store = create(`[One](${destination}) [Two](${destination})`);
    expect((await repairPdfReferenceTarget(store, "/w/n.md", destination, "Papers/New.pdf")).success).toBe(false);
    const old = "/Paper.pdf#page=1&comment=old-id&obim-scope=workspace";
    expect(
      (await repairPdfReferenceTarget(create(`[Old](${old})`, old), "/w/n.md", old, "Papers/New.pdf")).success,
    ).toBe(false);
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });
});
