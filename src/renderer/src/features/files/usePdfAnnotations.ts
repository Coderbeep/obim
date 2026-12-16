import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { workspaceFileVersionsEqual, type WorkspaceFileVersion } from "@shared/file-item";
import type { PdfAnnotation } from "@shared/pdf-annotations";
import type { PdfReferenceColor } from "@renderer/shared/pdfReference";
import { resolvePdfTextSelectionRanges } from "@renderer/shared/pdfReference";
import type { PdfViewerReference } from "./pdfViewerTypes";
import { highlightFill, type ViewerHighlight } from "./pdfHighlightLayer";
import { pdfQuadPointsEqual } from "./pdfAnnotationGeometry";
import { savePdfAnnotation } from "./pdfAnnotationService";
import { textItemsFromContent } from "./pdfTextLayer";
import { pdfPassageText } from "./pdfSearch";

type Adoption = {
  document: PDFDocumentProxy;
  sourceRevision: string;
  annotations: PdfAnnotation[];
  version: WorkspaceFileVersion | null;
  annotationError: string | null;
};
type Session = { path: string; sourceRevision: string; adopted: Adoption | null; pathIdentity: object };
export function usePdfAnnotations(file: { path: string; version?: WorkspaceFileVersion }) {
  const [reloadRevision, setReloadRevision] = useState(0);
  const sourceRevision = `${file.path}:${reloadRevision}`;
  const sessionRef = useRef<Session>({ path: file.path, sourceRevision, adopted: null, pathIdentity: {} });
  const session =
    sessionRef.current.path === file.path && sessionRef.current.sourceRevision === sourceRevision
      ? sessionRef.current
      : {
          path: file.path,
          sourceRevision,
          adopted: null,
          pathIdentity: sessionRef.current.path === file.path ? sessionRef.current.pathIdentity : {},
        };
  useLayoutEffect(() => {
    if (sessionRef.current.path !== file.path || sessionRef.current.sourceRevision !== sourceRevision)
      sessionRef.current = session;
  }, [file.path, sourceRevision, session]);
  const [state, setState] = useState<{ session: Session; marks: ViewerHighlight[] }>({ session, marks: [] });
  const marks = state.session.pathIdentity === session.pathIdentity ? state.marks : [];
  const operationRef = useRef<{ session: Session; token: object } | null>(null);
  const [operation, setOperation] = useState<{
    session: Session;
    token: object;
    preview: { original: PdfViewerReference; preview: PdfViewerReference } | null;
  } | null>(null);
  const busy = operation?.session === session;
  const preview = busy ? operation.preview : null;
  const localVersions = useRef<{ session: Session; versions: WorkspaceFileVersion[] }>({ session, versions: [] });
  const fileRevision = file.version
    ? `${file.version.id ?? ""}-${file.version.mtimeMs}-${file.version.sizeBytes}`
    : "current";
  const observed = useRef({ path: file.path, revision: fileRevision });
  useLayoutEffect(() => {
    if (observed.current.path !== file.path) {
      observed.current = { path: file.path, revision: fileRevision };
      localVersions.current = { session, versions: [] };
      return;
    }
    // Watcher echoes can arrive before the save promise records its version.
    if (observed.current.revision === fileRevision || busy) return;
    observed.current.revision = fileRevision;
    const versions = localVersions.current.session === session ? localVersions.current.versions : [];
    const index = file.version ? versions.findIndex((saved) => workspaceFileVersionsEqual(saved, file.version!)) : -1;
    if (index >= 0) {
      versions.splice(0, index + 1);
      return;
    }
    localVersions.current = { session, versions: [] };
    setReloadRevision((revision) => revision + 1);
  }, [file.path, file.version, fileRevision, busy, session]);
  useEffect(
    () => () => {
      sessionRef.current = { ...sessionRef.current, adopted: null };
      operationRef.current = null;
    },
    [],
  );
  const reload = useCallback(() => setReloadRevision((revision) => revision + 1), []);
  const reset = useCallback(() => {
    sessionRef.current = { ...sessionRef.current, adopted: null };
    operationRef.current = null;
    setOperation(null);
    setState({ session: sessionRef.current, marks: [] });
  }, []);
  const adopt = useCallback((adopted: Adoption) => {
    const next = { ...sessionRef.current, adopted };
    sessionRef.current = next;
    operationRef.current = null;
    setOperation(null);
    localVersions.current = { session: next, versions: [] };
    setState({ session: next, marks: adopted.annotations });
  }, []);
  const save = useCallback(
    async (reference: PdfViewerReference, color: PdfReferenceColor, resizedPoints?: number[]) => {
      if (sessionRef.current !== session) throw new Error("The PDF changed before the highlight was saved.");
      if (operationRef.current?.session === session) throw new Error("A PDF highlight is already being saved.");
      const adopted = session.adopted;
      const expectedVersion = adopted?.version;
      if (!expectedVersion || !adopted || adopted.sourceRevision !== sourceRevision)
        throw new Error(adopted?.annotationError ?? "Reload the PDF before saving highlights.");
      const token = {};
      operationRef.current = { session, token };
      setOperation({
        session,
        token,
        preview: resizedPoints ? { original: reference, preview: { ...reference, quadPoints: resizedPoints } } : null,
      });
      const current = () => sessionRef.current === session && operationRef.current?.token === token;
      try {
        const quadPoints = resizedPoints ?? reference.quadPoints;
        let annotationId = reference.annotationId;
        let contents = "";
        if (!quadPoints?.length) throw new Error("The selected PDF text could not be measured. Select it again.");
        if (reference.selection) {
          const page = await adopted.document.getPage(reference.page);
          const items = textItemsFromContent(await page.getTextContent({ includeMarkedContent: true }));
          const ranges = resolvePdfTextSelectionRanges(reference.selection, items)?.ranges;
          if (!ranges?.length) throw new Error("The selected PDF text no longer exists on this page.");
          contents = pdfPassageText(items, ranges);
          if (!annotationId) {
            const matches = marks.filter(
              (mark) => mark.page === reference.page && pdfQuadPointsEqual(mark.quadPoints, quadPoints),
            );
            if (matches.length > 1)
              throw new Error(
                "Several saved highlights cover this text. Click a highlight to choose which one to change.",
              );
            annotationId = matches[0]?.annotationId;
          }
        }
        if (!current()) throw new Error("The PDF changed before the highlight was saved.");
        const result = await savePdfAnnotation({
          path: session.path,
          expectedVersion,
          page: reference.page,
          annotationId,
          ...(resizedPoints ? { quadPoints } : { color }),
          ...(!annotationId ? { quadPoints, contents } : {}),
        });
        if (!result.success) throw new Error(result.error);
        if (!current())
          throw new Error("The highlight was saved in the previous PDF. Reopen it to copy its reference.");
        adopted.version = result.version;
        localVersions.current = { session, versions: [...localVersions.current.versions.slice(-15), result.version] };
        const saved: ViewerHighlight = {
          page: reference.page,
          annotationId: result.annotationId,
          fill: resizedPoints && annotationId ? reference.fill : highlightFill(color),
          quadPoints,
          color,
          contents:
            marks.find((mark) => mark.page === reference.page && mark.annotationId === annotationId)?.contents ??
            contents,
        };
        setState((previous) => ({
          session,
          marks: annotationId
            ? previous.marks.map((mark) =>
                mark.page === reference.page && mark.annotationId === annotationId ? saved : mark,
              )
            : [...previous.marks, saved],
        }));
        return saved;
      } finally {
        if (current()) {
          operationRef.current = null;
          setOperation(null);
        }
      }
    },
    [marks, session, sourceRevision],
  );
  return {
    sourceRevision,
    reload,
    reset,
    adopt,
    marks,
    preview,
    busy,
    canEdit: !!session.adopted?.version && session.adopted.sourceRevision === sourceRevision,
    save,
  };
}
