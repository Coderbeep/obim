import type { PDFDocumentProxy } from "pdfjs-dist";
import { pdfHighlightColors, type PdfAnnotation } from "@shared/pdf-annotations";
import { pdfQuadPointsEqual } from "./pdfAnnotationGeometry";

export interface ViewerHighlight extends PdfAnnotation {
  fill?: string;
}

export function highlightFill(color: PdfAnnotation["color"]) {
  const rgb = pdfHighlightColors[color].map((component) => Math.round(component * 255));
  return `rgb(${rgb.join(" ")} / 0.35)`;
}

// Keep managed highlights out of the page bitmap. Forms, ink and other PDF annotations still render normally.
export function createHighlightLayer(document: PDFDocumentProxy, marks: PdfAnnotation[]) {
  const original = new Map<number, PdfAnnotation[]>();
  for (const mark of marks) {
    const group = original.get(mark.page) ?? [];
    group.push(mark);
    original.set(mark.page, group);
  }
  const fills = new Map<string, string>();
  async function getPage(pageNumber: number) {
    const page = await document.getPage(pageNumber);
    const managed = original.get(pageNumber);
    if (!managed || !document.annotationStorage) return page;
    const annotations = await page.getAnnotations({ intent: "display" }).catch(() => []);
    const byId = new Map(managed.map((mark) => [mark.annotationId, mark]));
    const direct = managed.filter((mark) => mark.annotationId.startsWith("pdfobj:"));
    for (const annotation of annotations) {
      if (annotation.subtype !== "Highlight") continue;
      const mark = annotation.id.startsWith("annot_")
        ? direct.find(
            (candidate) =>
              !fills.has(candidate.annotationId) &&
              annotation.quadPoints &&
              pdfQuadPointsEqual(candidate.quadPoints, Array.from(annotation.quadPoints)),
          )
        : byId.get(annotation.id);
      if (!mark) continue;
      document.annotationStorage.setValue(annotation.id, { noView: true });
      const rgb = annotation.color?.length === 3 ? annotation.color.join(" ") : "255 255 0";
      fills.set(mark.annotationId, `rgb(${rgb} / ${annotation.opacity ?? 1})`);
    }
    original.delete(pageNumber);
    return page;
  }
  return { document, getPage, fills };
}
