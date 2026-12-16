# PDF annotations

**Current** · [Map](../README.md) · [Review](../review.md)

Which marks actually live in PDF bytes?

**Read first**  [`saveHighlight`](../../../../src/renderer/src/features/files/PDFViewer.tsx#L1676) → [`savePdfAnnotation`](../../../../src/renderer/src/features/files/pdfAnnotationService.ts#L9) → [`savePdfAnnotation`](../../../../src/main/pdf-annotations.ts#L233)

## Rules and authoritative data

The versioned PDF stores the page's annotation dictionaries, quadrilaterals, color, appearance and optional contents. The viewer can match an embedded mark to a [cited range](links.md) and combine backlinks while retaining the embedded color. This is a display join. Geometry alone cannot prove persistence.

A new highlight needs a page, valid quadrilaterals and color. The viewer checks the current file generation and interaction around saving. Main reopens a snapshot, compares version, checks page and a unique match for edits, and refuses edits to signed documents via [`assertEditable`](../../../../src/main/pdf-annotations.ts#L171). It registers a new object or updates the existing one and conditionally replaces the PDF. Resizing can preserve the same indirect reference. A stale write can fail without committing the proposed geometry.

Requesting only an existing indirect ID can avoid writing. A direct dictionary may be promoted during a write. [`copyReference`](../../../../src/renderer/src/features/files/PDFViewer.tsx#L1645) instead derives text for a direct object or falls back to the page. Copying that reference does not invoke promotion.

## Callers and limits

Viewer selection, resize and color actions consume geometry and [file publication](files.md). PDF.js rendering, page search and the geometry worker are supporting projections. Markdown backlinks, companion files and exported note PDFs have separate lifetimes. An external PDF rebuild can invalidate object IDs or text positions. There is no verified cross-rebuild identity guarantee.

**Tests**  [pdf-annotations.test.ts](../../../../tests/pdf-annotations.test.ts) · [pdf-annotation-geometry.vitest.ts](../../../../tests/pdf-annotation-geometry.vitest.ts) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx) · [pdf-reference.vitest.ts](../../../../tests/pdf-reference.vitest.ts) · [pdf-viewport.vitest.ts](../../../../tests/pdf-viewport.vitest.ts)

**Evidence**  [L14](../evidence/language.md#l14) [C17](../evidence/capabilities.md#c17) [A12](../evidence/authority.md#a12) [A13](../evidence/authority.md#a13) [S15](../evidence/structure.md#s15) [B12](../evidence/behavior.md#b12) [B13](../evidence/behavior.md#b13)
