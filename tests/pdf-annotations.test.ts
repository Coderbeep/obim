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
  PDFRef,
  PDFString,
} from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { readPdfAnnotations, savePdfAnnotation } from "../src/main/pdf-annotations";
import { toWorkspaceFileVersion } from "../src/main/workspace-files";

const roots: string[] = [];
const quadPoints = [20, 70, 100, 70, 20, 50, 100, 50];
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

const pdfJsHighlights = async (content: Uint8Array) => {
  const loading = getDocument({ data: content.slice() });
  try {
    const document = await loading.promise;
    return (await (await document.getPage(1)).getAnnotations()).filter(
      (annotation) => annotation.subtype === "Highlight",
    );
  } finally {
    await loading.destroy();
  }
};

describe("native PDF annotation persistence", () => {
  it("reads the two-font split-word fixture as adjacent text items in the first column", async () => {
    const data = new Uint8Array(await readFile(new URL("./fixtures/pdf/split-word-columns.pdf", import.meta.url)));
    const task = getDocument({ data });
    try {
      const page = await (await task.promise).getPage(1);
      const text = (await page.getTextContent()).items.flatMap((item) => ("str" in item ? [item.str] : []));
      expect(text.slice(0, 2)).toEqual(["micro", "scope"]);
      expect(text).toContain("column two");
      expect(await page.getAnnotations()).toHaveLength(0);
    } finally {
      await task.destroy();
    }
  });

  it("stores a standard highlight and exposes the same object reference as PDF.js without custom metadata", async () => {
    const { root, file, version } = await fixture();
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      quadPoints,
      color: "yellow",
      contents: "Quoted text — with Unicode",
    });
    expect(saved.success).toBe(true);
    if (!saved.success) return;
    expect(saved.annotationId).toMatch(/^\d+R\d*$/);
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
        color: "yellow",
        contents: "Quoted text — with Unicode",
      },
    ]);
    const document = await PDFDocument.load(read.content);
    expect(document.getTitle()).toBe("Original title");
    expect(document.getPages()[0].getWidth()).toBe(200);
    const annotation = document.getPages()[0].node.lookup(name("Annots"), PDFArray).lookup(0, PDFDict);
    expect(annotation.lookup(name("Subtype"))).toBe(name("Highlight"));
    expect(annotation.has(name("NM"))).toBe(false);
    expect(annotation.has(name("ObimSelection"))).toBe(false);
    expect(annotation.lookup(name("AP"), PDFDict).lookup(name("N"))).toBeInstanceOf(PDFRawStream);
    expect(annotation.lookup(name("F"), PDFNumber).asNumber()).toBe(4);
    expect((await pdfJsHighlights(read.content)).map(({ id }) => id)).toEqual([saved.annotationId]);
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
    expect((await pdfJsHighlights(snapshot.content)).map(({ id }) => id)).toEqual([created.annotationId]);
  });

  it("copies an existing indirect highlight without writing or changing its appearance and other annotations", async () => {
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
    const original = await readFile(file);
    expect(before.annotations[0].annotationId).toMatch(/^\d+R\d*$/);
    expect((await pdfJsHighlights(before.content)).map(({ id }) => id)).toEqual([before.annotations[0].annotationId]);
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      annotationId: before.annotations[0].annotationId,
    });
    if (!saved.success) throw new Error(saved.error);
    expect(saved.annotationId).toBe(before.annotations[0].annotationId);
    expect(saved.version).toEqual(version);
    expect(await readFile(file)).toEqual(original);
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

  it("matches PDF.js IDs with nonzero object generations and retains them after recoloring", async () => {
    const { root, file, version } = await fixture((document) => {
      const ref = PDFRef.of(123, 2);
      document.context.assign(
        ref,
        document.context.obj({
          Type: "Annot",
          Subtype: "Highlight",
          Rect: [20, 50, 100, 70],
          QuadPoints: quadPoints,
          NM: PDFString.of("legacy-name"),
          ObimSelection: PDFString.of("0,0,0,4"),
        }),
      );
      document.getPages()[0].node.addAnnot(ref);
    });
    const before = await readPdfAnnotations(root, file);
    if (!before.success) throw new Error(before.error);
    expect(before.annotations[0]).toMatchObject({ annotationId: "123R2" });
    expect(before.annotations[0]).not.toHaveProperty("annotationName");
    expect(before.annotations[0]).not.toHaveProperty("selection");
    expect((await pdfJsHighlights(before.content)).map(({ id }) => id)).toEqual(["123R2"]);
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      annotationId: "123R2",
      color: "blue",
    });
    if (!saved.success) throw new Error(saved.error);
    expect(saved.annotationId).toBe("123R2");
    const after = await readPdfAnnotations(root, file);
    if (!after.success) throw new Error(after.error);
    expect(after.annotations[0]).toMatchObject({
      annotationId: "123R2",
      color: "blue",
    });
    expect(after.annotations[0]).not.toHaveProperty("annotationName");
    expect(after.annotations[0]).not.toHaveProperty("selection");
    expect((await pdfJsHighlights(after.content)).map(({ id }) => id)).toEqual(["123R2"]);
    const document = await PDFDocument.load(after.content);
    const annotation = document.getPages()[0].node.lookup(name("Annots"), PDFArray).lookup(0, PDFDict);
    expect(annotation.lookup(name("NM"), PDFString).decodeText()).toBe("legacy-name");
    expect(annotation.lookup(name("ObimSelection"), PDFString).decodeText()).toBe("0,0,0,4");
  });

  it("makes a direct dictionary annotation indirect on explicit copy while preserving its appearance and legacy metadata", async () => {
    const { root, file, version } = await fixture((document) => {
      const appearance = document.context.register(
        document.context.flateStream("q 1 0 0 rg 20 50 80 20 re f Q", { BBox: [20, 50, 100, 70] }),
      );
      const dictionary = document.context.obj({
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [20, 50, 100, 70],
        QuadPoints: quadPoints,
        C: [0.9, 0.2, 0.1],
        AP: { N: appearance },
        NM: PDFString.of("legacy-direct"),
        ObimSelection: PDFString.of("0,0,0,4"),
      });
      document.getPages()[0].node.set(name("Annots"), document.context.obj([dictionary]));
    });
    const before = await readPdfAnnotations(root, file);
    if (!before.success) throw new Error(before.error);
    expect(before.annotations[0]).toMatchObject({
      annotationId: "pdfobj:page:1:0",
    });
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      annotationId: before.annotations[0].annotationId,
    });
    if (!saved.success) throw new Error(saved.error);
    expect(saved.annotationId).toMatch(/^\d+R\d*$/);
    const after = await readPdfAnnotations(root, file);
    if (!after.success) throw new Error(after.error);
    expect(after.annotations[0]).toMatchObject({
      annotationId: saved.annotationId,
    });
    expect((await pdfJsHighlights(after.content)).map(({ id }) => id)).toEqual([saved.annotationId]);
    const document = await PDFDocument.load(after.content);
    const annotations = document.getPages()[0].node.lookup(name("Annots"), PDFArray);
    expect(annotations.get(0)).toBeInstanceOf(PDFRef);
    const annotation = annotations.lookup(0, PDFDict);
    expect(annotation.lookup(name("NM"), PDFString).decodeText()).toBe("legacy-direct");
    expect(annotation.lookup(name("ObimSelection"), PDFString).decodeText()).toBe("0,0,0,4");
    const appearance = annotation.lookup(name("AP"), PDFDict).lookup(name("N"));
    if (!(appearance instanceof PDFRawStream)) throw new Error("Highlight appearance is missing.");
    expect(Buffer.from(decodePDFRawStream(appearance).decode()).toString()).toBe("q 1 0 0 rg 20 50 80 20 re f Q");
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
    const before = await readPdfAnnotations(root, file);
    if (!before.success) throw new Error(before.error);
    const saved = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      annotationId: before.annotations[0].annotationId,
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

  it("adjusts a saved mark in place and retains an imported color, opacity and reviewer comment", async () => {
    const { root, file, version } = await fixture((doc) => {
      const mark = doc.context.obj({
        Type: "Annot",
        Subtype: "Highlight",
        Rect: [20, 50, 100, 70],
        QuadPoints: quadPoints,
        C: [0.1, 0.2, 0.3, 0.4],
        CA: 0.7,
        Contents: PDFString.of("Review the method"),
      });
      doc.getPages()[0].node.addAnnot(doc.context.register(mark));
    });
    const before = await readPdfAnnotations(root, file);
    if (!before.success) throw new Error(before.error);
    const annotationId = before.annotations[0].annotationId;
    const adjusted = quadPoints.map((n) => n + 1);
    const result = await savePdfAnnotation(root, {
      path: file,
      expectedVersion: version,
      page: 1,
      annotationId,
      quadPoints: adjusted,
    });
    expect(result).toMatchObject({ success: true, annotationId });
    const snapshot = await readPdfAnnotations(root, file);
    if (!snapshot.success) throw new Error(snapshot.error);
    expect(snapshot.annotations).toMatchObject([{ annotationId, quadPoints: adjusted, contents: "Review the method" }]);
    const doc = await PDFDocument.load(snapshot.content);
    const mark = doc.getPages()[0].node.lookup(name("Annots"), PDFArray).lookup(0, PDFDict);
    expect(
      mark
        .lookup(name("C"), PDFArray)
        .asArray()
        .map((v) => (v as PDFNumber).asNumber()),
    ).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(mark.lookup(name("CA"), PDFNumber).asNumber()).toBe(0.7);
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
              Contents: PDFString.of(`external-${index}`),
              ...(flag === undefined ? {} : { F: flag }),
            }),
          ),
        );
      }
    });
    const original = await readFile(file);
    const snapshot = await readPdfAnnotations(root, file);
    if (!snapshot.success) throw new Error(snapshot.error);
    expect(snapshot.annotations.map(({ contents }) => contents)).toEqual([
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
    "uses the PDF object identity without changing an external annotation name",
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
      expect(snapshot.annotations[0].annotationId).toMatch(/^\d+R\d*$/);
      expect(snapshot.annotations[0]).not.toHaveProperty("annotationName");
      expect(await readFile(file)).toEqual(original);
      const saved = await savePdfAnnotation(root, {
        path: file,
        expectedVersion: version,
        page: 1,
        annotationId: snapshot.annotations[0].annotationId,
      });
      if (!saved.success) throw new Error(saved.error);
      expect(saved.annotationId).toBe(snapshot.annotations[0].annotationId);
      expect(saved.version).toEqual(version);
      expect(await readFile(file)).toEqual(original);
      const after = await readPdfAnnotations(root, file);
      if (!after.success) throw new Error(after.error);
      expect(after.annotations[0].annotationId).toBe(saved.annotationId);
      const document = await PDFDocument.load(after.content);
      const annotation = document.getPages()[0].node.lookup(name("Annots"), PDFArray).lookup(0, PDFDict);
      expect(annotation.lookup(name("NM"), PDFHexString).decodeText()).toBe(externalName);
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
        annotationId: "999999R",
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
