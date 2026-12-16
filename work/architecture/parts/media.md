# Media, article import and note export · `media`

[Map](../README.md) · [File index](../inventory.md) · [export import](../flows.md#export-import) · [pdf passage](../flows.md#pdf-passage) · [Decisions](../simplification.md#boundaries)

Own image display and import adapters, article retrieval and note-to-PDF rendering. [pdf](pdf.md) owns reading and annotating an existing PDF. [editor](editor.md) owns insertion into text.

## Start here

1. [`src/renderer/src/features/actions/ImportArticleAction.tsx`](../../../src/renderer/src/features/actions/ImportArticleAction.tsx) `downloadArticle` selects automated or manual import. Compare `src/shared/pdf-article-import.ts` and main `importPdfArticle`.
2. [`src/renderer/src/features/files/imageSource.ts`](../../../src/renderer/src/features/files/imageSource.ts) `imageSourceUrl` maps local resources to `media`. Follow `editorAssetHost.ts` and `useEditorImages.tsx` in the editor feature for actions.
3. [`src/renderer/src/features/files/NotePdfExportDialog.tsx`](../../../src/renderer/src/features/files/NotePdfExportDialog.tsx) `exportPdf` reads draft first. `NotePdfDocument.tsx` and `notePdfMarkdown.ts` render the print payload.
4. [`src/main/note-pdf-export.ts`](../../../src/main/note-pdf-export.ts) `registerNotePdfExportIpc` and `renderPdf` own destination, hidden document, readiness, printing and open token.

Also inspect `ImageViewer*`, `imageViewerZoom.ts`, `imageClipboard.ts`, `src/main/clipboard-files.ts`, `src/main/pdf-article-import.ts`, `features/files/{useNotePdfExport,notePdfPreferences}.ts`, `store/notePdfExportStore.ts`, `src/shared/note-pdf-export.ts` and print/dialog CSS. URL preview uses `website-preview.ts` and `public-resource.ts` separately.

## State and contracts

Article requests normalize DOI/arXiv and consult Crossref, DataCite and DOI resolver candidates. `downloadPdf` checks destinations and redirects, bounds response and validates PDF data. [Main](../../../src/main/pdf-article-import.ts) captures the workspace before lookup. A dispatched write can finish there through `createWorkspaceFileUniquely` even after a switch.

The dialog's `beginOperation` captures the workspace path and [transition generation](../../../src/renderer/src/store/workspaceTransitionStore.ts). Only the mounted dialog in that same generation may refresh the tree, issue a notification, offer fallback actions, display errors or close on completion. Cancelling a switch or returning to the same folder still invalidates pending results. An Open PDF action issued before normal dismissal remains usable in its original workspace. See the [delayed download](../../../tests/pdf-article-import.test.ts) and [dialog lifetime](../../../tests/import-article-action.vitest.tsx) tests.

Remote image/data/blob sources bypass `toMediaUrl`, subject to content policy. Local images use main path resolution. Generated image files and insertion lifetimes differ.

Export reads `editorText` or disk and passes options normalized from localStorage. Legacy font size maps against 15 px now. `renderNotePdfMarkdown` omits YAML, escapes raw HTML and handles math, lists, callouts and PDF references independently of live preview. A token selects a trusted hidden renderer. Wait for document readiness, fonts and images before `printToPDF`. Main writes the chosen file, destroys the window and removes payload. The dialog preview clips overflowing columns to the visible page area; the separate print stylesheet retains its pagination rules. The separate single-use open token expires in ten minutes. Cancel returns without a write.

## Change guide

To change default document scale, edit `normalizeNotePdfExportOptions` and defaults, then compare dialog preview and print CSS variables. Keep legacy migration deliberate. No need to edit PDF.js or CodeMirror. For remote source policy consult [runtime](runtime.md) and [notes](notes.md) since article and website paths validate separately.

## Verification

Check draft priority, migration, escaped HTML, cancel/error, slow download under switch, local fallback, image URL scope and zoom. Tests do not establish native print fidelity, clipboard behavior or live provider availability.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/note-pdf-export.test.ts tests/note-pdf-export-dialog.vitest.tsx tests/pdf-article-import.test.ts tests/import-article-action.vitest.tsx tests/image-viewer.vitest.tsx tests/image-clipboard.vitest.ts tests/image-interactions.vitest.ts tests/public-resource.test.ts tests/website-preview.test.ts
```
