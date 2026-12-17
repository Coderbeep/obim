# Note data and links · `notes`

[Map](../README.md) · [File index](../inventory.md) · [move](../flows.md#move) · [editor input](../flows.md#editor-input) · [Decisions](../simplification.md#link-parity)

Own the meaning of Markdown metadata and references in Obim, property controls, link status, navigation resolution and rewrite policy. [editor](editor.md) owns the reusable source primitives. [files](files.md) owns relocation and rollback. [tasks](tasks.md) owns workflow interpretation.

## Start here

1. [`src/shared/frontmatter.ts`](../../../src/shared/frontmatter.ts) re-exports `@obim/editor/shared/frontmatter`. `parseFrontmatter`, `planFrontmatterEdit` and `editFrontmatterSource` preserve source ranges.
2. [`src/shared/note-type-templates.ts`](../../../src/shared/note-type-templates.ts) Compare `instantiateNoteTypeFrontmatter` and task field definitions with `frontmatter-fields.ts` and note-details conversion rules.
3. [`src/renderer/src/features/files/workspaceFileResolver.ts`](../../../src/renderer/src/features/files/workspaceFileResolver.ts) Compare `resolveWorkspaceLinkStatus`, `resolveWikiNoteWorkspaceTarget`, `resolveLinkedWorkspaceItem` and `resolvePdfWorkspaceLink`.
4. [`src/shared/note-link-updates.ts`](../../../src/shared/note-link-updates.ts) `rewriteNoteLinksWithCount` decides destination changes. Compare [`src/shared/markdown-link-source.ts`](../../../src/shared/markdown-link-source.ts) and `src/main/workspace-linked-move.ts`.

`features/editor/extensions/NoteHeaderExtension.tsx`, `note-details/{fields,editors}/*`, suggestion and keyboard helpers, `inspector/{documentInfo,Document*,Note*}*`, `features/files/NoteFileTypeSync.tsx` and `store/noteFileTypeStore.ts` project notes. `src/shared/{markdown-heading-targets,section-links,markdown-link-source,pdf-*,mime-types}.ts` include leaf forwards and PDF-specific contracts. `src/main/{external-links,website-preview,public-resource}.ts` own OS and network decisions.

## State and contracts

Markdown and YAML source are authoritative. Managed edits may refuse unsafe nodes. `convertFieldValue` protects lossless conversions. `createNoteHeaderExtension` coordinates React widget roots, resize observation and YAML source mode. The header shows the title or calendar date and the file’s properties. The reserved `type` key stays in YAML and does not appear in the summary, property rows or field suggestions. Task recognition and creation still use the file metadata. Property suggestions use [search](search.md) overlays. Inspector headings, checkboxes and links are projections, separate from task files.

In Note Details, Enter accepts the typed name, text or list item unless the user selects a suggestion. The priority picker starts on the saved value. Escape dismisses a suggestion list before cancelling a draft. Moving to another field commits an edited list item without taking focus back. New list items stay local until accepted. Deleting a field from its menu moves focus to the next row, the preceding row or the disclosure. Date-time edits use `datetime-input` so midnight retains its time.

Clicking Details while writing keeps focus and the selection in the note body. Add details focuses the new field name. Keyboard activation keeps focus on the disclosure so the arrow keys can move into existing properties.

Edit YAML places the caret just after the opening line. Done keeps a selection in the note body or restores the previous one, mapped through the edits. Undo and redo reveal YAML when they return the caret to a hidden property. In Details, clicking a list item places the caret at the clicked character. Keyboard activation selects the item for replacement. New fields select their editable defaults.

The note header installs [frontmatter source decorations](../../../src/renderer/src/features/editor/extensions/FrontmatterSource.ts) for visible YAML. [FrontmatterSource.css](../../../src/renderer/src/features/editor/extensions/FrontmatterSource.css) uses the app palette for top-level keys and typed values. The editor package owns parsing and visibility.

[`inspector/activeEditor.ts`](../../../src/renderer/src/features/editor/inspector/activeEditor.ts) resolves the current pane’s CodeMirror view when each action runs. A pane can switch while the inspector stays mounted. Outline, link, checklist and JSON navigation share `focusActiveEditorLine`. Property edits check the source text and editability. Checklist edits check editability, line, syntax marker and task text.

A tree snapshot keys the lookup index. Wiki notes distinguish unique stems, ambiguous targets and qualified paths. Literal and decoded candidates matter. Ordinary Markdown can match both root and source-relative paths with a tree-order tie break. Wiki image handling has separate fallback. PDF fragments delegate to [pdf](pdf.md). `markdownSourceLinks` locates authored destinations so rewrites spare code and labels. [`planPdfWikiLinkEdit`](../../../src/shared/pdf-reference.ts) supplies one edit for move-time rewriting and interactive repair, including the Markdown fallback for unsafe wiki targets. Runtime resolver and move-time rewriting each decide matches with different inputs. Check both.

`openExternalUrl` routes local hostless file URLs via `shell.openPath`, permits HTTP(S), mailto and tel externally. Website preview uses a separate bounded public fetch and sender/request cancellation. Opening a URL grants no workspace write.

## Change guide

To support an additional wiki target spelling, compare package parsing, resolver/status, click path in `linkedFileNavigation.ts` and existing-reader selection in `useFileOpen.ts`, heading handling and move rewrite with the same ambiguous fixtures. Leave config, disk mutation and task rules alone. A new field type instead crosses scalar decoding, conversion, templates, inspector and index projection.

## Verification

Check authored comments, unsupported values, source-mode access, ambiguous stems, literal hashes, aliases and protected code. Include `pnpm exec vitest run tests/workspace-linked-move.test.ts` for actual rewrites. Resolver/rewriter parity for all spellings is unproven.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/frontmatter-fields.test.ts tests/field-type-conversions.test.ts tests/note-type-templates.test.ts tests/cm-extension-plugin.vitest.ts tests/note-details tests/internal-link-resolution.test.ts tests/internal-link-status.vitest.ts tests/note-link-updates.test.ts tests/external-links.test.ts tests/website-preview.test.ts
pnpm exec vitest run tests/document-inspector.vitest.tsx tests/document-outline.vitest.tsx tests/document-properties.vitest.tsx tests/inspector-tasks.vitest.tsx tests/note-links.vitest.tsx tests/json-structure.vitest.tsx
```
