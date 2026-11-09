import { FILE_GLYPH_SIZE } from "@renderer/shared/icons/FileGlyphs";

import { ITEM_HOVER_COLOR, ITEM_SELECTED_COLOR, OPEN_FILE_HIGHLIGHT_COLOR } from "./explorerTreeConfig";

/** Static @pierre/trees shadow adapter; host layout and path-specific styles stay with their owners. */
export const EXPLORER_TREE_SHADOW_CSS = `
  :host {
    background: transparent !important;
    background-color: transparent !important;
    font-family: var(--font-sans) !important;
    font-size: var(--text-ui-control) !important;
    --trees-bg: transparent !important;
    --trees-bg-muted: transparent !important;
    --trees-bg-muted-override: transparent !important;
    --trees-accent-override: var(--accent);
    --trees-fg-override: var(--text-primary);
    --trees-fg-muted-override: var(--text-secondary);
    --trees-focus-ring-color-override: var(--border-strong);
    --trees-focus-ring-width-override: 0px;
    --trees-focus-ring-offset-override: 0px;
    --trees-selected-bg-override: var(--surface-selected-subtle);

    --trees-icon-width-override: ${FILE_GLYPH_SIZE}px;
    --trees-item-margin-x-override: 5px;
    --trees-padding-inline-override: 0px;
    --trees-git-lane-width-override: var(--git-status-marker-width);
    --trees-git-added-color-override: var(--git-status-added);
    --trees-git-deleted-color-override: var(--git-status-deleted);
    --trees-git-modified-color-override: var(--git-status-modified);
    --trees-git-renamed-color-override: var(--git-status-renamed);
    --trees-git-untracked-color-override: var(--git-status-untracked);
  }

  [data-file-tree-virtualized-wrapper='true'],
  [data-file-tree-virtualized-root='true'],
  [data-file-tree-virtualized-scroll='true'] {
    background: transparent !important;
    background-color: transparent !important;
    overscroll-behavior: contain;
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar {
    width: 12px;
    height: 12px;
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar-thumb {
    min-width: 8px;
    min-height: 8px;
    border: 2px solid transparent;
    border-radius: 999px;
    background-color: var(--scrollbar-thumb);
    background-clip: content-box;
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar-thumb:hover {
    background-color: var(--scrollbar-thumb-hover);
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar-track {
    background: linear-gradient(
      to right,
      transparent calc(50% - 0.5px),
      var(--border-default) calc(50% - 0.5px),
      var(--border-default) calc(50% + 0.5px),
      transparent calc(50% + 0.5px)
    );
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar-button:single-button {
    display: block;
    width: 12px;
    height: 12px;
    background-color: var(--scrollbar-thumb);
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar-button:single-button:hover {
    background-color: var(--scrollbar-thumb-hover);
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar-button:single-button:vertical:decrement {
    -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M5 2 9 8H1z'/%3E%3C/svg%3E") center / 8px 8px no-repeat;
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='M5 2 9 8H1z'/%3E%3C/svg%3E") center / 8px 8px no-repeat;
  }

  [data-file-tree-virtualized-scroll='true']::-webkit-scrollbar-button:single-button:vertical:increment {
    -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='m5 8 4-6H1z'/%3E%3C/svg%3E") center / 8px 8px no-repeat;
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Cpath d='m5 8 4-6H1z'/%3E%3C/svg%3E") center / 8px 8px no-repeat;
  }

  [data-type='item'] {
    background: transparent !important;
    background-color: transparent !important;
    border-left: 2px solid transparent !important;
    border-radius: 7px !important;
    color: var(--text-primary) !important;
    box-sizing: border-box !important;
    --truncate-marker-background-color: transparent !important;
    --truncate-marker-background-overlay-color: transparent !important;
  }

  [data-type='item']:hover,
  [data-type='item'][data-item-context-hover='true'] {
    background: ${ITEM_HOVER_COLOR} !important;
    background-color: ${ITEM_HOVER_COLOR} !important;
    --truncate-marker-background-overlay-color: ${ITEM_HOVER_COLOR} !important;
  }

  [data-type='item'][data-item-selected],
  [data-type='item'][data-item-selected='true'] {
    background: ${ITEM_SELECTED_COLOR} !important;
    background-color: ${ITEM_SELECTED_COLOR} !important;
    border-left-color: transparent !important;
    --truncate-marker-background-overlay-color: ${ITEM_SELECTED_COLOR} !important;
  }

  [data-type='item'][data-item-focused='true'] {
    background: ${OPEN_FILE_HIGHLIGHT_COLOR} !important;
    background-color: ${OPEN_FILE_HIGHLIGHT_COLOR} !important;
    border-left-color: transparent !important;
    --truncate-marker-background-overlay-color: ${OPEN_FILE_HIGHLIGHT_COLOR} !important;
    box-shadow: none !important;
  }

  [data-type='item'][data-item-focused='true']::before {
    outline: none !important;
  }

  /* Logical focus also follows pointer/context state; only keyboard focus gets a ring. */
  [data-type='item']:focus-visible::before,
  [role='tree']:focus-visible [data-type='item'][data-item-focused='true']::before {
    border-radius: inherit;
    outline: 1px solid var(--focus-ring) !important;
    outline-offset: -1px !important;
  }

  [data-item-section='spacing-item'] {
    border-left: 0 !important;
    opacity: 0 !important;
    transition: none !important;
  }

  [data-truncate-marker-cell],
  [data-truncate-marker],
  [data-truncate-fill],
  [data-truncate-content='overflow'] {
    display: none !important;
  }

  [data-truncate-container],
  [data-truncate-grid] {
    display: block !important;
    min-width: 0 !important;
    overflow: hidden !important;
  }

  [data-truncate-content='visible'] {
    display: block !important;
    min-width: 0 !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    /* Truncation splits names into blocks; preserve spaces at segment boundaries. */
    white-space: pre !important;
  }

  [data-item-dragging='true'] {
    opacity: 0.72 !important;
  }

  [data-item-drag-target='true'] {
    background-color: var(--surface-selected) !important;
    box-shadow: inset 0 0 0 1px var(--border-selected);
    --truncate-marker-background-overlay-color: var(--surface-selected) !important;
  }
  [data-icon-name='file-tree-icon-file'] {
    width: ${FILE_GLYPH_SIZE}px;
    height: ${FILE_GLYPH_SIZE}px;
  }

  [data-type='item'] > [data-item-section='icon'] {
    color: var(--muted-foreground) !important;
    opacity: 1 !important;
  }

  [data-item-git-status] > [data-item-section='content'],
  [data-item-git-status] > [data-item-section='decoration'] {
    color: inherit !important;
  }

  [data-item-git-status]
    > [data-item-section='icon']
    > :where(:not([data-icon-name='file-tree-icon-chevron'])) {
    color: inherit !important;
  }

  [data-item-git-status] > [data-item-section='git'] {
    font-family: var(--font-mono);
    font-size: var(--git-status-marker-font-size) !important;
    font-weight: var(--git-status-marker-font-weight) !important;
    line-height: 1;
  }

  [data-item-type='folder'][data-item-contains-git-change='true'] > [data-item-section='git'] {
    visibility: hidden;
  }

  [data-obim-pdf-group='true'][data-item-git-status] > [data-item-section='git'] { visibility: visible; }

  [data-obim-pdf-group='true'] > [data-item-section='icon'] > :not([data-obim-pdf-glyph]) {
    display: none;
  }

  [data-obim-pdf-group='true'] > [data-item-section='decoration'] {
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
  }

  [data-obim-pdf-group='true'] > [data-item-section='decoration'] > span {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  [data-obim-pdf-notes-toggle] {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: center;
    min-width: 41px;
    height: 18px;
    padding: 0 5px;
    border-radius: 4px;
    font: 500 10px/1 var(--font-sans);
    color: var(--text-secondary);
    background: var(--surface-2);
    box-shadow: inset 0 0 0 1px var(--border-subtle);
  }

  [data-obim-pdf-notes-toggle]:hover {
    color: var(--text-primary);
    background: var(--surface-hover);
  }

  [aria-expanded='true'] > [data-obim-pdf-notes-toggle] {
    color: var(--text-primary);
    background: var(--surface-selected);
    box-shadow: inset 0 0 0 1px var(--border-default);
  }

  [data-obim-pdf-group='true']:has([data-item-rename-input]) > [data-obim-pdf-notes-toggle] {
    display: none;
  }

  [data-item-section='content']:has([data-item-rename-input]) {
    flex: 1 1 0;
  }

  [data-item-rename-input] {
    padding-inline: 0 !important;
    box-shadow: inset 0 -2px 0 var(--border-selected) !important;
    caret-color: var(--editor-caret);
  }

  [data-item-rename-input]::selection {
    color: var(--text-primary);
    background-color: var(--surface-selected);
  }

  [data-type='item']:is(
      [data-obim-markdown-file='true'],
      [data-obim-pdf-group='true'],
      [data-item-path$='.md' i],
      [data-item-path$='.markdown' i]
    ) > [data-item-section='content']:not(:has([data-item-rename-input])) {
    display: none;
  }

  [data-type='item']:is(
      [data-obim-markdown-file='true'],
      [data-obim-pdf-group='true'],
      [data-item-path$='.md' i],
      [data-item-path$='.markdown' i]
    ) > [data-item-section='decoration'],
  [data-type='item']:is(
      [data-obim-markdown-file='true'],
      [data-obim-pdf-group='true'],
      [data-item-path$='.md' i],
      [data-item-path$='.markdown' i]
    ) > [data-item-section='decoration'] > span {
    justify-content: flex-start;
    color: inherit;
  }

  [data-type='item'].obim-external-drop-target {
    background-color: var(--surface-selected) !important;
    box-shadow: none !important;
    --truncate-marker-background-overlay-color: var(--surface-selected) !important;
  }

  [data-type='item'][data-pdf-note-drop='valid'] {
    background-color: var(--surface-selected) !important;
    outline: 1px dashed var(--border-selected);
    outline-offset: -2px;
    --truncate-marker-background-overlay-color: var(--surface-selected) !important;
  }

  [data-type='item'][data-pdf-note-drop='invalid'] {
    outline: 1px dashed var(--border-default);
    outline-offset: -2px;
  }

  :host(.obim-external-drop-root) [data-file-tree-virtualized-wrapper='true'],
  :host(.obim-external-drop-root) [data-file-tree-virtualized-root='true'],
  :host(.obim-external-drop-root) [data-file-tree-virtualized-scroll='true'] {
    background-color: var(--surface-selected) !important;
    box-shadow: inset 0 0 0 2px var(--border-selected);
  }
`;
