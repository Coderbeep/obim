# PDF references in Obim

Accepted reference design · 13 December 2026 · [Try the interactive walkthrough](walkthrough.html) · [Inspect the PDF](example/Papers/Canopy%20study.pdf#page=2) · [Read the Markdown](example/Notes/Reading.md)

**A color saves a highlight in the PDF. Copy reference puts a link on the clipboard. Following that link opens the page and reveals the highlight.** Those actions work independently. Save a dozen highlights while reading, then cite just two of them later. A reader who wants to keep a source PDF byte-for-byte identical can still cite a selection directly.

The example uses invented temperature readings. The walkthrough simulates a single passage, the clipboard and edits. The two example files are real. Use the [example folder](example/) as the workspace or vault root so the note's `Papers/Canopy study.pdf` path resolves.

## What the reader sees

1. Drag over “At noon, shaded pavement was 8 °C cooler than exposed pavement.” The selection preview shows exactly which lines will be saved. A small popover opens beside the last selected line, flipped above if needed.
2. Choose yellow, green, blue, purple or red. Keep the picker anchored and show a check on the chosen swatch. The saved highlight has a single row with **Copy reference** and the five colors. The user can copy immediately or continue reading. No surprise clipboard changes.
3. Choose **Copy reference**. Close on successful copy, give brief confirmation and leave the PDF untouched. On failure keep the actions and offer selectable link text. Click a saved mark to see the same controls with linked notes underneath. There is no need to reselect text.
4. Click a saved highlight once. A dashed outline follows the selected lines, with handles at the start and end. Drag either handle to shorten or extend the highlight on the same page. Release to save in place or press Escape to cancel. A focused handle also accepts Left and Right. Handles only appear when the reader can map an editable mark to a continuous text range. The menu and outline remain available otherwise.
5. Paste into any note. Only the link is inserted. In the example, “The largest gap was at noon.” is the writer's existing prose. The new link reads [Canopy study, p. 2](example/Papers/Canopy%20study.pdf#page=2).
6. Click the link or press Enter on it. Reuse the relevant reader, open page 2 and briefly outline the passage. Leave the highlight's color alone. **Back** returns to the note with its caret and scroll position intact. In a split, hovering or focusing the reference can outline an already visible mark without moving either pane.
7. Click the mark to see a compact list of linked notes. Click a title to jump to that exact mention. Only show folders for duplicate titles and line numbers for repeated mentions within one note. Number multiple mentions on the same line. Show an unavailable state if the note changed and the occurrence cannot be identified.

### One inline reference

**Copy reference produces exactly one link.** Derive its default label solely from the filename and page. Never insert the selection, a blockquote, an annotation comment, a hidden excerpt or an image. A table, mathematical expression and paragraph all produce the same link shape. The locator may contain numeric offsets or an annotation identifier. It never requires the selected content to round-trip through Markdown.

In the rendered editor, use the [internal link treatment](../../packages/editor/src/styles/Links.css) with Obim’s [PDF research icon](../../src/renderer/src/shared/icons/IconPdfResearch.tsx) immediately before the alias. Use the same text size and baseline as the surrounding prose, a 1px underline and a subtle 6% tint of `--editor-link` with `--radius-sm` corners. On hover increase the tint to 12% and strengthen the underline. Show the normal focus ring for keyboard navigation. A missing target uses the editor’s muted dotted underline and keeps the page reachable when possible. Keep the link color independent of the annotation color.

The icon and tint exist only in the editor. Keep the icon decorative, expose one accessible link with the full alias, allow long labels to wrap and keep the page suffix together when space permits. Apply the same decoration to wiki and Markdown references. When editing the link, expose its original syntax and editable alias. Use the path, page and target type for hover details. No PDF text extraction or background document load is needed to render a reference.

### One highlight style

A text range linked from Markdown appears as a yellow highlight. This works for typed links, pasted links and existing notes, with either Markdown or wiki syntax. Show the same dashed outline, checked swatch, **Copy reference** and linked notes as for a highlight saved in the PDF. The link defines the range, so removing its last occurrence clears the highlight. Page links only navigate.

Choosing a color saves a PDF highlight and enables resizing when the text can be mapped. An existing PDF highlight keeps its color and survives removal of the last link. When the measured ranges coincide, use one fill, one entry in **Highlights** and one set of backlinks. **Copy reference** on the saved mark targets its annotation. Keep existing Markdown links intact. A text range link continues to point to its original text if the PDF highlight moves.

List highlights in page order. Give every row a keyboard-accessible **Copy reference** action. Keep **Copy page link** available on scans. Click where highlights overlap to select the smallest by total highlighted area. Click there again or use the arrows around **1 of 2** to cycle through them. The outline, available handles, checked swatch, copy action and linked notes follow the selected highlight. Only show the counter when the click hits multiple highlights.

## The link on disk

Use the Obsidian wikilink format already supported by Obim. The default clipboard link contains the workspace path, physical page, optional annotation or selection locator, and an editable alias. Use the filename stem and one-based page number for the alias. Printed page labels can appear secondarily in the reader.

For a **saved highlight**, use its PDF.js object reference. The example PDF's page 2 contains highlight `13R`.

```markdown
[[Papers/Canopy study.pdf#page=2&annotation=13R|Canopy study, p. 2]]
```

For a **text range**, use the four PDF.js text positions. The same sentence in the example occupies item 15 from offset 0 to 63. For a **page link**, omit the precise locator.

```markdown
[[Papers/Canopy study.pdf#page=2&selection=15,0,15,63|Canopy study, p. 2]]
[[Papers/Canopy study.pdf#page=2|Canopy study, p. 2]]
```

Continue to support relative Markdown links. From `Notes/Reading.md`, the equivalent saved highlight link is

```markdown
[Canopy study, p. 2](../Papers/Canopy%20study.pdf#page=2&annotation=13R)
```

Ordinary paste preserves the copied link. For a wiki-unsafe path or alias, use an escaped Markdown wrapper with a segment-encoded workspace path. Obim reads unprefixed paths from the workspace root and explicit `./` or `../` from the note. Other Markdown tools usually interpret unprefixed paths relative to the note, so use explicit relative paths when sharing with those tools.

### One page and at most one precise locator

| Fragment | Meaning | Write policy |
| --- | --- | --- |
| `#page=2` | Physical page 2 | Any accessible page |
| `#page=2&annotation=13R` | PDF object number and generation in PDF.js notation | Default for saved highlights |
| `#page=2&selection=15,0,15,63` | Start item, start offset, end item, exclusive end offset | Keep for copy without saving a highlight |

**Why this format?** Matching Obsidian takes priority over introducing another identifier. The [PDF++ implementation](https://github.com/RyotaUshio/obsidian-pdf-plus/blob/master/src/lib/copy-link.ts#L149-L156) shows the annotation syntax, and its [guide to Obsidian’s native selection links](https://ryotaushio.github.io/obsidian-pdf-plus/backlink-highlighting-basics.html) shows the four-number range. Both work with Obim’s existing parser. No extra reference format or migration is needed.

- On creation, save a native indirect Highlight annotation. Keep its object number and generation when recoloring. Serialize generation zero as `13R` and generation one as `13R1`. Preserve foreign metadata, including any `/NM` name, without requiring it for navigation.
- Match only a unique visible highlight with the exact object reference on the recorded page. For a direct dictionary with no portable object reference, use a selection link only if projecting the entire contiguous range reproduces the same quads. Otherwise copy a page link and explain the fallback. Never write the PDF just to obtain a link or serialize a temporary array index.
- Keep the strict existing path and parameter rules. Literal wiki percent sequences remain literal. Encode Markdown path segments once and decode once. Reject escaping the workspace, malformed paths, unknown or duplicate keys, mixed targets and invalid pages. Recognized but unusable fine-grained locators on a valid page can yield a warning and page-only navigation. Never turn invalid syntax into a basename search.
- Do not put color, screen coordinates, a note path, hidden recovery text or an app URL into the reference. A reference label is prose and may change independently of its destination.

## Accurate selection and persistence

**Capture once.** The text layer owns native drag, double-click, keyboard selection and copy. Highlight paint is passive. Only a completed click without a new selection activates an existing mark. Keep a focusable target per logical mark. Escape dismisses and restores the invoking focus. Outside clicks keep their new focus. The keyboard can reach all five named swatches without using color perception.

**Measure what will be saved.** Freeze the file version, document generation, physical page, logical endpoints and measured quads for one action. Normalize backward drags. Map endpoints to the exact PDF.js text item sequence, including empty text items and excluding non-text markers. Keep UTF-16 offsets, snap partial graphemes outward and reject empty or out-of-bounds ranges. Wait for the selected spans to finish streaming. A partial layer cannot prove a complete selection.

For each selected run, measure only the selected characters. Preserve separate lines, baselines, writing directions and columns. Join touching runs on the same baseline, such as “micro” and “scope” in [the fixture](../../tests/fixtures/pdf/split-word-columns.pdf). Use the caret edges along rotated baselines. Map all four corners through the inverse page viewport, accounting for crop, rotation and zoom. Store PDF user-space quadrilaterals. Use a bounding rectangle only for the annotation extent.

**Check completeness.** Each selected non-whitespace run must yield valid, finite, nondegenerate quads within the visible page, allowing small rounding tolerance. When extraction order interleaves columns, the text and measured run sequence can disagree with the intended passage. Check the preview before saving, particularly across column boundaries. If the run mapping is incomplete, block the save and suggest a smaller selection. Avoid guesses about reading order. Scope the first release to one page per highlight. For a cross-page drag, preserve native copy and say “Select one page at a time to highlight.” An image-only page offers a page link. OCR and region drawing are separate features.

**Use one geometry everywhere.** Project the same quads for preview, native appearance, hover, hit testing and reveal. Test points against polygons, including rotated text. Accept both common vertex orders when reading and write top-left, top-right, bottom-left, bottom-right in the text's local frame. [iText documents the interoperability issue](https://api.itextpdf.com/iText/java/9.4.0/com/itextpdf/kernel/pdf/annot/PdfTextMarkupAnnotation.html). Keep the app's existing appearance stream with translucent multiply, a valid `/Rect`, `/C`, `/QuadPoints` and printable flag. Render the fill once. Preserve foreign comments and metadata. Treat `/Contents` as a potential human comment. Never use it to populate a note.

**Guard edits.** Saving, recoloring or resizing a highlight writes to the PDF. Resizing changes the geometry in place, preserving the object reference, color, opacity and existing comments. The [Zotero interaction](https://forums.zotero.org/discussion/100308/pdf-reader-enhancement-undo-highlight-text) keeps this action directly on the passage. Show read-only reasons for signed, encrypted, locked or unwritable files, while allowing whatever copying and navigation the reader supports. Revalidate the snapshot before editing and at atomic replacement. Save through the existing queue. On a conflict, keep the newer file and offer reload and reselect. If a save fails, keep the selection and previous color when still valid. Update from the committed annotation, including its object reference and contents. Invalidate stale popovers on scroll, zoom, pane switch, replacement or resize. An old completion must never update a newer selection. PDF rewrites can create large binary Git diffs, so never save on selection, open, copy, paste or hover.

## Following and maintaining references

1. Resolve the parsed path against the source note and current workspace. Use the same result for opening, status, backlinks, moves and repairs. Missing files get the existing missing-link treatment. For conflicting candidates show paths and let the user choose. Opening a candidate does not repair the note.
2. Reuse the originating visible reader for that PDF when available, otherwise the existing workspace open policy. Keep independent readers independent. An explicit link takes priority over restored position. Bind the request to reader, document generation and request ID. A new request, manual navigation or document replacement cancels delayed work.
3. Resolve the locator on the recorded page. Keep visible highlights stationary on repeated clicks. If the reader needs time to load, show progress over the document without moving it. Wait for the requested page and relevant geometry, then reveal the first actual fragment on both axes with a margin. Keep zoom, spread and already visible axes stable. Use a short high-contrast outline, static under reduced motion. Announce the page and match result. Hover never scrolls.
4. If the page exists but the target is gone, open it with “Opened page 2. The saved highlight is missing.” If a page no longer exists, show the nearest valid page with an explicit out-of-range warning. Do not search other pages by object ID or guess from similar text. A user can copy a fresh reference and replace the old one. No silent edits.
5. Derive backlinks from current Markdown, with dirty buffers superseding the disposable index. Group by resolved file, page and target. Group equivalent wiki and Markdown links to the same mark under one key. Keep all source occurrences. Deduplicate paint only. Reparse current text before revealing or editing an occurrence. Discarding the entire index must be harmless.
6. On in-app moves, rewrite only the affected destination path via the existing link-aware move service. Preserve syntax where possible, alias, fragment, titles, unrelated text, definitions and unsaved edits. Respect code, image and frontmatter exclusions. An external rename can break a path. To repair a broken reference, copy the new target and replace the old link. Companion folders stay optional.

**Compatibility trade-off.** An external PDF rewrite can renumber objects. In a local test, rebuilding a page changed a highlight from `8R` to `26R`. If the recorded ID is missing, open the recorded page and report the missing highlight. A reused object number or an in-bounds selection after re-extraction can silently point elsewhere. The [W3C selector model](https://www.w3.org/TR/annotation-model/#text-position-selector) describes this positional fragility. Preserve original sources when replacing editions. Text-based recovery is outside the scope of this feature.

## Where the behavior lives

| Responsibility | Code |
| --- | --- |
| Read and write the link | [Parser](../../packages/editor/src/shared/pdf-reference.ts), [workspace resolution](../../packages/editor/src/shared/pdf-workspace-destination.ts) and [clipboard serializer](../../src/renderer/src/shared/pdfReference.ts) |
| Measure and save highlights | [Selection geometry](../../src/renderer/src/features/files/pdfAnnotationGeometry.ts), [reader](../../src/renderer/src/features/files/PDFViewer.tsx) and [PDF persistence](../../src/main/pdf-annotations.ts) |
| Render and follow references | [Editor links](../../packages/editor/src/extensions/LinkExtension.ts), [table cells](../../packages/editor/src/extensions/tableCellMarkdown.ts) and [navigation](../../src/renderer/src/shared/pdfDeepLink.ts) |
| Maintain backlinks | [Citation lookup](../../src/renderer/src/features/files/usePdfReferences.ts), [occurrence reveal](../../src/renderer/src/features/files/revealPdfCitation.ts) and [file moves](../../src/shared/note-link-updates.ts) |

The [current workflow](../../README.md#read-side-by-side) already separates copy from saving. Preserve it. [Zotero](https://www.zotero.org/support/pdf_reader) demonstrates direct return from note to page, but its built-in annotations require export for independent PDF readers. [PDF++](https://ryotaushio.github.io/obsidian-pdf-plus/backlink-highlighting-basics.html) demonstrates bidirectional passage links. Obim can keep their useful interactions with just the PDF and Markdown files. No required sidecar, companion note, hidden database, migration or new PDF engine.

## Regression checklist

1. **Check compatibility.** Open the example folder in Obim and Obsidian. Verify the saved highlight, unsaved selection and page examples in both directions. Check both link wrappers, invalid fragments, percent filenames and dirty buffers. Keep the existing rejection of unsupported or mixed parameters.
2. **Write and select.** Keep the picker open after save and verify that the committed object ID survives recoloring and dragging either endpoint. Verify all five colors, repeated saves, failed or stale writes, keyboard access and clipboard failure. Validate real Chromium drags over split words, multiline text, column gutters, RTL, ligatures, combining characters, zoom, rotated and cropped pages. Compare preview to reopened quads within one CSS pixel at the tested viewport. Reject partial geometry.
3. **Verify link-only paste.** Copy a formula, a table selection and a paragraph through **Copy reference**. Check the exact source diff for one link and zero extracted content. Verify both wrappers, long aliases, keyboard activation, light and dark themes, missing targets and unchanged source after recoloring.
4. **Prove portability.** Close and reopen with the index deleted. Copy the example tree to another path. Follow both link forms. Renumber or remove the mark and test page fallback when the original ID is absent. Check appearance in PDF.js and independent readers such as Preview and Acrobat. Test copy and paste with byte hashes, and ensure the Markdown hash stays fixed during recolor. Verify renames, multiple readers, rapid clicks, late rendering and manual scroll cancellation.

The walkthrough uses simulated clipboard and file operations. In a separate headless browser check, Obim’s editor opened the sample highlight by click and keyboard. Dragging the sample highlight across lines and moving its start kept the same link. Escape canceled a drag. The reader saved a second passage in green to a temporary copy of the PDF, reloaded it and copied a link with its new annotation ID. This check used a test clipboard. Third-party readers and Obsidian were outside that check.
