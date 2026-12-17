# CodeMirror and editor · `editor`

[Map](../README.md) · [File index](../inventory.md) · [editor input](../flows.md#editor-input) · [external edit](../flows.md#external-edit) · [Decisions](../simplification.md#adapters)

Own reusable CodeMirror behavior, syntax, commands, preview and CSS in `@obim/editor`. No workspace or preload dependency is required to edit text. [editor-host](editor-host.md) supplies services, installs history and decides document identity.

## Start here

1. [`package.json`](../../../package.json) pins a prebuilt revision from [obim-editor](https://github.com/Coderbeep/obim-editor). Extension sources and package tests live there. See [delivery](delivery.md#checks) for installation and upgrades.
2. [`setup.ts`](../../../src/renderer/src/features/editor/setup.ts) adapts `@obim/editor/setup` and re-exports `resetEditorHistory`. [`editor-setup.vitest.ts`](../../../tests/editor-setup.vitest.ts) checks extension precedence through the package's `composeEditorExtensions` and language selection through the host.
3. [`editorHost.ts`](../../../src/renderer/src/features/editor/editorHost.ts) supplies shortcuts, composition, blocking and focus callbacks. [`editorAssetHost.ts`](../../../src/renderer/src/features/editor/editorAssetHost.ts) supplies file operations and workspace lifetime for paste and drop.
4. [`styles/index.ts`](../../../src/renderer/src/styles/index.ts) loads package CSS before app styles. [`frontmatter.ts`](../../../src/shared/frontmatter.ts), [`markdown-link-source.ts`](../../../src/shared/markdown-link-source.ts) and [`pdf-reference.ts`](../../../src/shared/pdf-reference.ts) re-export syntax helpers used outside the editor.

## State and contracts

The host, React wrapper, completion extension and nested editors must share one CodeMirror state and view runtime. View 6.43.15 fixes caret rollback when a scroll arrives during native text input. Keep the KaTeX version used by [PDF export](../../../src/renderer/src/features/files/notePdfMarkdown.ts) aligned with the editor's bundled stylesheet and fonts.

Hidden frontmatter ends at the first editable body position, even in an empty note. The [pnpm patch for 0.1.1](../../../patches/obim-editor-0.1.1.patch) carries this fix in both module formats. Remove the patch and its [workspace entry](../../../pnpm-workspace.yaml) when the editor pin includes the fix. [Frontmatter boundary tests](../../../tests/frontmatter-boundary.vitest.ts) cover typing, undo and intentional blank lines.

Obim passes per-view services and an optional note header into the editor. Composition tracking must clear on destroy. External replacements must preserve selection and undo semantics. Table edits must map back to the root document. Pending image insertions must respect the workspace generation, target lifetime and insertion order even if a cell loses focus. The host owns the actual file writes.

## Change guide

For a preview or syntax change, inspect the editor repository and verify the resulting package in Obim. For a wrong document, stale image target or unexpected save, first follow host callbacks and [buffers](buffers.md). Keep [note metadata](notes.md) and [PDF export](pdf.md) decisions with their callers.

## Verification

These application tests exercise the installed package through its public exports. Check composition teardown, formatting shortcuts, selection, undo, stale paste and table blur. Real IME, fonts and viewport measurement need a browser check.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/architecture.test.ts tests/editor-setup.vitest.ts tests/obim-editor-lifecycle.vitest.tsx tests/obim-editor-controlled.vitest.tsx tests/table-content-reliability.vitest.ts tests/table-widget.vitest.ts tests/editor-input-release.vitest.ts
```
