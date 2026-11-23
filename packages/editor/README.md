# @obim/editor

Obim’s CodeMirror editor, built independently inside this repository. This package owns editing, syntax, live preview, tables, math, commands and styles. Obim owns files, buffers, saving/conflicts, workspace transitions, resource services, panes and application UI. Nothing is published by these scripts.

## Use

```ts
import { history, historyKeymap } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { createEditorExtensions, insertMarkdown } from "@obim/editor";
import "@obim/editor/styles.css";

const parent = document.querySelector<HTMLElement>("#editor")!;
parent.classList.add("editor-comp", "obim-editor-theme");
const view = new EditorView({
  parent,
  state: EditorState.create({
    doc: "# A note\n\nWrite here.",
    extensions: [
      history(),
      keymap.of(historyKeymap),
      createEditorExtensions({
        isMarkdown: true,
        owner: "note-view-1",
        overlay: { open() {}, close() {}, hotkey() {} },
        openResource(destination) {
          /* host navigation */
        },
        openExternal(url) {
          /* host URL validation and navigation */
        },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          /* publish update.state.doc to the host */
        }
      }),
    ],
  }),
});
insertMarkdown(view, "task-list");
// On disposal: view.destroy();
```

Give the containing element a height. Import the stylesheet once; its math font URLs are relative and the fonts ship in dist/assets. The editor-comp class scopes editor layout and controls. Add obim-editor-theme only when the host does not supply theme variables. Obim keeps its existing palette by omitting that class.

## Application boundary

- createEditorExtensions takes per-instance host and pasteHost services. It does not read Electron globals or application stores. EditorHost owns shortcuts, edit blocking, composition notifications, window focus and find control presentation.
- EditorPasteHost owns file/native clipboard imports, resource lifetime, activity tracking, notifications and native file-drop admission. Pending insertion mapping, ordering, table/root undo and stale-target cancellation remain in the editor. Return resource-relative paths from image import callbacks. Supply a stable generation token that changes when the resource/workspace lifetime changes.
- ImageActions supplies resource lookup, renderable URLs, a cache scope and image actions. URLs default to ordinary browser paths. Inactive table cells retain the existing refusal to load remote/data images.
- LinkStatusPort and EditorOverlayPort describe resolution/subscriptions and suggestion UI; the host implements them. Obim injects its explorer drag extension through fileDrop.
- An optional noteHeader CodeMirror extension supplies Obim’s note properties/title UI. Without it, YAML source stays editable. Supplying a header enables the existing managed-frontmatter hiding/protection, so that header must provide metadata/source controls.
- The host installs history and its keymap, owns document identity, and routes commands to the correct view. External replacements must preserve history/selection mapping and remain distinguishable from local edits. Obim keeps its existing @uiw controlled-value reconciliation.

CodeMirror EditorView/Extension types are intentional integration points. React, React DOM, CodeMirror and Lezer peers must resolve to compatible shared instances. Public entry points expose the extension factory and commands; leaf subpaths expose syntax helpers without loading editor UI, for example @obim/editor/shared/frontmatter. ESM and CommonJS outputs and declarations are provided.

## Development and checks

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm run build:editor
pnpm run test:editor-package
pnpm run verify
```

Obim imports the built package through its workspace dependency, not a source alias. Rebuild with pnpm run build:editor after changing package source; restart pnpm dev if its watcher ignores dist changes. The existing ObimEditor/setup adapters keep application services and all three note surfaces in Obim.

The package build emits JavaScript, declarations, plain CSS and KaTeX fonts. Source tests need no Obim setup or preload globals. The packed-consumer check extracts a real npm tarball outside the repository, resolves only declared dependencies/peers, typechecks Bundler and NodeNext consumers, runs editor lifecycle tests, checks CommonJS tables, and builds a browser consumer. It reuses installed dependency versions; it does not perform a fresh registry install.

The patched table runtime is owned under src/vendor, with its patch and license. Both module formats build from the same tested implementation; consumers do not apply a pnpm patch. See THIRD_PARTY_NOTICES.md before updating bundled sources.
