# Draft integrity

**Current** · [Map](../README.md) · [Review](../review.md)

Which text can replace the draft or be saved?

**Read first**  [`useWorkspaceFileChanges`](../../../../src/renderer/src/app/useWorkspaceFileChanges.ts#L23) → [`reconcileFileBuffer`](../../../../src/renderer/src/features/files/fileReconciliation.ts#L67) → [`persistReconciledFile`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L115) → [`overwriteWorkspaceFileIfVersion`](../../../../src/main/workspace-mutations.ts#L190)

## Rules and authoritative data

A path buffer holds accepted draft, saved base and expected stat version. Its identity distinguishes a still-open buffer from a replacement at the same path. [`runFileOperation`](../../../../src/renderer/src/features/files/dirtyFileBuffers.ts#L32) orders participating operations on that path. The file watcher is a signal to read bytes, never an instruction to replace text.

| Situation | Decision |
|---|---|
| Watch, focus or visibility refresh | Wait for transitions, composition and saves. Check root, request, identity and generation around reads. Retry an unavailable read once. Continued failure keeps the draft for review. |
| One side changed | Accept disk when clean or keep local edits when the remote still matches the base. Advance the base and version on successful reconciliation. |
| Both changed | [`mergeText`](../../../../src/shared/text-reconciliation.ts#L88) compares base, draft and disk. Overlap, unresolved PDF links or invalid combined [note](notes.md) or [task](task.md) state can force conflict. Otherwise retain merged text against the remote base and save if needed. |
| Conditional save loses a race | Ordinary saves can reread and retry once. Initially closed files use the supplied base and check any newly opened buffer. Another conflict yields dirty/busy. An injected save or active transition bypasses immediate retry. |

[`FileConflictDialog`](../../../../src/renderer/src/features/files/FileConflictDialog.tsx#L55) supports reviewing disk, keeping a draft against a reviewed version or creating a copy. Session recovery can preserve conflicted drafts, including tabless task previews.

## Callers and limits

Editor autosave, task mutation, reference repair and departure call into this model. Host [`externalEditorChanges`](../../../../src/renderer/src/features/editor/externalEditorChanges.ts#L7) maps controlled edits through CodeMirror selection and history without adding local undo entries. Main checks the stat tuple twice and publishes by rename. Neither step chooses merge winners. This cannot exclude same-stat changes or a foreign write racing the final check. [Git](git.md) reload has a separate before-buffer check.

**Tests**  [external-edits-flow.vitest.tsx](../../../../tests/external-edits-flow.vitest.tsx) · [workspace-file-changes.vitest.tsx](../../../../tests/workspace-file-changes.vitest.tsx) · [file-reconciliation.vitest.ts](../../../../tests/file-reconciliation.vitest.ts) · [external-editor-changes.vitest.ts](../../../../tests/external-editor-changes.vitest.ts) · [file-conflict-dialog.vitest.tsx](../../../../tests/file-conflict-dialog.vitest.tsx) · [workspace-mutations.test.ts](../../../../tests/workspace-mutations.test.ts)

**Evidence**  [L13](../evidence/language.md#l13) [C07](../evidence/capabilities.md#c07) [A06](../evidence/authority.md#a06) [A10](../evidence/authority.md#a10) [A11](../evidence/authority.md#a11) [S09](../evidence/structure.md#s09) [S14](../evidence/structure.md#s14) [B10](../evidence/behavior.md#b10) [B11](../evidence/behavior.md#b11)
