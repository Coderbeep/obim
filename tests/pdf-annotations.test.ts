import { afterEach, describe, expect, it } from "vitest";
import { lstat, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
} from "pdf-lib";
import { readPdfAnnotations, savePdfAnnotation } from "../src/main/pdf-annotations";
import { toWorkspaceFileVersion } from "../src/main/workspace-files";
import { parsePdfDestination } from "../src/shared/pdf-reference";

const roots: string[] = [];
const quadPoints = [20, 70, 100, 70, 20, 50, 100, 50];
const selection = { startItem: 0, startOffset: 0, endItem: 0, endOffset: 4 };
const name = PDFName.of;

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const fixture = async (prepare?: (document: PDFDocument) => void) => {
  const root = await mkdtemp(path.join(tmpdir(), "obim-pdf-annotations-"));
  roots.push(root);
  const file = path.join(root, "Paper.pdf");
  const document = await PDFDocument.create();
  document.addPage([200, 100]).drawText("Original PDF text", { x: 20, y: 50, size: 10 });
  document.setTitle("Original title");
  prepare?.(document);
  await writeFile(file, await document.save());
  return { root, file, version: toWorkspaceFileVersion(await lstat(file)) };
};

describe("native PDF annotation persistence", () => {
  it("stores a standard highlight, UUID, exact fallback selection and appearance inside the PDF", async () => {
    const { root, file, version } = await fixture();
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      quadPoints,
      selection,
      color: "yellow",
      contents: "Quoted text — with Unicode",
    });
    expect(saved.success).toBe(true);
    if (!saved.success) return;
    expect(saved.annotationId).toMatch(/^[0-9a-f-]{36}$/);
    const read = await readPdfAnnotations(root, file);
    expect(read.success).toBe(true);
    if (!read.success) return;
    expect(read.version).toEqual(saved.version);
    expect(Buffer.from(read.content)).toEqual(await readFile(file));
    expect(read.annotations).toEqual([
      {
        annotationId: saved.annotationId,
        page: 1,
        quadPoints,
        selection,
        color: "yellow",
        contents: "Quoted text — with Unicode",
      },
    ]);
    const document = await PDFDocument.load(read.content);
    expect(document.getTitle()).toBe("Original title");
    expect(document.getPages()[0].getWidth()).toBe(200);
    const annotation = document.getPages()[0].node.lookup(name("Annots"), PDFArray).lookup(0, PDFDict);
    expect(annotation.lookup(name("Subtype"))).toBe(name("Highlight"));
    expect(annotation.lookup(name("NM"), PDFHexString).decodeText()).toBe(saved.annotationId);
    expect(annotation.lookup(name("AP"), PDFDict).lookup(name("N"))).toBeInstanceOf(PDFRawStream);
    expect(annotation.lookup(name("F"), PDFNumber).asNumber()).toBe(4);
  });

  it("recolors in place without duplicating highlights or changing their stable ID", async () => {
    const { root, file, version } = await fixture();
    const created = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      quadPoints,
      color: "yellow",
    });
    if (!created.success) throw new Error(created.error);
    const recolored = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: created.version,
      page: 1,
      annotationId: created.annotationId,
      color: "purple",
    });
    expect(recolored).toMatchObject({ success: true, annotationId: created.annotationId });
    const snapshot = await readPdfAnnotations(root, file);
    if (!snapshot.success) throw new Error(snapshot.error);
    expect(snapshot.annotations).toEqual([
      { annotationId: created.annotationId, page: 1, quadPoints, color: "purple", contents: "" },
    ]);
  });

  it("adopts an external highlight on copy while preserving its original color, appearance and other annotations", async () => {
    const { root, file, version } = await fixture((document) => {
      const page = document.getPages()[0];
      const appearance = document.context.register(
        document.context.flateStream("q 1 0 0 rg 20 50 80 20 re f Q", { BBox: [20, 50, 100, 70] }),
      );
      page.node.addAnnot(
        document.context.register(
          document.context.obj({
            Type: "Annot",
            Subtype: "Highlight",
            Rect: [20, 50, 100, 70],
            QuadPoints: quadPoints,
            C: [0.9, 0.2, 0.1],
            AP: { N: appearance },
            Contents: PDFString.of("external"),
          }),
        ),
      );
      page.node.addAnnot(
        document.context.register(
          document.context.obj({
            Type: "Annot",
            Subtype: "Text",
            Rect: [1, 1, 10, 10],
            Contents: PDFString.of("Keep this comment"),
          }),
        ),
      );
    });
    const before = await readPdfAnnotations(root, file);
    if (!before.success) throw new Error(before.error);
    expect(before.annotations[0].annotationId).toMatch(/^pdfobj:/);
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      annotationId: before.annotations[0].annotationId,
    });
    if (!saved.success) throw new Error(saved.error);
    expect(saved.annotationId).not.toMatch(/^pdfobj:/);
    const document = await PDFDocument.load(await readFile(file));
    const annotations = document.getPages()[0].node.lookup(name("Annots"), PDFArray);
    expect(annotations.size()).toBe(2);
    const highlight = annotations.lookup(0, PDFDict);
    expect(
      highlight
        .lookup(name("C"), PDFArray)
        .asArray()
        .map((part) => (part as PDFNumber).asNumber()),
    ).toEqual([0.9, 0.2, 0.1]);
    expect(highlight.lookup(name("AP"), PDFDict).lookup(name("N"))).toBeInstanceOf(PDFRawStream);
    expect(annotations.lookup(1, PDFDict).lookup(name("Contents"), PDFString).decodeText()).toBe("Keep this comment");
  });

  it("recolors imported perimeter-order quads as a filled rectangle without changing their stored points", async () => {
    const perimeter = [20, 70, 100, 70, 100, 50, 20, 50];
    const { root, file, version } = await fixture((document) => {
      document.getPages()[0].node.addAnnot(
        document.context.register(
          document.context.obj({
            Type: "Annot",
            Subtype: "Highlight",
            Rect: [20, 50, 100, 70],
            QuadPoints: perimeter,
            NM: PDFString.of("external-perimeter"),
            C: [1, 1, 0],
          }),
        ),
      );
    });
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      annotationId: "external-perimeter",
      color: "green",
    });
    if (!saved.success) throw new Error(saved.error);
    const document = await PDFDocument.load(await readFile(file));
    const annotation = document.getPages()[0].node.lookup(name("Annots"), PDFArray).lookup(0, PDFDict);
    expect(
      annotation
        .lookup(name("QuadPoints"), PDFArray)
        .asArray()
        .map((part) => (part as PDFNumber).asNumber()),
    ).toEqual(perimeter);
    const appearance = annotation.lookup(name("AP"), PDFDict).lookup(name("N"));
    if (!(appearance instanceof PDFRawStream)) throw new Error("Highlight appearance is missing.");
    const commands = Buffer.from(decodePDFRawStream(appearance).decode()).toString();
    const points = [...commands.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) [ml]/g)].map((match) => [
      Number(match[1]),
      Number(match[2]),
    ]);
    const area =
      points.reduce((sum, point, index) => {
        const next = points[(index + 1) % points.length];
        return sum + point[0] * next[1] - next[0] * point[1];
      }, 0) / 2;
    expect(points).toHaveLength(4);
    expect(Math.abs(area)).toBe(80 * 20);
  });

  it("excludes invisible, hidden and no-view highlights from hitboxes without changing the PDF", async () => {
    const flags = [undefined, 0, 1, 2, 32, 4, 36, 3, 64, -1, 1.5];
    const { root, file } = await fixture((document) => {
      for (const [index, flag] of flags.entries()) {
        document.getPages()[0].node.addAnnot(
          document.context.register(
            document.context.obj({
              Type: "Annot",
              Subtype: "Highlight",
              Rect: [20, 50, 100, 70],
              QuadPoints: quadPoints,
              NM: PDFString.of(`external-${index}`),
              ...(flag === undefined ? {} : { F: flag }),
            }),
          ),
        );
      }
    });
    const original = await readFile(file);
    const snapshot = await readPdfAnnotations(root, file);
    if (!snapshot.success) throw new Error(snapshot.error);
    expect(snapshot.annotations.map(({ annotationId }) => annotationId)).toEqual([
      "external-0",
      "external-1",
      "external-5",
      "external-8",
      "external-9",
      "external-10",
    ]);
    expect(Buffer.from(snapshot.content)).toEqual(original);
    expect(await readFile(file)).toEqual(original);
  });

  it.each(["x".repeat(1025), "control\u0000name", "line\nbreak", "delete\u007fname", "pdfobj:reserved"])(
    "adopts an external name that cannot be used as a persistent link",
    async (externalName) => {
      const { root, file, version } = await fixture((document) => {
        document.getPages()[0].node.addAnnot(
          document.context.register(
            document.context.obj({
              Type: "Annot",
              Subtype: "Highlight",
              Rect: [20, 50, 100, 70],
              QuadPoints: quadPoints,
              NM: PDFHexString.fromText(externalName),
            }),
          ),
        );
      });
      const original = await readFile(file);
      const snapshot = await readPdfAnnotations(root, file);
      if (!snapshot.success) throw new Error(snapshot.error);
      expect(snapshot.annotations[0].annotationId).toMatch(/^pdfobj:/);
      expect(await readFile(file)).toEqual(original);
      const saved = await savePdfAnnotation(root, {
        path: file,
        expectedVersion: version,
        page: 1,
        annotationId: snapshot.annotations[0].annotationId,
      });
      if (!saved.success) throw new Error(saved.error);
      expect(saved.annotationId).toMatch(/^[0-9a-f-]{36}$/);
      const destination = `Paper.pdf#page=1&${new URLSearchParams({ comment: saved.annotationId })}`;
      expect(parsePdfDestination(destination)?.annotationId).toBe(saved.annotationId);
      const after = await readPdfAnnotations(root, file);
      if (!after.success) throw new Error(after.error);
      expect(after.annotations[0].annotationId).toBe(saved.annotationId);
    },
  );

  it("rejects stale snapshots without overwriting the externally changed file", async () => {
    const { root, file, version } = await fixture();
    const external = await PDFDocument.create();
    external.addPage();
    external.setTitle("New external version");
    const content = await external.save();
    await writeFile(file, content);
    expect(
      await savePdfAnnotation(root, { path: file, expectedVersion: version, page: 1, quadPoints, color: "red" }),
    ).toMatchObject({ success: false, errorCode: "conflict" });
    expect(await readFile(file)).toEqual(Buffer.from(content));
  });

  it("rejects signed PDF edits and malformed requests without touching their bytes", async () => {
    const { root, file, version } = await fixture((document) => {
      document.context.register(document.context.obj({ Type: "Sig", ByteRange: [0, 1, 2, 3] }));
    });
    const original = await readFile(file);
    expect(
      await savePdfAnnotation(root, { path: file, expectedVersion: version, page: 1, quadPoints, color: "green" }),
    ).toMatchObject({ success: false, error: expect.stringContaining("digital signature") });
    for (const request of [
      null,
      {},
      { path: file, expectedVersion: version, page: 0, quadPoints, color: "green" },
      { path: file, expectedVersion: version, page: 1, quadPoints: [NaN], color: "green" },
    ])
      expect(await savePdfAnnotation(root, request)).toMatchObject({ success: false });
    expect(await readFile(file)).toEqual(original);
  });

  it("never opens encrypted PDFs by ignoring their encryption", async () => {
    const { root, file, version } = await fixture((document) => {
      document.context.trailerInfo.Encrypt = document.context.register(
        document.context.obj({
          Filter: "Standard",
          V: 1,
          R: 2,
          P: -4,
          O: PDFHexString.of("00".repeat(32)),
          U: PDFHexString.of("00".repeat(32)),
        }),
      );
    });
    const original = await readFile(file);
    expect(await readPdfAnnotations(root, file)).toMatchObject({
      success: false,
      error: expect.stringContaining("unencrypted copy"),
    });
    expect(
      await savePdfAnnotation(root, { path: file, expectedVersion: version, page: 1, quadPoints, color: "green" }),
    ).toMatchObject({ success: false, error: expect.stringContaining("unencrypted copy") });
    expect(await readFile(file)).toEqual(original);
  });

  it("rejects direct signature dictionaries and missing annotation identities", async () => {
    const signed = await fixture((document) => {
      document.catalog.set(name("Perms"), document.context.obj({ DocMDP: { Type: "Sig", ByteRange: [0, 1, 2, 3] } }));
    });
    expect(
      await savePdfAnnotation(signed.root, {
        path: signed.file,
        expectedVersion: signed.version,
        page: 1,
        quadPoints,
        color: "green",
      }),
    ).toMatchObject({ success: false, error: expect.stringContaining("digital signature") });
    const { root, file, version } = await fixture();
    const original = await readFile(file);
    expect(
      await savePdfAnnotation(root, {
        path: file,
        expectedVersion: version,
        page: 1,
        annotationId: "missing",
        color: "green",
      }),
    ).toMatchObject({ success: false, error: expect.stringContaining("changed or is ambiguous") });
    expect(await readFile(file)).toEqual(original);
  });

  it("rejects paths outside the workspace and symlink traversal", async () => {
    const { root, file } = await fixture();
    const other = await fixture();
    expect(await readPdfAnnotations(root, other.file)).toMatchObject({ success: false });
    const linked = path.join(root, "Link.pdf");
    await symlink(other.file, linked);
    expect(await readPdfAnnotations(root, linked)).toMatchObject({ success: false });
    expect((await readPdfAnnotations(root, file)).success).toBe(true);
  });
});
