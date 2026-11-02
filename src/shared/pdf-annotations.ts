import type { WorkspaceFileVersion } from "./file-item";
import type { FileOperationResult } from "./file-operations";
import type { PdfReferenceColor, PdfTextSelection } from "./pdf-reference";

export interface PdfAnnotation {
  annotationId: string;
  page: number;
  quadPoints: number[];
  color: PdfReferenceColor;
  contents: string;
  selection?: PdfTextSelection;
}

export interface PdfAnnotationSaveRequest {
  path: string;
  expectedVersion: WorkspaceFileVersion;
  page: number;
  annotationId?: string;
  quadPoints?: number[];
  color?: PdfReferenceColor;
  contents?: string;
  selection?: PdfTextSelection;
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
