# File collection

**Current** · [Map](../README.md) · [Review](../review.md)

Which paths exist, move together or enter Trash?

**Read first**  [`useFileMove`](../../../../src/renderer/src/features/files/fileActions.ts#L1047) → [`runLinkedWorkspaceMove`](../../../../src/main/workspace-linked-move.ts#L78) → [`remapFileReferencesAtom`](../../../../src/renderer/src/store/fileLifecycleStore.ts#L42)

## Rules and authoritative data

The filesystem under the selected root determines actual membership. [`resolveWorkspacePath`](../../../../src/main/workspace-paths.ts#L10) checks containment and rejects symlinks below it. A tree snapshot or [`predictFileMove`](../../../../src/renderer/src/features/files/optimisticFileMove.ts#L45) can anticipate an outcome. The committed destination and refreshed versions supersede that prediction.

- Creation can be exclusive, numbered by an opting-in caller, or an upsert for supporting files. [`createMarkdownFile`](../../../../src/renderer/src/features/files/fileActions.ts#L1241) makes numbering optional. [`runExternalFileImport`](../../../../src/main/file-import.ts#L118) stages incoming content for publication. Backup has separate destination and exclusion rules.
- [`getPdfNotesGroups`](../../../../src/shared/explorer-pdf-notes.ts#L51) recognizes companions in a sibling folder named after the complete PDF filename plus `.notes`. Attach moves a note. [`movePdfWithNotes`](../../../../src/main/explorer-pdf-notes.ts#L240) coordinates destinations with a common suffix. Deleting the PDF leaves companion notes.
- A linked move plans before/after paths, rereads affected Markdown before relocation and publication, verifies writes and attempts guarded recovery on failure. External edits can prevent complete rollback. Binary targets are excluded from text rewrites.

## Callers and limits

Explorer, clipboard, paste, article acquisition and task/day creation call these services. [Drafts](drafts.md) and [links](links.md) determine safe content and target meaning. [Navigation](navigation.md), bookmarks and [board order](planning.md) follow path changes separately. App Trash invokes [`recordRemindersTrashIntent`](../../../../src/main/reminders-sync-state.ts#L169) before removal. [Exchange](reminders.md) decides whether this later permits deleting a native reminder. A missing file by itself cannot.

**Tests**  [workspace-paths.test.ts](../../../../tests/workspace-paths.test.ts) · [file-import-publication.test.ts](../../../../tests/file-import-publication.test.ts) · [workspace-linked-move.test.ts](../../../../tests/workspace-linked-move.test.ts) · [workspace-case-rename.test.ts](../../../../tests/workspace-case-rename.test.ts) · [explorer-pdf-notes.test.ts](../../../../tests/explorer-pdf-notes.test.ts) · [pdf-notes-move-recovery.test.ts](../../../../tests/pdf-notes-move-recovery.test.ts) · [workspace-backup.test.ts](../../../../tests/workspace-backup.test.ts)

**Evidence**  [C05](../evidence/capabilities.md#c05) [C16](../evidence/capabilities.md#c16) [C19](../evidence/capabilities.md#c19) [L15](../evidence/language.md#l15) [A14](../evidence/authority.md#a14) [S16](../evidence/structure.md#s16) [B14](../evidence/behavior.md#b14)
