import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai";
import { fileBuffersByPathAtom } from "../src/renderer/src/store/fileBufferStore";
import { fileTreeAtom } from "../src/renderer/src/store/fileExplorerStore";
import { markdownPdfReferenceLinks } from "../src/shared/pdf-reference-links";
import { recolorPdfReferences, repairPdfReferenceTarget } from "../src/renderer/src/features/files/pdfReferenceActions";
import { markdownSourceLinks } from "../src/shared/markdown-link-source";
import type { FileItem } from "../src/shared/file-item";
const mocks = vi.hoisted(() => ({ readTextFile: vi.fn(), saveFile: vi.fn() }));
vi.mock("../src/renderer/src/features/files/workspaceFileService", () => mocks);
const version = { id: "v1", mtimeMs: 1, sizeBytes: 12 };
const file = (path: string, mimeType = "application/pdf"): FileItem => ({
  id: path,
  filename: path.split("/").at(-1)!,
  relativePath: path,
  path: `/w/${path}`,
  mimeType,
  isDirectory: false,
});
const destination = "Paper.pdf#page=1&selection=0,0,0,4";
const create = (source: string) => {
  const store = createStore();
  store.set(fileTreeAtom, [file("Paper.pdf"), file("n.md", "text/markdown")]);
  store.set(fileBuffersByPathAtom, { "/w/n.md": { savedText: source, editorText: source, version } });
  return {
    store,
    references: markdownPdfReferenceLinks(source).map((link) => ({
      ...link,
      notePath: "/w/n.md",
      noteRelativePath: "n.md",
    })),
  };
};
beforeEach(() => {
  mocks.readTextFile.mockReset();
  mocks.saveFile.mockReset().mockResolvedValue({ success: true, version: { ...version, mtimeMs: 2 } });
});
describe("version-aware PDF note edits", () => {
  it("reparses source and updates all duplicate same-line links with one save", async () => {
    const source = `\`[Example](${destination})\`\n[One](${destination}) [Two](${destination} "Title")`;
    const { store, references } = create(source);
    references.forEach((reference) => (reference.line = 1)); // Deliberately stale index metadata.
    expect(await recolorPdfReferences(store, references, "red")).toEqual({ updatedNotes: 1, failures: [] });
    expect(mocks.saveFile).toHaveBeenCalledTimes(1);
    const next = mocks.saveFile.mock.calls[0][1] as string;
    expect(next).toContain(`\`[Example](${destination})\``);
    expect(markdownPdfReferenceLinks(next).map((link) => link.destination)).toEqual([
      `${destination}&color=red`,
      `${destination}&color=red`,
    ]);
  });
  it("preserves shared image destinations and updates a shared text-only definition once", async () => {
    for (const image of ["", " ![Preview][id]"]) {
      const { store, references } = create(`[One][id] [Two][id]${image}\n\n[id]: ${destination} "Title"`);
      await recolorPdfReferences(store, references, "blue");
      const next = mocks.saveFile.mock.calls.at(-1)![1] as string;
      const links = markdownSourceLinks(next).links;
      expect(
        links.filter((link) => !link.image).every((link) => link.destination === `${destination}&color=blue`),
      ).toBe(true);
      if (image) expect(links.find((link) => link.image)?.destination).toBe(destination);
      else expect((next.match(/color=blue/g) ?? []).length).toBe(1);
    }
  });
  it("uses a note opened and edited during an asynchronous disk read", async () => {
    const { store, references } = create(`[One](${destination})`);
    store.set(fileBuffersByPathAtom, {});
    let finish!: (value: unknown) => void;
    mocks.readTextFile.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const operation = recolorPdfReferences(store, references, "purple");
    store.set(fileBuffersByPathAtom, {
      "/w/n.md": { savedText: `[One](${destination})`, editorText: `[One](${destination})\n\nNew draft`, version },
    });
    finish({ success: true, content: `[One](${destination})`, version });
    expect((await operation).updatedNotes).toBe(1);
    expect(mocks.saveFile.mock.calls[0][1]).toContain("New draft");
  });
  it("retains typing during failed saves and rejects references whose current target changed", async () => {
    const { store, references } = create(`[One](${destination})`);
    mocks.saveFile.mockImplementation(async () => {
      store.set(fileBuffersByPathAtom, (current) => ({
        ...current,
        "/w/n.md": { ...current["/w/n.md"], editorText: current["/w/n.md"].editorText + "\nTyped later" },
      }));
      return { success: false, error: "Conflict" };
    });
    expect((await recolorPdfReferences(store, references, "green")).failures).toHaveLength(1);
    expect(store.get(fileBuffersByPathAtom)["/w/n.md"].editorText).toContain("Typed later");
    mocks.saveFile.mockClear();
    store.set(fileBuffersByPathAtom, {
      "/w/n.md": { savedText: "changed", editorText: "[Other](Other.pdf#page=1&selection=0,0,0,4)", version },
    });
    expect((await recolorPdfReferences(store, references, "red")).failures).toHaveLength(1);
    expect(mocks.saveFile).not.toHaveBeenCalled();
  });
  it("repairs one explicitly chosen ambiguous occurrence without altering its image consumer", async () => {
    const original = "My%20Paper.pdf#page=1&selection=0,0,0,4&color=blue";
    const { store } = create(`[One][id] ![Preview][id]\n\n[id]: ${original} "Title"`);
    store.set(fileTreeAtom, [file("My Paper.pdf"), file("My%20Paper.pdf"), file("n.md", "text/markdown")]);
    expect(await repairPdfReferenceTarget(store, "/w/n.md", original, "My%20Paper.pdf")).toEqual({ success: true });
    const links = markdownSourceLinks(mocks.saveFile.mock.calls[0][1]).links;
    expect(links.find((link) => !link.image)?.destination).toBe(
      "/My%2520Paper.pdf#page=1&selection=0,0,0,4&color=blue&obim-scope=workspace",
    );
    expect(links.find((link) => link.image)?.destination).toBe(original);
  });
});
