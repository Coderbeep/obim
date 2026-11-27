# PDF passages, highlights and Markdown references

**Current behavior on `dev` · 27 November 2026**

1. Select text on one PDF page and choose **Copy reference**. Paste the link wherever you are writing. A new selection copies a vault-relative passage wikilink. A saved native highlight with an indirect object reference copies an annotation wikilink. The existing Markdown-link fallback handles reserved filename characters.
2. Obim highlights each distinct cited passage once. All notes in the workspace count, including unsaved editor buffers. Deleting one of several mentions preserves the highlight. Deleting the last clears it. Page-only links navigate to the page.
3. Click the highlighted passage to see each occurrence grouped by note, with a heading or line and a short excerpt. Choose an occurrence to reveal that link in the editor. The reader reuses an open note and can open it alongside the PDF if there is room.
4. Choose a color to save an independent native PDF highlight. **Adjust selection…** can replace its geometry on the same page while keeping its annotation ID. **Highlights** lists saved marks and cited passages. **Copy page link** works on a scanned page.

The clipboard has no destination note yet, so it uses the established workspace link. For example, a note can contain:

```markdown
We used the [[Papers/Instrument study.pdf#page=1&selection=0,0,1,5|same instrument]] for both measurements.
```

Markdown owns the citation and its location. The reader builds passage highlights from these links and stores lookup information in a disposable index. Standard inline Markdown links and reference definitions also work. A native color highlight lives in the PDF and survives removal of its citations. Pasting a passage link never writes the PDF or creates a companion note.

## Interaction precedents

The selection menu and direct return to a source follow the Zotero reader. The copy-and-paste gesture and passage backlink highlighting follow the Obsidian PDF++ workflow. Obim uses PDF.js text positions and native PDF highlight geometry. [Zotero PDF reader](https://www.zotero.org/support/pdf_reader) · [PDF++ backlink highlighting](https://github.com/RyotaUshio/obsidian-pdf-plus#backlink-highlighting) · [PDF.js](https://mozilla.github.io/pdf.js/)

## Regression evidence

The [split-word fixture](../../tests/fixtures/pdf/split-word-columns.pdf) has two font runs in “microscope” plus a second column. Chromium reported two selection rectangles for the word. The reader joins the touching fragments on the same baseline and preserves the column gap. The note-derived overlay, captured selection preview and newly saved native geometry use this measurement.

A headless Chromium run opened the built reader and editor beside one another. It copied the word, pasted the reference under two headings, reopened the workspace, and found one continuous highlight with two backlinks. Activating the second backlink selected the link under the second heading. Deleting the links one at a time removed the highlight only after the second deletion. The PDF remained byte-identical throughout.

[Reader with two citations in one note](pdf-passage-references.png)

Passage links store PDF.js text-item offsets. Replacing the source PDF with a differently laid out edition can move a passage. Missing ranges open their recorded page and report the problem. A native PDF reader sees saved native annotations. Markdown-derived highlights are rendered by Obim.

## Earlier native-annotation contract and implementation history

The following records describe the earlier versions. The current workflow above supersedes earlier combined save-and-copy actions and the earlier behavior of painting a selection link only when followed.

The user requested that passage highlights travel inside ordinary PDFs, following file-over-app, and authorized implementation on a separate branch for subsequent interactive testing. This supersedes the earlier PDF annotation/viewer records' requirement that PDFs remain untouched and that a highlight only exists while a Markdown reference exists.

- A PDF owns each highlight's existence, native page geometry, object identity and color.
- Selecting a passage and choosing a color saves a standard Highlight annotation and copies its Markdown reference. A saved highlight can be copied and recolored without a source note.
- Markdown owns links to those highlights. Deleting a link never deletes the PDF annotation; recoloring the annotation never rewrites notes.
- Copied links use readable Obsidian wikilinks: `[[Papers/My Paper.pdf#page=4&selection=2,13,2,24|My Paper, p. 4]]` for a passage, or `[[Papers/My Paper.pdf#page=4&annotation=123R|My Paper, p. 4]]` for a saved PDF annotation. Current encoded Markdown links remain supported. Copying a plain passage makes no PDF edit; choosing a highlight color saves the annotation and copies its annotation link. Obsolete color/scope/comment formats, rooted Markdown paths, raw/absolute Markdown URL fallbacks, and old text-index recovery are no longer supported.
- “Referenced in” remains derived from Markdown, including unsaved buffers. Note paths are not embedded in PDFs.
- Clicking another highlight retargets the popover in one click. Successful Copy Reference closes its originating popover; a late copy completion cannot close a newer popover. References show a pointer cursor without blocking text selection.
- PDFs created by other tools retain their content and other annotations. Annotation links use the PDF's existing indirect object references and do not require an `/NM` UUID. Existing PDF dictionary entries are preserved when saving, but legacy `/NM` names and `/ObimSelection` fields are not read into the runtime reference model. Encrypted and signed documents remain viewable; editing requires an unencrypted/unsigned copy.
- File writes compare the version read with the viewer's document snapshot, and use existing atomic workspace writes. External changes produce a conflict instead of overwriting newer data.

Out of scope: full PDF editing, OCR, annotation deletion, automatic bulk migration, embedded Markdown notes, and changing companion-folder ownership.

## Decisions

### E-001 — Standard PDF annotations with named identity (superseded by E-004, 2026-11-03)

Use native Highlight annotations with `/QuadPoints`, `/C`, `/AP`, `/Contents`, `/NM` and optional `/ObimSelection` fallback metadata. The standard appearance keeps highlights useful outside obim. PDF.js remains the renderer. Its installed writer does not support reading/writing `/NM`, so `pdf-lib` provides the backend mutation layer. Revisit if PDF.js exposes the needed identity support.

### E-002 — One authoritative color (active, 2026-11-02)

New links omit color; the PDF is authoritative. Legacy color parameters are rejected under E-005. Backlinks are derived to avoid a second relationship store that would need updates when notes move.

### E-003 — Explicit adoption and guarded writes (active, 2026-11-02)

Opening PDFs never migrates them. Choosing a color saves a selected passage as an annotation. Copying an existing indirect annotation needs no write; malformed direct annotation dictionaries can be made indirect on explicit copy/recolor. The viewer reads annotations, bytes and file version together. Save checks that version before parsing and immediately before atomic replacement. Signed/encrypted documents are refused for mutation rather than rewritten unsafely.

### E-004 — Obsidian-compatible links and PDF object references (compatibility clauses superseded by E-005, 2026-11-03)

The user requested the same link system as Obsidian after reviewing selection versus annotation links. Generate standard Markdown wrappers (also supported by Obsidian), URI-encoded vault-root folder paths without a leading slash, and exactly one locator: `page` plus `selection` or `annotation`. Annotation IDs use PDF.js's `123R`/`123R1` object-reference syntax. Stop generating `obim-scope`, `comment` links, UUID identity metadata and custom selection metadata in PDFs. Continue reading old forms; do not rewrite notes or PDFs merely on opening.

The existing folder-path resolver must prefer exact vault-root URI paths for new unmarked links and decode them once. Explicit `./` and `../` paths remain note-relative. Legacy marked/rooted/absolute interpretations remain supported where unambiguous. Move and rename repairs preserve annotation fragments and do not add scope to new-format links.

This is a link/storage identity compatibility change, not a full Obsidian UI or wikilink implementation. PDF-owned highlight persistence and the previously approved popover/cursor fixes remain required. Existing indirect annotation references must survive our recolor saves; outside editors can renumber objects, matching the same limitation of Obsidian's annotation links. A missing annotation opens its recorded page and reports the missing target.

Implementation milestones: (1) parser/serializer/path compatibility and native object identities; (2) viewer selection copy, annotation navigation/backlinks and legacy resolution; (3) real-PDF/PDF.js ID round trips, move/link and viewer regressions, type/lint/build checks and independent review.

### E-005 — One supported locator format and explicit repository migration (wrapper extended by E-006, 2026-11-03)

The user explicitly requested making old reference links unusable and updating links in `/Users/coderbeep/Documents/30-obim-repository`. Runtime parsers/resolvers now support only encoded vault-root or explicit note-relative URI paths and `page` with at most one `selection` or `annotation` locator. Reject obsolete/unknown parameters, duplicates, mixed locators, and old path spellings; do not fall back to an exact filename or page open for rejected legacy references. Plain selection links whose syntax was already current remain valid because their bytes are indistinguishable from the current format.

Remove note-owned color rewrites, parsed compatibility fields and empty-item-index recovery. Internal absolute filesystem inputs remain separate from authored Markdown destinations. Existing unrelated PDF metadata is preserved, not deleted.

Persistent highlight paint comes only from native PDF annotations. A plain selection link describes a passage and is emphasized when followed; its mere existence in a note does not create a saved yellow highlight. “Referenced in” for a saved annotation follows its object ID. This removes the old note-projected highlight model and avoids a yellow overlay covering a newly saved red annotation.

Inventory of the requested repository found four real red selection references in three notes and three PDFs. All four selections validate directly, but no native highlights exist. Migration therefore creates four standard native red highlights and changes only the four destination spans to encoded `page`/`annotation` links, preserving note text and existing PDF content/links. Stage and render the three PDFs before publishing. Keep originals and a checksum manifest in a migration backup; reject disk changes since staging and use atomic publication with rollback guards.

Four fenced documentation examples are inert and remain unchanged. A historical annotation comment in the AMSE paper overview references missing `2501.19374v2.pdf`; preserve it and its surrounding prose and report the missing source instead of inventing a target. User data must not be written until staged output passes text, annotation, link-target and visual checks.

### E-006 — Readable Obsidian wikilink wrapper (active, 2026-11-03)

The user requested `[[…]]` links so PDF paths remain readable. Reuse the existing editor's wiki support and generate vault-root literal paths with a display alias, retaining the same strict page/selection/annotation fragments. Normalize wiki PDF targets to encoded internal destinations at the source/editor boundary; percent sequences in a wiki path are literal filename characters and must never be URL-decoded. Existing encoded Markdown links continue to work. Filenames with Obsidian-reserved link characters fall back to encoded Markdown links rather than producing broken wiki syntax (https://obsidian.md/help/links).

Scope includes copying, editor click/status/hover, source indexing/backlinks, move/rename and explicit repair, with source alias and fragment preserved. Do not rewrite user notes or PDFs automatically, change PDF annotation persistence, or add a general wiki parser dependency. Validate literal-percent versus space-name identity, Unicode/spaces, code/image exclusions and existing Markdown references. Manual Obsidian round-trip remains a follow-up.

## Acceptance and validation

- [x] Native highlight persists across reopening without any note (real-PDF round trip and viewer tests).
- [x] Copied references open annotations by object ID, with page fallback if missing; current selection links retain their passage locator and obsolete formats are rejected (reference and viewer tests).
- [x] Recolor updates the same annotation and leaves notes unchanged (backend and viewer tests).
- [x] Deleting the final Markdown reference leaves the native highlight intact (viewer test).
- [x] External highlights can be copied/recolored while unrelated PDF objects survive (real-PDF tests).
- [x] Conflicting, invalid, signed and encrypted save requests preserve the original file (backend tests).
- [x] Current passage/annotation links and move/rename repair work; obsolete formats and old text-index recovery are rejected. Active references in the requested repository were migrated and verified.
- [x] New copies use readable PDF wikilinks; encoded Markdown links still work. Editor navigation/hover/status, backlinks/indexing, move/repair, inspector and note-PDF export retain correct identity and literal display text.
- [x] Type checks, lint and automated tests pass.

Interactive testing in obim and external PDF editors remains a user follow-up after implementation. Other PDF editors may renumber annotation objects; current annotation links then open the recorded page and report the missing target. Obsolete link forms are rejected.

## Execution state

The original implementation was isolated at `/private/tmp/obim-pdf-embedded`, based on `dev` commit `8e18276`, then integrated onto `dev`. Readable-wikilink work continues in the main checkout with unrelated uncommitted changes preserved. Backend, link parsing, selection geometry and viewer integration are implemented and independently reviewed; current validation follows in the dated entries below.

Validation evidence:

- Full Vitest suite: 237 files passed, 2,976 tests passed and 7 pre-existing expected failures. The additional legacy-index migration case passed separately, followed by the focused PDF suite.
- Node, renderer and tests TypeScript checks; full ESLint; production Electron/Vite build; `git diff --check` passed.
- Separate Poppler rendering confirms both Z-ordered and perimeter-ordered 80×20 highlights fill 1,600 pixels at the expected position. Real PDF.js parsing/rendering verified ordinary, perimeter, rotated, cropped and UserUnit=2 PDFs with original text intact.
- Viewer regressions cover standalone annotations, ID navigation (including repeated names on different pages), PDF-only recoloring, final-link removal, save-before-copy, failed saves, and successful persistence despite clipboard failure.

No desktop windows were opened. Next step: restart obim from this branch and test the workflow with real workspace PDFs and an external editor. Check saved highlights after closing/reopening the file, copied references in Markdown, color changes and preservation of pre-existing annotations.

### Interaction adjustments — 2026-11-03

The user approved fixes for one-click popover retargeting, closing after successful Copy Reference, and a pointer cursor over references. Radix defers its outside pointerdown event until the following click; that event previously dismissed the popover newly opened on pointerup. Shared, viewer-scoped geometry hit-testing now prevents this delayed dismissal for reference clicks and drives the cursor through the underlying text layer. Highlight overlays remain passive so dragging still selects text.

All 97 PDF viewer tests pass, including complete pointerdown/pointerup/click retargeting, copy success/failure, stale asynchronous copy completion, and cursor cleanup on leave, scroll and drag. Renderer/node/test TypeScript checks, full ESLint, production build and diff whitespace checks pass. Independent source review found no further defects. These approved changes are left uncommitted on the feature branch. The separate discussion about removing `obim-scope` has not changed path interpretation or generated links.

An isolated headless browser mounted and rendered the real viewer successfully. Full real-pointer interaction verification remains incomplete: automatic permission review timed out before the final browser launch, and the supported browser tool rejected the local-file fixture protocol. No desktop windows were opened and no validation browser/server is left running. The 97 automated viewer tests include the relevant Radix event sequence; manual app verification is still needed.

### Obsidian link compatibility — 2026-11-03

E-004 is implemented. Ordinary Markdown copies now use encoded bare vault-root paths and either `#page=N&selection=…` or `#page=N&annotation=123R`. The selection popover includes a plain Copy Reference action with no PDF save; color actions continue saving native PDF highlights. Existing indirect annotations also copy without a PDF write. The backend returns the same object IDs as real PDF.js, including nonzero PDF generations, and preserves those IDs during recoloring. It no longer generates `/NM` names or `/ObimSelection` fields; existing fields are retained and read for compatibility with old `comment=` links.

Navigation, backlinks and hover distinguish object IDs from legacy names. Explicit repair and move/rename rewriting retain annotation fragments without adding `obim-scope`. Decoded vault-root URI paths take precedence over note-local or literal-percent shadows; real remaining legacy ambiguity still blocks unsafe moves. Valid PDF deep links also take precedence over a filename that literally contains their fragment, while a missing PDF retains the ordinary literal-file fallback.

Reselecting an existing native highlight reuses its measured geometry without custom persisted selection metadata, including different quad vertex orders. The earlier popover switching, successful-copy closure and selection-safe pointer cursor changes remain intact.

Validation: all 237 test files pass (2,997 tests passed, 7 pre-existing expected failures), including 100 PDF viewer tests, 17 real-PDF/backend tests, and 7 geometry tests. Node, renderer and test TypeScript checks, full ESLint, production Electron/Vite build, and diff whitespace checks pass. Independent review found no actionable defects. No new desktop/browser validation was attempted for this change; an actual Obsidian import/round-trip is still a manual follow-up.

All current changes, including the approved interaction fixes, remain uncommitted in `/private/tmp/obim-pdf-embedded` on `pdf-embedded-annotations`. The main `dev` checkout and its unrelated edits are untouched. Next step: restart the feature-branch app and test both copied reference types in obim and Obsidian with the same PDF files.

### Strict format and live repository migration — 2026-11-03

E-005 is complete. The runtime has no annotation-name, color-link, scope, raw/rooted-path fallback or old text-index compatibility. Only native PDF annotations produce persistent highlight paint; selection links emphasize a passage when followed. Note-color mutation APIs and their shared mutators were removed. Current references, native colors and backlinks, direct dictionary adoption, move/repair recovery and the approved popover/cursor behavior remain covered.

Published four active-reference migrations across three notes and three PDFs in `/Users/coderbeep/Documents/30-obim-repository`. The DA paper now has red `693R` (page 1) and `697R` (page 2), GeoFAR has red `888R` (page 2), and ReMatch has red `2011R` (page 2). All note destination spans now use encoded vault-root `page`/`annotation` links. Before publication, all PDF text and publisher-link counts matched originals; updated pages were rendered and visually inspected. Exact glyph advances include actual font character/word spacing and a native font-box fallback for the DA `fi` ligature. DA's partial endpoint was corrected before publication to exclude adjacent text. Final pixel checks found no changes outside the selected regions (2-pixel antialias allowance).

Originals and a checksum manifest are retained under `.obim/migration-backups/pdf-references-2026-11-03T09-39-21-048Z/`. Publication checked all live hashes, verified all six backups, wrote PDFs before notes, used fsynced atomic replacements and guarded rollback. Post-publication verification reopened actual repository PDFs, matched all six final hashes and backup hashes, and resolved all four note links to their red native annotation IDs.

Four fenced code examples remain unchanged. The AMSE overview's historical annotation block and page link remain intact because its referenced `2501.19374v2.pdf` is missing. Do not fabricate a replacement target. Outside backups, the only remaining obsolete URL parameter is the blue illustrative link in a fenced draft feature example; it is not an active reference.

Validation: 106 PDF viewer tests and 17 native-PDF/backend tests pass; all type checks, full ESLint, production build and diff whitespace checks pass. The full suite passed 3,006 tests with 7 pre-existing expected failures and one unrelated note-header timing failure; rerunning the entire note-header test file passed all 38 tests. Independent runtime and migration safety review found no remaining blocker. Code changes remain uncommitted on the feature branch; the live data migration is applied.

Incidental follow-up: the general operator-derived glyph advance mapper omits `Tc`/`Tw` text spacing. The one-off migration helper accounted for both from the PDF itself; the ordinary viewer's native annotation creation uses DOM selection geometry. No unrelated search-geometry refactor was included in this change.

### Integration onto dev — 2026-11-03

Committed the final feature changes as `54646a4` and fast-forwarded `dev` to include both PDF feature commits. The main checkout's unrelated uncommitted work remains unstaged. Only the four shared files were temporarily stashed; their combined contents were independently verified against the saved originals, retaining all Reminders changes alongside the PDF additions. Installed the merged frozen lockfile, including `pdf-lib`.

Validation on the combined `dev` checkout: all node, renderer and test TypeScript checks, full ESLint, 219 focused PDF/link tests across 12 files, production Electron/Vite build and the native Reminders helper build pass. The full suite was not repeated for this integration; its earlier result is recorded above. Manual obim/Obsidian testing remains outstanding. No desktop windows were opened and no remote push was requested.

### Readable PDF wikilinks — 2026-11-03

E-006 is implemented on `dev`. New copies use literal vault-root paths with a readable alias, for example `[[Papers/My Paper.pdf#page=4&annotation=123R|My Paper, p. 4]]`. Paths with Obsidian-reserved characters retain the encoded Markdown fallback. Existing current-format Markdown links continue working; no existing notes or PDFs were rewritten for this change.

The shared source projection and editor normalize wiki PDF destinations to the existing encoded internal identity without decoding literal percent sequences. Disk indexing, unsaved-buffer backlinks, navigation and hover therefore share the same target as before. Move and explicit repair retain literal wiki paths, aliases and fragments, falling back to a Markdown wrapper if the new filename cannot be represented safely. Inspector and note-PDF export render aliases literally. Aliasless links retain readable display paths. Literal Markdown inside aliases cannot create nested links or mutate during moves. Ordinary dotted note names such as `[[Manual.pdf#Heading]]` keep note-heading behavior; explicit PDF parameters use the PDF path and strict validation, including rejection of obsolete parameters.

Validation: the full suite passed 250 files and 3,245 tests, with 7 pre-existing expected failures. Review follow-ups passed 350 focused tests across 15 files; the final active/inactive literal-alias fix passed 88 focused tests plus both independent reviewer reproductions. Final node, renderer and test TypeScript checks, full ESLint, production Electron/Vite build and whitespace checks pass. Independent review has no outstanding actionable findings. Unrelated in-progress work remains untouched and uncommitted. Manual obim/Obsidian round-trip remains a follow-up; no desktop windows or remote push were used.
