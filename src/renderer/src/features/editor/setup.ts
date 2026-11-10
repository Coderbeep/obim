import type { LinkStatusPort } from "./extensions/shared/linkStatus";
import { defaultKeymap, history, toggleComment } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { foldGutter, indentUnit } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { lintGutter, linter } from "@codemirror/lint";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import {
  Compartment,
  EditorSelection,
  EditorState,
  Prec,
  type Extension,
} from "@renderer/features/editor/codemirror-state";
import { EditorView, ViewPlugin, keymap } from "@renderer/features/editor/codemirror-view";
import { isShortcut } from "@renderer/shared/keyboardShortcuts";
import { setEditorComposing, isWorkspaceTransitionActive } from "@renderer/store/workspaceTransitionStore";
import { createEditorFindPanel, toggleEditorFindPanel } from "./editorFindPanel";

import type { Notification } from "@renderer/features/notifications/notifications";
import type { EditorOverlayPort } from "@renderer/store/editorOverlayStore";
import { fileDropExtension, normalizeTabsOnPaste } from "./editorInput";
import { createEditorSelectionExtensions } from "./editorSelection";
import { BlockQuoteExtension } from "./extensions/BlockQuoteExtension";
import { CodeBlockExtension } from "./extensions/CodeBlockExtension";
import { EmphasisExtension } from "./extensions/EmphasisExtension";
import { FrontmatterExtension } from "./extensions/FrontmatterExtension";
import { HeadingExtension } from "./extensions/HeadingExtension";
import { HorizontalRuleExtension } from "./extensions/HorizontalRuleExtension";
import { createImageExtension, type ImageActions } from "./extensions/ImageExtension";
import FormattingKeymap from "./extensions/InlineFormattingWrap";
import { createLinkExtension } from "./extensions/LinkExtension";
import { createListsExtension } from "./extensions/ListsExtension";
import { MathBlockExtension, MathBlockParser } from "./extensions/MathExpression";
import { OutlineNavigationExtension } from "./extensions/OutlineNavigationExtension";
import { createPasteExtension } from "./extensions/PasteExtension";
import { tableExtensions } from "./extensions/TableExtension";
import { insertNewlineContinueMarkup } from "./extensions/shared/commands";
import { visualLineNavigationKeymap } from "./extensions/shared/lineNavigation";
import { jsonEditorKeymap } from "./json/jsonCommands";
import { validateJsonText } from "./json/jsonDocument";
import { obimMarkdown } from "./language";
import { basicLight } from "./styles/basic-light";

const transitionEditGuard = EditorState.changeFilter.of(() => !isWorkspaceTransitionActive());
const singleSelectionGuard = EditorState.transactionFilter.of((transaction) => {
  if (transaction.newSelection.ranges.length <= 1) return transaction;

  const main = transaction.newSelection.main;
  return [
    transaction,
    {
      selection: EditorSelection.single(main.anchor, main.head),
      sequential: true,
    },
  ];
});

const markdownLanguage = obimMarkdown(languages);
const tabNormalization = normalizeTabsOnPaste(4);
const shiftEnterKeymap = Prec.highest(keymap.of([{ key: "Shift-Enter", run: insertNewlineContinueMarkup }]));
const indentWithSpaces = indentUnit.of("    ");
const jsonIndent = indentUnit.of("  ");
const jsonFoldGutter = foldGutter({
  markerDOM(open) {
    const marker = document.createElement("span");
    marker.className = "json-fold-marker";
    marker.dataset.open = String(open);
    marker.title = open ? "Fold line" : "Unfold line";
    marker.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false"><path d="M1.47 4.47a.75.75 0 0 1 1.06 0L8 9.94l5.47-5.47a.75.75 0 1 1 1.06 1.06l-6 6a.75.75 0 0 1-1.06 0l-6-6a.75.75 0 0 1 0-1.06" /></svg>`;
    return marker;
  },
});
const editorDefaultKeymap = keymap.of(defaultKeymap.filter((binding) => binding.run !== toggleComment));
const searchAtTop = [
  search({ top: true, createPanel: createEditorFindPanel }),
  Prec.highest(
    EditorView.domEventHandlers({
      keydown(event, view) {
        if (event.defaultPrevented || event.isComposing || !isShortcut("find-note", event)) return false;
        event.preventDefault();
        return toggleEditorFindPanel(view);
      },
    }),
  ),
  keymap.of(searchKeymap.filter((binding) => binding.run !== openSearchPanel)),
];
const editorSelection = createEditorSelectionExtensions(() => window.api.focusAppWindow());

const coreEditorExtensions = [
  transitionEditGuard,
  singleSelectionGuard,
  searchAtTop,
  editorDefaultKeymap,
  editorSelection,
];

const plainEditorExtensionOrder = [
  "tabNormalization",
  "theme",
  "lineWrapping",
  "visualLineNavigation",
  "indent",
] as const;

const markdownEditorExtensionOrder = [
  "noteHeader",
  "markdown",
  "table",
  "paste",
  "tabNormalization",
  "fileDrop",
  "theme",
  "lineWrapping",
  "visualLineNavigation",
  "blockQuote",
  "codeBlock",
  "emphasis",
  "frontmatter",
  "heading",
  "image",
  "horizontalRule",
  "lists",
  "math",
  "formatting",
  "link",
  "outline",
  "indent",
  "shiftEnter",
] as const;

type EditorExtensionPart = (typeof markdownEditorExtensionOrder)[number];

export function resetEditorHistory(view: EditorView, compartment: Compartment) {
  view.dispatch({ effects: compartment.reconfigure([]) });
  view.dispatch({ effects: compartment.reconfigure(history()) });
}

export type EditorExtensionParts = Record<EditorExtensionPart, Extension>;

export function composeEditorExtensions({ isMarkdown, parts }: { isMarkdown: boolean; parts: EditorExtensionParts }) {
  const order = isMarkdown ? markdownEditorExtensionOrder : plainEditorExtensionOrder;
  return order.map((name) => parts[name]);
}

export function createEditorExtensions({
  isMarkdown,
  isJson = false,
  owner,
  overlay,
  notify,
  openResource,
  onHoverPdfReference,
  openWikiResource,
  canonicalizeWikiResource,
  linkStatus,
  openExternal,
  noteHeader,
  onFilesCreated,
  imageActions,
}: {
  isMarkdown: boolean;
  isJson?: boolean;
  owner: string;
  overlay: EditorOverlayPort;
  notify(notification: Notification): void;
  openResource(path: string): void | Promise<void>;
  onHoverPdfReference?(destination: string | null): void;
  openWikiResource?(path: string): void | Promise<void>;
  canonicalizeWikiResource?(path: string): string;
  linkStatus?: LinkStatusPort;
  openExternal(url: string): void | Promise<void>;
  noteHeader: Extension;
  onFilesCreated?(): void;
  imageActions?: ImageActions;
}) {
  const compositionTracking = ViewPlugin.fromClass(
    class {
      constructor(readonly view: EditorView) {
        view.dom.addEventListener("compositionstart", this.start);
        view.dom.addEventListener("compositionend", this.end);
      }
      private readonly start = () => setEditorComposing(owner, true);
      private readonly end = () => setEditorComposing(owner, false);
      destroy() {
        this.view.dom.removeEventListener("compositionstart", this.start);
        this.view.dom.removeEventListener("compositionend", this.end);
        this.end();
      }
    },
  );
  if (isJson) {
    return [
      compositionTracking,
      ...coreEditorExtensions,
      json(),
      jsonFoldGutter,
      linter(
        (view) => {
          const result = validateJsonText(view.state.doc.toString());
          return result.valid
            ? []
            : [
                {
                  from: result.error.offset,
                  to: Math.min(view.state.doc.length, result.error.offset + result.error.length),
                  severity: "error",
                  message: result.error.message,
                },
              ];
        },
        { delay: 300 },
      ),
      lintGutter(),
      basicLight,
      EditorView.lineWrapping,
      visualLineNavigationKeymap,
      jsonIndent,
      jsonEditorKeymap,
    ];
  }

  if (!isMarkdown) {
    return [
      compositionTracking,
      ...coreEditorExtensions,
      tabNormalization,
      basicLight,
      EditorView.lineWrapping,
      visualLineNavigationKeymap,
      indentWithSpaces,
    ];
  }

  const image = createImageExtension({ owner, overlay, actions: imageActions });
  const link = createLinkExtension({
    owner,
    overlay,
    openResource,
    onHoverPdfReference,
    openWikiResource,
    canonicalizeWikiResource,
    linkStatus,
    openExternal,
  });
  const lists = createListsExtension(() => image.controller.isOpen() || link.controller.isOpen());
  const paste = createPasteExtension(notify, onFilesCreated);

  return [
    compositionTracking,
    ...coreEditorExtensions,
    ...composeEditorExtensions({
      isMarkdown,
      parts: {
        noteHeader,
        markdown: markdownLanguage,
        table: tableExtensions(markdownLanguage, {
          cellExtensions: [
            EmphasisExtension,
            CodeBlockExtension,
            MathBlockExtension,
            image.extension,
            link.extension,
            FormattingKeymap,
            paste,
            tabNormalization,
            keymap.of(defaultKeymap.filter((binding) => binding.run !== toggleComment)),
          ],
          cellMarkdownExtensions: [MathBlockParser],
          openExternal,
          openResource,
          openWikiResource,
          imageActions,
          linkStatus,
        }),
        paste,
        tabNormalization,
        fileDrop: fileDropExtension,
        theme: basicLight,
        lineWrapping: EditorView.lineWrapping,
        visualLineNavigation: visualLineNavigationKeymap,
        blockQuote: BlockQuoteExtension,
        codeBlock: CodeBlockExtension,
        emphasis: EmphasisExtension,
        frontmatter: FrontmatterExtension,
        heading: HeadingExtension,
        image: image.extension,
        horizontalRule: HorizontalRuleExtension,
        lists,
        math: MathBlockExtension,
        formatting: FormattingKeymap,
        link: link.extension,
        outline: OutlineNavigationExtension,
        indent: indentWithSpaces,
        shiftEnter: shiftEnterKeymap,
      },
    }),
  ];
}
