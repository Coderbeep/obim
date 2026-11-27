# PDF-owned annotations

Status: Readable PDF wikilinks implemented; native annotations and repository migration verified
Updated: 2026-11-03
Branch: `dev` (original implementation: `pdf-embedded-annotations`)

## Proposed redesign of PDF annotation and note linking

**27 November 2026 · Implementation plan.** The shipped contract and its history follow this proposal. The plan starts from the current worktree at `2874cc5`. A reader should be able to select one word, see one continuous highlight, cite it in a particular paragraph, close both files, and get back to the same word and paragraph from either side.

### What breaks down today

| What the reader experiences | What the implementation does |
| --- | --- |
| One word can appear as several highlights. | Live selection uses PDF.js’s text and draw layers. To save, Obim re-measures a DOM range per text item and emits a quadrilateral for every nonempty client rectangle. The PDF appearance fills each quad, and the reader creates a separate hit rectangle per quad. Following a selection link uses another path shared with search. A single PDF annotation can therefore have several visible pieces. The stage responsible for the reported word still needs a real-PDF reproduction. [Selection geometry](../../src/renderer/src/features/files/pdfAnnotationGeometry.ts) · [PDF appearance](../../src/main/pdf-annotations.ts) · [Viewer layers](../../src/renderer/src/features/files/PDFViewer.tsx) |
| A color swatch changes the PDF and the clipboard. Getting a passage into a note requires a paste. | The selection action saves the annotation and then writes a reference to the clipboard. It also constructs the quoted contents by joining text items with a space, which can introduce spaces inside a word split across items. [Viewer actions](../../src/renderer/src/features/files/PDFViewer.tsx) |
| Two citations to a highlight in one note yield one destination. | The source parser knows both character spans. The index projection retains a line, the popover deduplicates by note path, and clicking opens the note without revealing the citation. [Source parser](../../packages/editor/src/shared/markdown-link-source.ts) · [Backlink projection](../../src/renderer/src/features/files/usePdfReferences.ts) · [Viewer](../../src/renderer/src/features/files/PDFViewer.tsx) |

### Systems to borrow from

| System | Choice for Obim |
| --- | --- |
| Zotero Reader | Adopt selection actions, **Add to note**, and the return trip from a quote to its source. Zotero also lets people quote a selection without first creating a highlight. This fits the reader who wants to write while the PDF stays in view. [Zotero PDF Reader and Note Editor](https://www.zotero.org/support/pdf_reader) |
| Obsidian and PDF++ | Keep the established PDF passage and annotation link forms. Borrow PDF++’s passage-specific backlink previews and page filtering. Obim already stores highlights inside PDFs, so a citation only needs to point at the passage. [Obsidian link formats](https://obsidian.md/help/links) · [PDF++ backlink interactions](https://github.com/RyotaUshio/obsidian-pdf-plus#backlink-highlighting) |
| Mozilla PDF.js | Use the installed stock viewer as the comparison for text selection and highlighting. Its viewport already handles scale and page rotation. Its selection code also uses browser rectangles, so compare the actual fixture before choosing the geometry implementation. [PDF.js viewport example](https://mozilla.github.io/pdf.js/examples/) · [Upstream selection code](https://github.com/mozilla/pdf.js/blob/master/src/display/editor/tools.js) |
| Hypothesis and W3C Web Annotation | Pair a positional locator with the quoted words when those words are available. Position gives fast navigation. The quote gives a reader something to verify and a way to find a moved passage. Use this recovery principle within the existing file formats. [Hypothesis anchoring](https://web.hypothes.is/blog/fuzzy-anchoring/) · [W3C text quote selector](https://www.w3.org/TR/annotation-model/#text-quote-selector) |

### The reading and writing workflow

| Intent | Interaction and result |
| --- | --- |
| Mark something for later | Selecting text is temporary. The compact selection menu offers **Highlight**, **Add to note…**, and **Copy link**. Highlight saves one native mark in yellow on first use. The adjacent color menu exposes the existing palette. Clipboard contents change only on an explicit copy. |
| Correct a fragmented saved mark | **Adjust selection…** on a highlight lets the reader reselect the passage on its page and preview the replacement. Saving updates that annotation in place so every note citing it still points to the same object. Cancel leaves the file untouched. |
| Write about a passage | **Add to note…** shows the last intentionally used note for this PDF, then open notes, companion notes, and workspace search. **New note for this PDF** uses the existing sibling `Paper.pdf.notes/` folder on demand. The destination is visible before insertion. From a selection, insert a quote and a selection link. From a saved highlight, insert a quote and its annotation link. Put the caret below the quote for commentary. |
| Cite a passage from an existing thought | In the same destination picker choose **Link only**. The location can be the caret in an open note, the end of a chosen heading’s section, or the end of the note. For a specific sentence, place the caret there or select the sentence in the side-by-side editor. Append the citation after the selected prose. Show the target note, heading, and a short excerpt. Use one undoable editor transaction. |
| Return to the thought | Click a mark to see **Referenced in**, grouped by note and expanded into individual occurrences. Each row shows its heading and a few words from the paragraph. Click the row to reveal the exact citation, including the second of two citations on one line. Following the citation brings the same reader back to the passage and briefly outlines it. Preserve scroll position and Back navigation. |
| Find something later | A **Highlights** control beside Contents opens a page-ordered list of saved highlights, including uncited marks. Also expose passages cited only from notes, labeled **Cited passage**. Selecting a row reveals it and its citations. Keep companion notes discoverable through the existing explorer grouping. A note can cite multiple papers from anywhere in the workspace. |

Keep the reader beside the normal editor when space allows. On a narrow pane, open the note in a tab and restore the reading position on return. Keep ordinary drag selection and platform Copy working over saved highlights. Provide keyboard access to the selection menu, each logical highlight and each citation. Escape restores focus to the invoker. Use a temporary selection tint, the PDF’s saved color, and a focus outline with a text label for navigation. Give overlapping marks a choice by excerpt. Show **Copy page link** for a scan without selectable text and **Select on one page to highlight** for a cross-page selection in the first release. Ordinary text copying remains available.

### What the files contain

The PDF owns the native Highlight object, color, geometry and appearance. The Markdown note owns the quotation, commentary and outgoing link. A backlink is the location of that link in the current note. This supports many notes per passage and many passages per paragraph. There is no reverse pointer to synchronize inside the PDF and no required block ID, frontmatter or sidecar. Removing a citation is an ordinary text edit. Recoloring a highlight updates its PDF object.

For example, **Add to note** from a saved highlight in `Papers/My Paper.pdf`, targeting `Notes/Reading.md`, would insert:

```markdown
> The second measurement used the same instrument.
> [My Paper, p. 4](../Papers/My%20Paper.pdf#page=4&annotation=123R)
```

**Link only** appends just the inline link. A fresh passage uses the existing `#page=4&selection=2,13,2,24` form. Use an explicit `./` or `../` URI-encoded path when the target note is known. For **Copy link**, the eventual note location is unknown. Retain the previously requested vault-relative wikilink, e.g. `[[Papers/My Paper.pdf#page=4&annotation=123R|My Paper, p. 4]]`, including the existing encoded fallback for reserved characters. Both wrappers remain readable by Obim. A generic Markdown reader can display the blockquote and follow the relative file link. Support for physical page fragments varies by viewer, and exact `selection` and `annotation` navigation requires a compatible reader. [CommonMark links](https://spec.commonmark.org/0.31.2/#links) · [PDF fragment identifiers](https://datatracker.ietf.org/doc/html/rfc8118#section-3)

**Changed documents.** Resolve the file and its existing locator first. When the note supplies an adjacent source quote, compare it with text at the target. If the locator is missing or disagrees, open the recorded page, show the quoted words, and offer matching passages or manual reselection. Require a deliberate choice before repairing a citation, including when words repeat. A bare link has less evidence. Out-of-range offsets and missing marks get a page fallback with an explanation. A still-valid object number reused by another editor can be indistinguishable on a bare link. Imported PDF annotation contents can also be a reviewer’s comment. Extract a quotation from the marked page text when reliable, otherwise offer a link and preserve the comment. Signed or read-only PDFs can still be cited from readable text without a PDF write.

### Implementation order and release checks

1. **Reproduce the geometry first.** Make a small redistributable PDF with one word split across text items and a second fixture with two columns. Compare Obim with the stock viewer from the installed PDF.js build. Capture the selected string, per-item rectangles, native `QuadPoints`, and screenshots during selection, after following a link, and after saving and reopening in Obim and an independent reader. Inspect a user-supplied failing page if available. These observations distinguish a text-layer error, a bad measurement, a saved appearance defect and a navigation outline defect.
2. **Fix the failing geometry path.** Capture the logical range, selected text and page-space geometry from the same document version before a menu can collapse selection. Prefer the stock PDF.js result when it matches the fixture. If normalization is needed, remove duplicate or empty boxes and join touching fragments only when their baseline, writing direction, text adjacency and font-relative gap support a single visual run. Keep separate lines, columns and intentional gaps. Preserve oriented corners for rotated text and convert through the page viewport once. Use the same resulting footprint for new annotation geometry and its focus/hit outline. Preserve imported quads and original appearances. Reuse one saved annotation across retries or different segmentations of the same verified passage. Keep search’s bounded worker unless the failing path implicates it. **Pass** when a split word copies exactly, paints continuously and yields one actionable annotation at multiple zooms, and a two-column example never bridges the gutter. Include reverse drags, line wraps, ligatures, RTL, cropped/rotated pages, overlapping marks and zoom during capture.
3. **Ship selection actions and Markdown insertion.** Reuse the PDF writer and version checks, companion-note creation, source link serializer, heading parser, normal editor and pane lifecycle. Extend the serializer for a known note-relative destination. Open the target editor and resolve against its current buffer before inserting. If its selection or heading changed, show the updated destination before writing. Preserve source quoting, Markdown escaping, line endings and the user’s typing. **Pass** when Highlight leaves the clipboard intact, quoting a fresh passage leaves the PDF byte-identical, a saved highlight can be cited in two notes, and one Undo removes only the insertion. Exercise clipboard failure, protected files, concurrent edits and a target closed mid-operation.
4. **Ship exact backlinks and the reader panel.** Carry occurrence spans from the existing Markdown parser into the disposable workspace index and its unsaved-buffer overlay. Resolve occurrences against the current source on activation. Use CodeMirror’s selection/reveal on the owning editor. Stale offsets trigger a reparse and a choice if still ambiguous. Treat a reference-style link at its use site, including when multiple sites share a definition. For repair of one occurrence, preserve the others. **Pass** when two identical links under different headings or on the same line each land correctly after intervening edits, an uncited highlight still appears, and rebuilding the index from the PDF and Markdown restores the same relationships. [Source parser](../../packages/editor/src/shared/markdown-link-source.ts) · [Workspace index](../../src/main/workspace-index.ts) · [Heading targets](../../src/renderer/src/shared/markdownHeadingTargets.ts)
5. **Verify compatibility and usability before switching defaults.** Round-trip existing wikilinks, encoded Markdown, reference definitions and page-only links. Move the note, the PDF, and the companion folder using existing file operations. Check spaces, literal percent signs, duplicate filenames and ambiguous destinations. Open the saved PDF in Preview or Acrobat, the note in a plain Markdown viewer, and the supported deep links in Obsidian. Opening a workspace must make zero changes to source files. Have a reader complete “mark this word”, “cite it under Methods”, and “return to the second citation” using visible controls, then repeat with the keyboard. The release criterion is the complete round trip on real files.

For existing fragmented marks, milestone 2 also extends the guarded writer to replace the selected object's quads and appearance on explicit adjustment. Preserve its indirect reference, color, user comments, and unrelated dictionary entries. Verify that two existing annotation links open the repaired mark after a save and reopen, and that cancelling or detecting a version conflict preserves the original bytes. If old files actually contain several independent annotations, expose them individually. Combining their identities would require deciding what happens to every existing citation.

**Scope and starting evidence.** The proposed changes cover the selection, annotation and citation workflow. OCR, a PDF editor replacement, native sticky-note authoring and automatic vault migration are deferred. Historical decisions E-002 through E-006 remain the shipped contract. This proposal changes the combined save-and-copy gesture and adds a note-relative format for direct insertion. Five focused suites passed locally on 27 November (181 tests across viewer, annotation geometry, native PDF persistence, reference parsing and reference integrity). Browser geometry tests supply their own rectangles. The reported visual failure and external-app round trip remain the first hands-on checks.

## Purpose and accepted contract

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
