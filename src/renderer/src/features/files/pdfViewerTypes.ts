import type { PdfTextSelection, PdfReferenceColor } from "@renderer/shared/pdfReference";
export interface PdfViewerReference {
  page: number;
  selection?: PdfTextSelection;
  color?: PdfReferenceColor;
  annotationId?: string;
  quadPoints?: number[];
  contents?: string;
  fill?: string;
  selectionKeys?: string[];
  temporary?: boolean;
}
export interface PdfLinkAnnotation {
  action?: string;
  contentsObj?: { str?: string };
  dest?: string | unknown[];
  id?: string;
  rect?: number[];
  subtype?: string;
  titleObj?: { str?: string };
  unsafeUrl?: string;
  url?: string;
}

export interface PdfOutlineEntry {
  depth: number;
  dest?: string | unknown[];
  title: string;
}
