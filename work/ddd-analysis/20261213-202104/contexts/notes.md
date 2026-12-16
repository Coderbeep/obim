# Structured notes

**Latent** · [Map](../README.md) · [Review](../review.md)

How are authored properties and note types edited safely?

**Read first**  [`convertNoteToTask`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L180) → [`instantiateTaskNoteFrontmatter`](../../../../src/shared/note-type-templates.ts#L127) → [`planFrontmatterEdit`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L174)

## Rules and authoritative data

The Markdown source, including YAML envelope and body, carries the authored data. Managed edits target source ranges. A parsed object omits information needed to reconstruct arbitrary YAML faithfully. [`editFrontmatterSource`](../../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L187) applies planned edits or reports refusal. Field controls use [`convertFieldValue`](../../../../src/renderer/src/features/editor/note-details/fields/fieldTypeConversions.ts#L17) and suggestions from observations. A suggestion supplies no schema mandate.

[`deriveExactNoteType`](../../../../src/renderer/src/features/editor/extensions/noteType.ts#L7) recognizes the exact supported type. Unknown values fall back to Note display. Conversion upserts creation defaults while retaining an existing project. Selecting Note can remove the type while leaving dormant properties. Exposing YAML allows shapes the form would never emit. The task parser can still recognize a malformed candidate for repair.

## Callers and limits

The [`updateNoteProperty`](../../../../src/renderer/src/features/editor/inspector/DocumentProperties.tsx#L19) inspector action requires an editable active view whose text still matches the supplied source. The header, properties inspector, [task](task.md) writers and paired exchange use these source primitives. [`toggleInspectorTask`](../../../../src/renderer/src/features/editor/inspector/NoteTasks.tsx#L10) verifies syntax, position and text before dispatching a marker edit, independently of lifecycle. [`notePdfBodySource`](../../../../src/renderer/src/features/files/notePdfMarkdown.ts#L117) excludes metadata for export. The editor package owns syntax and the host controls managed editing. [Drafts](drafts.md) decide persistence. No universal ruling was found for whether every invalid-but-recoverable candidate should count as a task across display, search and mutation.

**Tests**  [document-properties.vitest.tsx](../../../../tests/document-properties.vitest.tsx) · [frontmatter-boundary.vitest.ts](../../../../tests/frontmatter-boundary.vitest.ts) · [field-type-conversions.test.ts](../../../../tests/field-type-conversions.test.ts) · [note-type-selector.vitest.tsx](../../../../tests/note-type-selector.vitest.tsx) · [note-type-templates.test.ts](../../../../tests/note-type-templates.test.ts) · [note-tasks.vitest.tsx](../../../../tests/note-tasks.vitest.tsx) · [note-details.vitest.tsx](../../../../tests/note-details.vitest.tsx)

**Evidence**  [L03](../evidence/language.md#l03) [L12](../evidence/language.md#l12) [C06](../evidence/capabilities.md#c06) [C18](../evidence/capabilities.md#c18) [A03](../evidence/authority.md#a03) [S02](../evidence/structure.md#s02) [S08](../evidence/structure.md#s08)
