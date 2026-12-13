import type { WorkspaceFileVersion } from "./file-item";
import type { FileOperationResult } from "./file-operations";
import type { PdfReferenceColor } from "./pdf-reference";

export const pdfHighlightColors: Record<PdfReferenceColor, number[]> = {
  yellow: [1, 0.85, 0.2],
  green: [0.3, 0.8, 0.4],
  blue: [0.3, 0.6, 1],
  purple: [0.7, 0.45, 0.9],
  red: [1, 0.35, 0.35],
};

export interface PdfAnnotation {
  annotationId: string;
  page: number;
  quadPoints: number[];
  color: PdfReferenceColor;
  contents: string;
}

export interface PdfAnnotationSaveRequest {
  path: string;
  expectedVersion: WorkspaceFileVersion;
  page: number;
  annotationId?: string;
  quadPoints?: number[];
  color?: PdfReferenceColor;
  contents?: string;
}

export type PdfAnnotationsReadResult = FileOperationResult<{
  content: Uint8Array;
  version: WorkspaceFileVersion;
  annotations: PdfAnnotation[];
}>;

export type PdfAnnotationSaveResult = FileOperationResult<{
  version: WorkspaceFileVersion;
  annotationId: string;
}>;
