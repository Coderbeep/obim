# PDF viewing, citations and annotations · `pdf`

[Map](../README.md) · [File index](../inventory.md) · [pdf passage](../flows.md#pdf-passage) · [move](../flows.md#move) · [Later work](../simplification.md#link-parity)

Own PDF viewing, text geometry, page and passage locators, embedded annotations and companion-note semantics. [media](media.md) handles import/export. [files](files.md) commits moves. [notes](notes.md) owns authored link changes.

## Start here

1. [`src/renderer/src/features/files/PDFViewer.tsx`](../../../src/renderer/src/features/files/PDFViewer.tsx) Compare `copyTextReference`, `copySavedReference`, `highlightSelection` and `persistReference`. Inspect the rendering effects only for page/geometry changes.
2. [`src/renderer/src/shared/pdfReference.ts`](../../../src/renderer/src/shared/pdfReference.ts) `pdfReferenceMarkdown` writes portable links. Compare `packages/editor/src/shared/pdf-reference.ts` parsing and `features/files/usePdfReferences.ts` lookup.
3. [`src/renderer/src/features/files/pdfAnnotationGeometry.ts`](../../../src/renderer/src/features/files/pdfAnnotationGeometry.ts) `pdfSelectionQuadPoints`, `pdfAnnotationTextRanges` and `pdfHighlightContains` translate hit testing. `pdfGeometryClient.ts` manages work.
4. [`src/main/pdf-annotations.ts`](../../../src/main/pdf-annotations.ts) `savePdfAnnotation` validates the snapshot and modifies PDF objects. For companion notes start in `explorer-pdf-notes.ts`.

`features/files/{pdfSearch,pdfTextLayer,pdfViewport,pdfHighlightRects,pdfGeometry*,pdfReferenceActions,pdfAnnotationService,useOpenPdfNote,revealPdfCitation,PdfLinkTargetDialog,PDFViewer.css}*`, `store/pdfLinkTargetStore.ts` and `shared/pdf{DeepLink,ReferenceHover}.ts` cover navigation and ambiguity. `src/shared/{pdf-annotations,explorer-pdf-notes,pdf-reference*,pdf-workspace-destination}.ts` and corresponding IPC handlers define boundaries.

## State and contracts

PDF.js loads via its own `pdf.worker.min.mjs?url` and external font/map/wasm assets. Text layer streaming yields batches of eight with cancellation and stable marked-content ordering. Separate `pdfGeometry.worker.ts` processes client messages through `pdfGeometryProtocol.ts`. Client can fall back locally, cancel, release pages and dispose. Render tasks, layers and documents have distinct cleanup. Text indices and offsets are durable citation data. DOM pixels vary with zoom, page rotation and spread.

`#page=` with `&selection=` or `&annotation=` travels in wiki or Markdown links. Open buffers override indexed mentions. Removing the last textual citation can clear a derived highlight without editing the PDF. Embedded highlights keep standard PDF objects, QuadPoints and appearance. Annotation writes check expected version and generation. A direct dictionary lacks a portable ID, so viewer copy derives text ranges instead. Main can promote it on a write.

`<file>.pdf.notes` groups companion Markdown. Create/attach/import/move use explorer-specific IPC and exclusive multi-root moves. `repairPdfReferenceTarget` edits Markdown through the buffer queue. Never identify a PDF solely by a nonunique basename.

## Change guide

For missed highlight clicks, compare viewport coordinates, rotated quads, `applyPdfHitPolygon`, CSS stacking and text layer offsets. Leave serializer and PDF bytes untouched. For a locator format change include package parser, [search](search.md) projection, move rewrite, deep links, clipboard and export.

## Verification

Check cancellation offscreen, rotated hit boxes, split-word columns, copy without writes, foreign annotations and stale saves. Inspect real rendering, selection, zoom and large-file responsiveness separately. `tests/fixtures/pdf/split-word-columns.pdf` is a fixture.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/pdf-text-layer.test.ts tests/pdf-geometry.test.ts tests/pdf-annotation-geometry.vitest.ts tests/pdf-reference.vitest.ts tests/pdf-viewer.vitest.tsx tests/pdf-annotations.test.ts tests/pdf-note-citations.vitest.ts tests/pdf-notes-move-recovery.test.ts
```
