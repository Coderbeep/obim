import type { Extension } from "@codemirror/state";
import katex from "katex";
import MarkdownIt from "markdown-it";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import imageInline from "markdown-it/lib/rules_inline/image.mjs";

import { ViewPlugin, type EditorView } from "@codemirror/view";
import { linkStatusPresentation, pdfReferenceTitle, type LinkStatusPort } from "./shared/linkStatus.js";
import { dispatchLinkDestination, isExternalLink, type LinkActions } from "./shared/linkActions.js";
import { wikiLinksInText, wikiImagesInText } from "./shared/OverlayMarkdown.js";
import type { ImageActions } from "./ImageExtension.js";
import { decodeTableCellSource } from "./tableCellCodec.js";
import { annotateTableCellMarkdown } from "./tableCellSelection.js";

const inertLinkActions: LinkActions = {
  openResource() {},
  openExternal() {},
};
const RemoteImageSource = /^(?:[a-z][a-z\d+.-]*:|\/\/|www\.)/i;
type TableCellRenderOptions = { imageActions?: ImageActions };
type TableCellRenderEnvironment = TableCellRenderOptions & { source: string };
type CellLinkActions = LinkActions & { openWikiResource?(path: string): void | Promise<void> };

function atomicAttributes(from: number, to: number) {
  return `data-tbl-source-from="${from}" data-tbl-source-to="${to}" data-tbl-source-atomic="true"`;
}

function wikiInline(state: StateInline, silent: boolean) {
  const from = state.pos;
  const image = state.src.startsWith("![[", from);
  if (!image && !state.src.startsWith("[[", from)) return false;
  const close = state.src.indexOf("]]", from + (image ? 3 : 2));
  if (close === -1) return false;
  const fragment = state.src.slice(from, close + 2);
  const item = image ? wikiImagesInText(fragment, from, null)[0] : wikiLinksInText(fragment, from, null)[0];
  if (!item || item.from !== from || !item.closed) return false;
  if (!silent) {
    const token = state.push(image ? "image" : "table_wiki_link", image ? "img" : "a", 0);
    token.meta = { from, to: item.to, syntax: "wiki" };
    if ("src" in item) {
      token.attrSet("src", item.src);
      token.content = item.alt;
      token.attrSet("alt", item.alt);
      const alt = new state.Token("text", "", 0);
      alt.content = item.alt;
      token.children = [alt];
    } else {
      token.attrSet("href", item.dest);
      token.content = item.alias || item.displayTarget || item.dest;
    }
  }
  state.pos = item.to;
  return true;
}

function imageWithSource(state: StateInline, silent: boolean) {
  const from = state.pos;
  if (!imageInline(state, silent)) return false;
  if (!silent) {
    const token = state.tokens[state.tokens.length - 1];
    token.meta = { from, to: state.pos, syntax: "markdown" };
  }
  return true;
}

function markerAt(source: string, position: number) {
  return source.startsWith("$$", position) ? "$$" : "$";
}

function escapedAt(source: string, position: number) {
  let slashes = 0;
  for (let index = position - 1; index >= 0 && source[index] === "\\"; index -= 1) slashes += 1;
  return slashes % 2 === 1;
}

function findMathEnd(source: string, from: number, marker: string) {
  for (let index = from; index <= source.length - marker.length; index += 1) {
    if (source.startsWith(marker, index) && !escapedAt(source, index)) return index;
  }
  return -1;
}

function mathInline(state: StateInline, silent: boolean) {
  if (state.src[state.pos] !== "$" || escapedAt(state.src, state.pos)) return false;

  const marker = markerAt(state.src, state.pos);
  const contentFrom = state.pos + marker.length;
  const contentTo = findMathEnd(state.src, contentFrom, marker);
  if (contentTo <= contentFrom) return false;

  if (!silent) {
    const token = state.push("table_math_inline", "math", 0);
    token.content = state.src.slice(contentFrom, contentTo);
    token.meta = { displayMode: marker.length === 2, from: state.pos, to: contentTo + marker.length };
  }
  state.pos = contentTo + marker.length;
  return true;
}

function renderMath(tokens: Parameters<NonNullable<MarkdownIt["renderer"]["rules"][string]>>[0], index: number) {
  const token = tokens[index];
  const displayMode = token.meta?.displayMode === true;
  return `<span ${atomicAttributes(token.meta.from, token.meta.to)} class="cm-math-widget cm-math-widget-inline${
    displayMode ? " cm-math-widget-display-inline" : ""
  }">${katex.renderToString(token.content, {
    displayMode,
    throwOnError: false,
  })}</span>`;
}

function createTableCellMarkdown() {
  const md = new MarkdownIt({ breaks: true, html: false, linkify: false });
  const validateLink = md.validateLink;
  md.validateLink = (destination) => isExternalLink(destination) || validateLink(destination);
  md.normalizeLink = (destination) => destination;
  md.normalizeLinkText = (destination) => destination;
  md.inline.ruler.after("escape", "table_math_inline", mathInline);
  md.inline.ruler.before("link", "table_wiki", wikiInline);
  md.inline.ruler.at("image", imageWithSource);
  md.renderer.rules.table_math_inline = renderMath;
  const decorateLink = (token: StateInline["tokens"][number], wiki = false) => {
    const destination = token.attrGet("href") ?? "";
    const external = !wiki && isExternalLink(destination);
    token.attrJoin("class", `cm-link-placeholder cm-link-placeholder-${external ? "external" : "internal"}`);
    const title = pdfReferenceTitle(destination);
    if (title) {
      token.attrJoin("class", "cm-pdf-reference");
      if (!token.attrGet("title")) token.attrSet("title", title);
    }
    token.attrSet("draggable", "false");
  };
  md.renderer.rules.table_wiki_link = (tokens, index, _options, _env, renderer) => {
    const token = tokens[index];
    decorateLink(token, true);
    return `<a ${atomicAttributes(token.meta.from, token.meta.to)}${renderer.renderAttrs(token)} data-tbl-link-syntax="wiki">${md.utils.escapeHtml(token.content)}</a>`;
  };

  const defaultLinkOpen = md.renderer.rules.link_open;
  md.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
    decorateLink(tokens[index]);
    return defaultLinkOpen
      ? defaultLinkOpen(tokens, index, options, env, renderer)
      : renderer.renderToken(tokens, index, options);
  };

  const defaultImage = md.renderer.rules.image;
  md.renderer.rules.image = (tokens, index, options, env, renderer) => {
    const token = tokens[index];
    const src = token.attrGet("src") ?? "";
    const context = env as TableCellRenderEnvironment;
    const syntax = token.meta?.syntax ?? "markdown";
    const resolved = context.imageActions ? context.imageActions.resolveSource(src, syntax) : src;
    const alt = md.utils.escapeHtml(token.content || "image");
    let image: string;
    if (!resolved || RemoteImageSource.test(resolved)) {
      image = `<span class="tbl-cell-image-placeholder" role="img" aria-label="${alt}">[${alt}]</span>`;
    } else {
      token.attrSet("src", context.imageActions?.sourceUrl?.(resolved) ?? resolved);
      token.attrJoin("class", "tbl-cell-image");
      image = defaultImage
        ? defaultImage(tokens, index, options, env, renderer)
        : renderer.renderToken(tokens, index, options);
    }
    if (!token.meta) return image;
    const { from, to } = token.meta;
    return `<span ${atomicAttributes(from, to)} class="tbl-cell-image-action" role="button" tabindex="0" aria-label="Open image viewer for ${alt}" data-tbl-image-src="${md.utils.escapeHtml(resolved ?? src)}" data-tbl-image-from="${from}" data-tbl-image-to="${to}" data-tbl-image-source="${md.utils.escapeHtml(context.source.slice(from, to))}">${image}</span>`;
  };

  return md;
}

const tableCellMarkdown = createTableCellMarkdown();

export function renderTableCellMarkdown(source: string, options: TableCellRenderOptions = {}) {
  const cellSource = decodeTableCellSource(source);
  return annotateTableCellMarkdown(
    cellSource,
    tableCellMarkdown.renderInline(cellSource, { ...options, source: cellSource }).trim(),
  );
}

function tableCellLink(event: Event) {
  const target = event.target;
  if (target instanceof Element && target.closest(".tbl-cell-image-action")) return null;
  return target instanceof Element ? target.closest<HTMLAnchorElement>(".tbl-cell-view a[href]") : null;
}

export function createTableCellLinkExtension(
  actions: CellLinkActions = inertLinkActions,
  linkStatus?: LinkStatusPort,
): Extension {
  return ViewPlugin.fromClass(
    class {
      private readonly observer?: MutationObserver;
      private readonly unsubscribe?: () => void;
      private disposed = false;
      private queued = false;
      private readonly originalTitles = new WeakMap<HTMLAnchorElement, string | null>();
      private pointer: {
        link: HTMLAnchorElement;
        x: number;
        y: number;
        dragged: boolean;
        shift: boolean;
        state: EditorView["state"];
      } | null = null;
      private completedLink: HTMLAnchorElement | null = null;

      constructor(private readonly view: EditorView) {
        view.dom.addEventListener("pointermove", this.handlePointerMove, true);
        view.dom.ownerDocument.addEventListener("pointerup", this.handlePointerUp, true);
        if (linkStatus) {
          this.observer = new MutationObserver(this.queueRefresh);
          this.observer.observe(view.dom, { childList: true, subtree: true });
          this.unsubscribe = linkStatus.subscribe(this.queueRefresh);
          this.queueRefresh();
          view.scrollDOM.addEventListener("scroll", this.queueRefresh, { passive: true });
        }
        view.dom.addEventListener("pointerdown", this.handleLinkPointerDown, true);
        view.dom.addEventListener("click", this.handleLinkClick, true);
      }

      update() {
        this.queueRefresh();
      }

      private readonly queueRefresh = () => {
        if (!linkStatus || this.queued || this.disposed) return;
        this.queued = true;
        queueMicrotask(() => {
          this.queued = false;
          if (this.disposed) return;
          const viewport = this.view.scrollDOM.getBoundingClientRect();
          for (const anchor of this.view.dom.querySelectorAll<HTMLAnchorElement>(".tbl-cell-view a[href]")) {
            const bounds = anchor.getBoundingClientRect();
            if (bounds.bottom < viewport.top || bounds.top > viewport.bottom) continue;
            const destination = anchor.getAttribute("href") ?? "";
            const presentation = linkStatusPresentation(
              isExternalLink(destination)
                ? undefined
                : linkStatus.resolve(destination, anchor.dataset.tblLinkSyntax === "wiki" ? "wiki" : "markdown"),
            );
            if (!this.originalTitles.has(anchor)) this.originalTitles.set(anchor, anchor.getAttribute("title"));
            anchor.classList.toggle("cm-link-missing", presentation.className === "cm-link-missing");
            anchor.classList.toggle("cm-link-ambiguous", presentation.className === "cm-link-ambiguous");
            const title = presentation.title || this.originalTitles.get(anchor);
            if (title) anchor.title = title;
            else anchor.removeAttribute("title");
          }
        });
      };

      destroy() {
        this.disposed = true;
        this.unsubscribe?.();
        this.observer?.disconnect();
        this.view.scrollDOM.removeEventListener("scroll", this.queueRefresh);
        this.view.dom.removeEventListener("pointerdown", this.handleLinkPointerDown, true);
        this.view.dom.removeEventListener("click", this.handleLinkClick, true);
        this.view.dom.removeEventListener("pointermove", this.handlePointerMove, true);
        this.view.dom.ownerDocument.removeEventListener("pointerup", this.handlePointerUp, true);
      }

      private readonly handleLinkPointerDown = (event: Event) => {
        this.pointer = null;
        this.completedLink = null;
        const link = tableCellLink(event);
        if (!link) return;
        const pointer = event as PointerEvent;
        if (pointer.button !== 0) return;
        this.pointer = {
          link,
          x: pointer.clientX,
          y: pointer.clientY,
          dragged: false,
          shift: pointer.shiftKey,
          state: this.view.state,
        };
        if (pointer.shiftKey) return;
        // Keep the native text selection available until click. The package
        // should activate a cell only when the gesture becomes a selection.
        event.stopPropagation();
      };

      private readonly handlePointerMove = (event: PointerEvent) => {
        if (!this.pointer || !event.buttons) return;
        if (Math.hypot(event.clientX - this.pointer.x, event.clientY - this.pointer.y) > 4) this.pointer.dragged = true;
      };

      private activateLink(link: HTMLAnchorElement) {
        const destination = link.getAttribute("href");
        if (!destination) return;
        if (link.dataset.tblLinkSyntax === "wiki") void (actions.openWikiResource ?? actions.openResource)(destination);
        else dispatchLinkDestination(destination, actions);
      }

      private readonly handlePointerUp = (event: PointerEvent) => {
        const pointer = this.pointer;
        if (
          !pointer ||
          pointer.shift ||
          event.shiftKey ||
          pointer.dragged ||
          Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 4
        )
          return;
        if (!(event.target instanceof Node) || !this.view.dom.contains(event.target)) return;
        const selection = this.view.dom.ownerDocument.getSelection();
        if (selection && !selection.isCollapsed) return;
        this.pointer = null;
        this.completedLink = pointer.link;
        event.preventDefault();
        event.stopPropagation();
        // Native selection may replace the preview before click fires. Route the
        // saved link on pointerup, while keeping the surrounding editor selection.
        if (this.view.state.doc === pointer.state.doc && !this.view.state.selection.eq(pointer.state.selection)) {
          this.view.dispatch({ selection: pointer.state.selection });
        }
        this.activateLink(pointer.link);
      };

      private readonly handleLinkClick = (event: Event) => {
        const link = tableCellLink(event);
        if (!link) return;
        if (link === this.completedLink) {
          this.completedLink = null;
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const pointer = this.pointer;
        this.pointer = null;
        event.preventDefault();
        if ((event as MouseEvent).shiftKey || (pointer?.link === link && pointer.dragged)) return;
        const selection = this.view.dom.ownerDocument.getSelection();
        if (
          selection &&
          !selection.isCollapsed &&
          (link.contains(selection.anchorNode) || link.contains(selection.focusNode))
        )
          return;
        event.stopPropagation();
        this.activateLink(link);
      };
    },
  );
}
