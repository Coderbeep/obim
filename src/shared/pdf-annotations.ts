import type { WorkspaceFileVersion } from "./file-item";
import type { FileOperationResult } from "./file-operations";
import type { PdfReferenceColor } from "./pdf-reference";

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
