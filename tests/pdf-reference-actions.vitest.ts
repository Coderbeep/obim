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
