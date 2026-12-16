# Reference integrity

**Latent** · [Map](../README.md) · [Review](../review.md)

Which target does a note mention, particularly after moves?

**Read first**  [`usePdfReferences`](../../../../src/renderer/src/features/files/usePdfReferences.ts#L29) → [`resolveLinkedWorkspaceItem`](../../../../src/renderer/src/features/files/workspaceFileResolver.ts#L275) → [`rewriteNoteLinksWithCount`](../../../../src/shared/note-link-updates.ts#L70) → [`applyBackgroundNoteLinkMoveAtom`](../../../../src/renderer/src/store/fileBufferStore.ts#L47)

## Rules and authoritative data

Markdown occurrences carry destinations, labels and source positions. A target can be a file, heading, PDF page, range or annotation reference. Resolution depends on the source location and tree. [`resolveWikiNoteWorkspaceTarget`](../../../../src/renderer/src/features/files/workspaceFileResolver.ts#L181) can distinguish ambiguous shorthand from a qualified target. An index hit is only a candidate.

For a cited passage, copying produces Markdown. Once authored, the viewer suppresses indexed entries for buffered paths, reparses known Markdown files, excludes unresolved captured conflicts and requires the resolved PDF path to match. Duplicate ranges can share one yellow mark. Removing the last range reference clears that derived mark. Linking only a page creates no passage highlight. A citation to an embedded object can disappear while the object survives.

On relocation the shared rewriter plans source span changes using pre- and post-move paths. [File collection](files.md) controls disk rollback. The renderer separately reconciles accepted typing against optimistic locations. [`repairPdfReferenceTarget`](../../../../src/renderer/src/features/files/pdfReferenceActions.ts#L14) demands a still-valid choice and a unique occurrence. Repeated destinations require manual editing. Remaining ambiguity can block a [draft](drafts.md) save.

## Callers and limits

Editor link actions, search suggestions, inspector, PDF viewer, file moves and the repair dialog consume the model. The editor package supplies syntax. [PDF annotations](marks.md) owns embedded identity. [Companion folders](files.md) can contain uncited notes. Responsibility for ambiguous references remains distributed across ordinary lookup, move-time history and user choice. No single resolver was found that could authorize all three.

**Tests**  [internal-link-resolution.test.ts](../../../../tests/internal-link-resolution.test.ts) · [note-link-updates.test.ts](../../../../tests/note-link-updates.test.ts) · [pdf-reference-integrity.test.ts](../../../../tests/pdf-reference-integrity.test.ts) · [pdf-note-citations.vitest.ts](../../../../tests/pdf-note-citations.vitest.ts) · [pdf-background-link-conflicts.vitest.ts](../../../../tests/pdf-background-link-conflicts.vitest.ts) · [pdf-reference-actions.vitest.ts](../../../../tests/pdf-reference-actions.vitest.ts) · [pdf-viewer.vitest.tsx](../../../../tests/pdf-viewer.vitest.tsx)

**Evidence**  [L14](../evidence/language.md#l14) [L15](../evidence/language.md#l15) [A12](../evidence/authority.md#a12) [A14](../evidence/authority.md#a14) [S15](../evidence/structure.md#s15) [S19](../evidence/structure.md#s19) [B12](../evidence/behavior.md#b12) [B14](../evidence/behavior.md#b14) [B19](../evidence/behavior.md#b19)
