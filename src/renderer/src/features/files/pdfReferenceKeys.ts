import { serializePdfTextSelection } from "@shared/pdf-reference";
import type { PdfTextSelection } from "@renderer/shared/pdfReference";
import type { PdfViewerReference } from "./pdfViewerTypes";
export const selectionKey = (page: number, range: PdfTextSelection) =>
  `linked-reference-${page}-${serializePdfTextSelection(range)}`;
export const referenceKey = (ref: Pick<PdfViewerReference, "page" | "annotationId" | "selection">) =>
  ref.annotationId
    ? `${ref.page}:${ref.annotationId}`
    : ref.selection
      ? selectionKey(ref.page, ref.selection)
      : undefined;
