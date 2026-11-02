# PDF-owned annotations

Status: Implemented; interactive acceptance pending
Updated: 2026-11-02
Branch: `pdf-embedded-annotations`

## Purpose and accepted contract

The user requested that passage highlights travel inside ordinary PDFs, following file-over-app, and authorized implementation on a separate branch for subsequent interactive testing. This supersedes the earlier PDF annotation/viewer records' requirement that PDFs remain untouched and that a highlight only exists while a Markdown reference exists.

- A PDF owns each highlight's existence, native page geometry, persistent identifier and color.
- Selecting a passage and choosing a color saves a standard Highlight annotation and copies its Markdown reference. A saved highlight can be copied and recolored without a source note.
- Markdown owns links to those highlights. Deleting a link never deletes the PDF annotation; recoloring the annotation never rewrites notes.
- New links target the annotation's standard `/NM` identifier using `comment=`, retaining page and optional text selection as a fallback. Existing passage and page links remain readable. Copying or recoloring a legacy passage explicitly saves it into the PDF; opening it alone does not modify files.
- “Referenced in” remains derived from Markdown, including unsaved buffers. Note paths are not embedded in PDFs.
- PDFs created by other tools retain their content and other annotations. Existing highlights without `/NM` receive an identifier only on explicit copy/recolor. Encrypted and signed documents remain viewable; editing requires an unencrypted/unsigned copy.
- File writes compare the version read with the viewer's document snapshot, and use existing atomic workspace writes. External changes produce a conflict instead of overwriting newer data.

Out of scope: full PDF editing, OCR, annotation deletion, automatic bulk migration, embedded Markdown notes, and changing companion-folder ownership.

## Decisions

### E-001 — Standard PDF annotations (active, 2026-11-02)

Use native Highlight annotations with `/QuadPoints`, `/C`, `/AP`, `/Contents`, `/NM` and optional `/ObimSelection` fallback metadata. The standard appearance keeps highlights useful outside obim. PDF.js remains the renderer. Its installed writer does not support reading/writing `/NM`, so `pdf-lib` provides the backend mutation layer. Revisit if PDF.js exposes the needed identity support.

### E-002 — One authoritative color (active, 2026-11-02)

New Markdown links omit color; the PDF is authoritative. Legacy link colors remain compatible until the passage is saved as an annotation. Backlinks are derived to avoid a second relationship store that would need updates when notes move.

### E-003 — Explicit adoption and guarded writes (active, 2026-11-02)

Opening PDFs never migrates them. Copy/recolor adopts legacy passages and unnamed external highlights. The viewer reads annotations, bytes and file version together. Save checks that version before parsing and immediately before atomic replacement. Signed/encrypted documents are refused for mutation rather than rewritten unsafely.

## Acceptance and validation

- [x] Native highlight persists across reopening without any note (real-PDF round trip and viewer tests).
- [x] Copied Markdown opens the annotation by ID, with page/passage fallback if missing (reference and viewer tests).
- [x] Recolor updates the same annotation and leaves notes unchanged (backend and viewer tests).
- [x] Deleting the final Markdown reference leaves the native highlight intact (viewer test).
- [x] External highlights can be copied/recolored while unrelated PDF objects survive (real-PDF tests).
- [x] Conflicting, invalid, signed and encrypted save requests preserve the original file (backend tests).
- [x] Existing passage links and move/rename repair remain compatible (reference/integrity suite, including legacy empty-item-index migration).
- [x] Type checks, lint and automated tests pass.

Interactive testing in obim and external PDF editors remains a user follow-up after implementation. Cross-editor preservation of `/NM` is not universally guaranteed; page and selection fallback are retained for this reason.

## Execution state

Implementation in an isolated checkout at `/private/tmp/obim-pdf-embedded`, based on `dev` commit `8e18276`. The main checkout's unrelated uncommitted changes are preserved. Backend, link parsing, selection geometry and viewer integration are implemented and independently reviewed.

Validation evidence:

- Full Vitest suite: 237 files passed, 2,976 tests passed and 7 pre-existing expected failures. The additional legacy-index migration case passed separately, followed by the focused PDF suite.
- Node, renderer and tests TypeScript checks; full ESLint; production Electron/Vite build; `git diff --check` passed.
- Separate Poppler rendering confirms both Z-ordered and perimeter-ordered 80×20 highlights fill 1,600 pixels at the expected position. Real PDF.js parsing/rendering verified ordinary, perimeter, rotated, cropped and UserUnit=2 PDFs with original text intact.
- Viewer regressions cover standalone annotations, ID navigation (including repeated names on different pages), PDF-only recoloring, final-link removal, save-before-copy, failed saves, and successful persistence despite clipboard failure.

No desktop windows were opened. Next step: restart obim from this branch and test the workflow with real workspace PDFs and an external editor. Check saved highlights after closing/reopening the file, copied references in Markdown, color changes and preservation of pre-existing annotations.
