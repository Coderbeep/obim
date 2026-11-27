import { lstat, open } from "node:fs/promises";
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from "pdf-lib";
import { workspaceFileVersionsEqual } from "@shared/file-item";
import type {
  PdfAnnotation,
  PdfAnnotationSaveRequest,
  PdfAnnotationSaveResult,
  PdfAnnotationsReadResult,
} from "@shared/pdf-annotations";
import type { PdfReferenceColor } from "@shared/pdf-reference";
import { resolveWorkspacePath } from "./workspace-paths";
import { toWorkspaceFileVersion } from "./workspace-files";
import { overwriteWorkspaceFileIfVersion, queueWorkspaceRead } from "./workspace-mutations";

const palette: Record<PdfReferenceColor, number[]> = {
  yellow: [1, 0.85, 0.2],
  green: [0.3, 0.8, 0.4],
  blue: [0.3, 0.6, 1],
  purple: [0.7, 0.45, 0.9],
  red: [1, 0.35, 0.35],
};
const name = PDFName.of;
const failure = (error: unknown) => ({
  success: false as const,
  error: error instanceof Error ? error.message : String(error),
});
const conflict = () => ({
  success: false as const,
  error: "The PDF changed on disk. Reopen it before editing its annotations.",
  errorCode: "conflict" as const,
});
const loadDocument = async (content: Uint8Array) => {
  try {
    return await PDFDocument.load(content, { updateMetadata: false });
  } catch (error) {
    // pdf-lib's ES5 error subclass does not preserve instanceof checks.
    if (error instanceof Error && error.message === new EncryptedPDFError().message)
      throw new Error("Save an unencrypted copy of this PDF before editing its annotations.", { cause: error });
    throw error;
  }
};
const text = (dictionary: PDFDict, key: string) => {
  const value = dictionary.lookup(name(key));
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : "";
};
const numbers = (value: unknown): number[] | null => {
  if (!(value instanceof PDFArray)) return null;
  const result: number[] = [];
  for (let index = 0; index < value.size(); index++) {
    const number = value.lookup(index);
    if (!(number instanceof PDFNumber) || !Number.isFinite(number.asNumber())) return null;
    result.push(number.asNumber());
  }
  return result;
};
const validQuadPoints = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 16_000 &&
  value.length % 8 === 0 &&
  value.every((part) => typeof part === "number" && Number.isFinite(part) && Math.abs(part) <= 10_000_000);

const validAnnotationId = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 1024 &&
  /^(?:[1-9]\d*R(?:[1-9]\d*)?|pdfobj:page:[1-9]\d*:\d+)$/.test(value);

const annotationRefId = (ref: PDFRef) => `${ref.objectNumber}R${ref.generationNumber || ""}`;

const closestColor = (components: number[] | null): PdfReferenceColor => {
  const rgb = components?.length === 3 ? components : [1, 1, 0];
  return (Object.keys(palette) as PdfReferenceColor[]).reduce((best, color) => {
    const distance = (candidate: PdfReferenceColor) =>
      palette[candidate].reduce((sum, value, index) => sum + (value - rgb[index]) ** 2, 0);
    return distance(color) < distance(best) ? color : best;
  }, "yellow");
};

const highlights = (document: PDFDocument) =>
  document.getPages().flatMap((page, pageIndex) => {
    const annotations = page.node.lookup(name("Annots"));
    if (!(annotations instanceof PDFArray)) return [];
    return Array.from({ length: annotations.size() }, (_, index) => {
      const raw = annotations.get(index);
      const dictionary = annotations.lookup(index);
      if (!(dictionary instanceof PDFDict) || dictionary.lookup(name("Subtype")) !== name("Highlight")) return [];
      const quadPoints = numbers(dictionary.lookup(name("QuadPoints")));
      if (!validQuadPoints(quadPoints)) return [];
      const annotationId = raw instanceof PDFRef ? annotationRefId(raw) : `pdfobj:page:${pageIndex + 1}:${index}`;
      const annotation: PdfAnnotation = {
        annotationId,
        page: pageIndex + 1,
        quadPoints,
        color: closestColor(numbers(dictionary.lookup(name("C")))),
        contents: text(dictionary, "Contents"),
      };
      const storedFlags = dictionary.lookup(name("F"));
      const flags =
        storedFlags instanceof PDFNumber && Number.isInteger(storedFlags.asNumber()) && storedFlags.asNumber() > 0
          ? storedFlags.asNumber()
          : 0;
      return [{ dictionary, annotation, raw, annotations, index, visible: (flags & (1 | 2 | 32)) === 0 }];
    }).flat();
  });

const readSnapshot = async (root: string, requestedPath: unknown) => {
  if (typeof requestedPath !== "string" || !/\.pdf$/i.test(requestedPath)) throw new Error("Select a PDF file.");
  const path = resolveWorkspacePath(root, requestedPath);
  const handle = await open(path, "r");
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new Error("Select a regular PDF file.");
    const content = new Uint8Array(await handle.readFile());
    const after = toWorkspaceFileVersion(await handle.stat());
    const version = toWorkspaceFileVersion(await lstat(path));
    if (
      !workspaceFileVersionsEqual(toWorkspaceFileVersion(before), after) ||
      !workspaceFileVersionsEqual(after, version)
    )
      throw new Error("The PDF changed while it was being opened.");
    return { path, content, version };
  } finally {
    await handle.close();
  }
};

export const readPdfAnnotations = (root: string, requestedPath: unknown): Promise<PdfAnnotationsReadResult> =>
  queueWorkspaceRead(async () => {
    try {
      const snapshot = await readSnapshot(root, requestedPath);
      const document = await loadDocument(snapshot.content);
      return {
        success: true,
        content: snapshot.content,
        version: snapshot.version,
        annotations: highlights(document)
          .filter(({ visible }) => visible)
          .map(({ annotation }) => annotation),
      };
    } catch (error) {
      return failure(error);
    }
  });

const parseRequest = (value: unknown): PdfAnnotationSaveRequest => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid PDF annotation request.");
  const request = value as PdfAnnotationSaveRequest;
  const version = request.expectedVersion;
  if (
    !version ||
    (version.id !== undefined && typeof version.id !== "string") ||
    !Number.isFinite(version.mtimeMs) ||
    !Number.isSafeInteger(version.sizeBytes) ||
    version.sizeBytes < 0 ||
    !Number.isSafeInteger(request.page) ||
    request.page < 1 ||
    (request.annotationId !== undefined && !validAnnotationId(request.annotationId)) ||
    (request.color !== undefined && !Object.hasOwn(palette, request.color)) ||
    (request.quadPoints !== undefined && !validQuadPoints(request.quadPoints)) ||
    (request.contents !== undefined && (typeof request.contents !== "string" || request.contents.length > 100_000)) ||
    (!request.annotationId && (!request.quadPoints || !request.color))
  )
    throw new Error("Invalid PDF annotation request.");
  return request;
};

const assertEditable = (document: PDFDocument) => {
  const visited = new Set<PDFDict | PDFArray>();
  const visit = (object: unknown) => {
    if (!(object instanceof PDFDict || object instanceof PDFArray) || visited.has(object)) return;
    visited.add(object);
    if (object instanceof PDFDict) {
      if (
        object.lookup(name("Type")) === name("Sig") ||
        (object.lookup(name("FT")) === name("Sig") && object.has(name("V")))
      )
        throw new Error("This PDF contains a digital signature. Save an unsigned copy before editing its annotations.");
      for (const [, child] of object.entries()) visit(child);
    } else for (const child of object.asArray()) visit(child);
  };
  for (const [, object] of document.context.enumerateIndirectObjects()) visit(object);
};

const setAppearance = (document: PDFDocument, dictionary: PDFDict, quadPoints: number[], color?: PdfReferenceColor) => {
  const xs = quadPoints.filter((_, index) => index % 2 === 0);
  const ys = quadPoints.filter((_, index) => index % 2 === 1);
  const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (rect[0] >= rect[2] || rect[1] >= rect[3]) throw new Error("The selected PDF passage has no visible area.");
  const components = color ? palette[color] : (numbers(dictionary.lookup(name("C"))) ?? palette.yellow);
  const operator = components.length === 1 ? "g" : components.length === 4 ? "k" : "rg";
  const paint = [1, 3, 4].includes(components.length) ? components : palette.yellow;
  const originalAlpha = dictionary.lookup(name("CA"));
  const alpha =
    !color && originalAlpha instanceof PDFNumber
      ? Math.max(0, Math.min(1, originalAlpha.asNumber()))
      : color
        ? 0.35
        : 1;
  const commands = [`q /GS0 gs ${paint.join(" ")} ${operator}`];
  for (let index = 0; index < quadPoints.length; index += 8) {
    const quad = quadPoints.slice(index, index + 8);
    const points = Array.from({ length: 4 }, (_, point) => ({ x: quad[point * 2], y: quad[point * 2 + 1] }));
    const centerX = points.reduce((sum, point) => sum + point.x, 0) / 4;
    const centerY = points.reduce((sum, point) => sum + point.y, 0) / 4;
    // Other PDF editors use both perimeter and Z order for QuadPoints.
    points.sort(
      (left, right) =>
        Math.atan2(left.y - centerY, left.x - centerX) - Math.atan2(right.y - centerY, right.x - centerX),
    );
    commands.push(
      `${points.map((point, pointIndex) => `${point.x} ${point.y} ${pointIndex ? "l" : "m"}`).join(" ")} h f`,
    );
  }
  commands.push("Q");
  const appearance = document.context.flateStream(commands.join("\n"), {
    Type: "XObject",
    Subtype: "Form",
    BBox: rect,
    Resources: { ExtGState: { GS0: { Type: "ExtGState", BM: "Multiply", ca: alpha, CA: alpha } } },
  });
  dictionary.set(name("Rect"), document.context.obj(rect));
  if (color) {
    dictionary.set(name("C"), document.context.obj(paint));
    dictionary.set(name("CA"), PDFNumber.of(alpha));
  }
  dictionary.set(name("AP"), document.context.obj({ N: document.context.register(appearance) }));
};

export const savePdfAnnotation = async (root: string, value: unknown): Promise<PdfAnnotationSaveResult> => {
  try {
    const request = parseRequest(value);
    const snapshot = await queueWorkspaceRead(() => readSnapshot(root, request.path));
    if (!workspaceFileVersionsEqual(snapshot.version, request.expectedVersion)) return conflict();
    const document = await loadDocument(snapshot.content);
    const page = document.getPages()[request.page - 1];
    if (!page) throw new Error("The PDF page no longer exists.");
    let dictionary: PDFDict;
    let annotationId: string;
    if (request.annotationId) {
      const matches = highlights(document).filter(
        ({ annotation }) => annotation.annotationId === request.annotationId && annotation.page === request.page,
      );
      if (matches.length !== 1) throw new Error("The PDF annotation changed or is ambiguous. Reopen the PDF.");
      const match = matches[0];
      dictionary = match.dictionary;
      if (
        match.raw instanceof PDFRef &&
        request.color === undefined &&
        request.contents === undefined &&
        request.quadPoints === undefined
      )
        return { success: true, annotationId: annotationRefId(match.raw), version: snapshot.version };
      assertEditable(document);
      const ref = match.raw instanceof PDFRef ? match.raw : document.context.register(dictionary);
      if (!(match.raw instanceof PDFRef)) match.annotations.set(match.index, ref);
      annotationId = annotationRefId(ref);
      if (request.quadPoints) dictionary.set(name("QuadPoints"), document.context.obj(request.quadPoints));
      if (request.color || request.quadPoints)
        setAppearance(document, dictionary, request.quadPoints ?? match.annotation.quadPoints, request.color);
    } else {
      assertEditable(document);
      dictionary = document.context.obj({ Type: "Annot", Subtype: "Highlight", F: 4, P: page.ref });
      dictionary.set(name("QuadPoints"), document.context.obj(request.quadPoints!));
      setAppearance(document, dictionary, request.quadPoints!, request.color!);
      dictionary.set(name("CreationDate"), PDFString.fromDate(new Date()));
      const ref = document.context.register(dictionary);
      annotationId = annotationRefId(ref);
      page.node.addAnnot(ref);
    }
    dictionary.set(name("M"), PDFString.fromDate(new Date()));
    if (request.contents !== undefined) dictionary.set(name("Contents"), PDFHexString.fromText(request.contents));
    const content = await document.save({ updateFieldAppearances: false });
    const saved = await overwriteWorkspaceFileIfVersion(snapshot.path, content, request.expectedVersion, async () => {
      resolveWorkspacePath(root, request.path);
    });
    return saved.success ? { ...saved, annotationId } : saved;
  } catch (error) {
    return failure(error);
  }
};
