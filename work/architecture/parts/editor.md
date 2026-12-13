# CodeMirror and editor · `editor`

[Map](../README.md) · [File index](../inventory.md) · [editor input](../flows.md#editor-input) · [external edit](../flows.md#external-edit) · [Later work](../simplification.md#adapters)

Own reusable CodeMirror behavior, syntax, commands, preview and CSS in `@obim/editor`. No workspace or preload dependency is required to edit text. [editor-host](editor-host.md) supplies services, installs history and decides document identity.

## Start here

1. [`packages/editor/src/setup.ts`](../../../packages/editor/src/setup.ts) `createEditorExtensions` and `composeEditorExtensions` order plain, JSON and Markdown parts. Inspect `markdownEditorExtensionOrder` before changing precedence.
2. [`packages/editor/src/host.ts`](../../../packages/editor/src/host.ts) `EditorHost` and `EditorOverlayPort` define callbacks. `assetHost.ts` defines `EditorPasteHost`. `index.ts` is the package entry.
3. [`packages/editor/src/extensions/shared/syntaxDecorationPlugin.ts`](../../../packages/editor/src/extensions/shared/syntaxDecorationPlugin.ts) `createSyntaxDecorationPlugin` and viewport helpers are shared by multiple preview extensions.
4. [`packages/editor/src/extensions/PasteExtension.ts`](../../../packages/editor/src/extensions/PasteExtension.ts) `PendingImageImports` coordinates deferred root and table insertion. `TableExtension.ts` bridges the patched runtime.

`extensions/*Extension.ts` includes quote, heading, emphasis, rule, lists, frontmatter, math, code, diagrams, images, outline and links. See `Lists*`, `tableCell*`, `InlineFormattingWrap`, `extensions/shared/{EditorOverlay,OverlayMarkdown,link*,hideRevealRegistry,lineNavigation,commands,markdownDestination}*`. Root `editor*`, `markdownInsert`, `language`, `json/*`, `codemirror-*` cover input, selection, find, syntax and commands. `shared/*` contains leaf parsers consumed outside editing. `styles.css` and `styles/*` style the surface. `table-runtime.ts` and `vendor/*` require [delivery](delivery.md) review.

## State and contracts

Per-view composition tracking informs the host and clears on destroy. The host can block edits. `resetEditorHistory` reconfigures a host compartment. Optional `noteHeader` changes the default YAML source-editing mode. Standalone Markdown must remain editable without header controls. Find, selection and source reveal affect decorations. Tables require cell-to-root mapping and a coherent undo path.

Deferred imports keep insertion order, map targets as text changes, check generation and drop results after tracker destruction. Host owns actual file creation. Closed nonempty Mermaid fences use `MermaidDiagramExtension` alongside `CodeBlockExtension`. The widget lazily imports Pele, checks attachment, disables links/images, uses KaTeX for math, reports render errors and requests measurement. Source remains Markdown.

## Change guide

To change Mermaid fence eligibility, start at `collectMermaidDiagrams` and `mermaidFencePresentation`. Verify generic code decorations still appear for other fences and Find can reveal source. Leave host persistence and export unchanged unless the request explicitly includes exported diagrams. Shared decoration invalidation affects unrelated syntax. Rebuild before evaluating Obim.

## Verification

Run `pnpm run test:editor-package` too. Check composition teardown, formatting shortcuts, pasted fences after incremental parsing, selection and undo, stale paste and table blur. Real IME, fonts and viewport measurement need a browser check.

From the root with installed dependencies and a current editor build ([prerequisites](delivery.md#checks)). Recommended filter

```sh
pnpm exec vitest run packages/editor/tests/editor.vitest.ts packages/editor/tests/codeblock.test.ts packages/editor/tests/paste-extension.test.ts tests/table-content-reliability.vitest.ts tests/table-widget.vitest.ts tests/editor-input-release.vitest.ts
```
