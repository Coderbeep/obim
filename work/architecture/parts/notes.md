# Note data and links · `notes`

[Map](../README.md) · [File index](../inventory.md) · [move](../flows.md#move) · [editor input](../flows.md#editor-input) · [Later work](../simplification.md#link-parity)

Own the meaning of Markdown metadata and references in Obim, property controls, link status, navigation resolution and rewrite policy. [editor](editor.md) owns the reusable source primitives. [files](files.md) owns relocation and rollback. [tasks](tasks.md) owns workflow interpretation.

## Start here

1. [`packages/editor/src/shared/frontmatter.ts`](../../../packages/editor/src/shared/frontmatter.ts) `parseFrontmatter`, `planFrontmatterEdit` and `editFrontmatterSource` preserve source ranges. `src/shared/frontmatter.ts` re-exports this leaf.
2. [`src/shared/note-type-templates.ts`](../../../src/shared/note-type-templates.ts) Compare `instantiateNoteTypeFrontmatter` and task field definitions with `frontmatter-fields.ts` and note-details conversion rules.
3. [`src/renderer/src/features/files/workspaceFileResolver.ts`](../../../src/renderer/src/features/files/workspaceFileResolver.ts) Compare `resolveWorkspaceLinkStatus`, `resolveWikiNoteWorkspaceTarget`, `resolveLinkedWorkspaceItem` and `resolvePdfWorkspaceLink`.
4. [`src/shared/note-link-updates.ts`](../../../src/shared/note-link-updates.ts) `rewriteNoteLinksWithCount` decides destination changes. Compare `packages/editor/src/shared/markdown-link-source.ts` and `src/main/workspace-linked-move.ts`.

`features/editor/extensions/{NoteHeaderExtension,noteType}*`, `note-details/{fields,editors}/*`, suggestion and keyboard helpers, `inspector/{documentInfo,Document*,Note*}*`, `features/files/NoteFileTypeSync.tsx` and `store/noteFileTypeStore.ts` project notes. `src/shared/{markdown-heading-targets,section-links,markdown-link-source,pdf-*,mime-types}.ts` include leaf forwards and PDF-specific contracts. `src/main/{external-links,website-preview,public-resource}.ts` own OS and network decisions.

## State and contracts

Markdown and YAML source are authoritative. Managed edits may refuse unsafe nodes. `convertFieldValue` protects lossless conversions. `createNoteHeaderExtension` coordinates React widget roots, resize observation and YAML source mode. Property suggestions use [search](search.md) overlays. Inspector headings, checkboxes and links are projections, separate from task files.

A tree snapshot keys the lookup index. Wiki notes distinguish unique stems, ambiguous targets and qualified paths. Literal and decoded candidates matter. Ordinary Markdown can match both root and source-relative paths with a tree-order tie break. Wiki image handling has separate fallback. PDF fragments delegate to [pdf](pdf.md). `markdownSourceLinks` locates authored destinations so rewrites spare code and labels. Runtime resolver and move-time rewriting each decide matches with different inputs. Check both.

`openExternalUrl` routes local hostless file URLs via `shell.openPath`, permits HTTP(S), mailto and tel externally. Website preview uses a separate bounded public fetch and sender/request cancellation. Opening a URL grants no workspace write.

## Change guide

To support an additional wiki target spelling, compare package parsing, resolver/status, click path in `fileActions`, heading handling and move rewrite with the same ambiguous fixtures. Leave config, disk mutation and task rules alone. A new field type instead crosses scalar decoding, conversion, templates, inspector and index projection.

## Verification

Check authored comments, unsupported values, source-mode access, ambiguous stems, literal hashes, aliases and protected code. Include `pnpm exec vitest run tests/workspace-linked-move.test.ts` for actual rewrites. Resolver/rewriter parity for all spellings is unproven.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run tests/frontmatter-fields.test.ts tests/field-type-conversions.test.ts tests/note-type-templates.test.ts tests/note-details.vitest.tsx tests/internal-link-resolution.test.ts tests/internal-link-status.vitest.ts tests/note-link-updates.test.ts tests/external-links.test.ts tests/website-preview.test.ts
```
