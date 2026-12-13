import { syntaxTree } from "@codemirror/language";
import { getSearchQuery, searchPanelOpen } from "@codemirror/search";
import { StateField, type EditorState, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import katex from "katex";
import {
  blockquoteDepthClass,
  createSyntaxSourceButton,
  decorationSet,
  directChildren,
  isSyntaxRangeActive,
  selectSyntaxRange,
} from "./shared/syntaxDecorationPlugin.js";

let nextDiagramId = 0;

function typesetMermaidMath(document: Document, tex: string, size: number) {
  const probe = document.createElement("div");
  probe.style.cssText = "position:fixed;visibility:hidden;width:max-content;white-space:nowrap;line-height:normal";
  probe.style.fontSize = `${size}px`;
  katex.render(tex, probe, { output: "mathml", displayMode: true, throwOnError: false, trust: false });

  const expression = probe.querySelector("math");
  if (!expression) return null;

  probe.replaceChildren(expression);
  document.body.append(probe);
  try {
    const { width, height } = expression.getBoundingClientRect();
    if (width <= 0 || height <= 0) return null;
    return { html: expression.outerHTML, width: Math.ceil(width), height: Math.ceil(height) };
  } finally {
    probe.remove();
  }
}

class MermaidDiagramWidget extends WidgetType {
  constructor(
    private readonly source: string,
    private readonly sourceOffset: number,
    private readonly quoteDepth: number,
  ) {
    super();
  }

  eq(other: MermaidDiagramWidget) {
    return (
      this.source === other.source && this.sourceOffset === other.sourceOffset && this.quoteDepth === other.quoteDepth
    );
  }

  toDOM(view: EditorView) {
    const container = view.contentDOM.ownerDocument.createElement("div");
    container.className = "cm-mermaid-preview";
    if (this.quoteDepth) {
      container.classList.add("cm-blockquote-line", blockquoteDepthClass(this.quoteDepth));
      container.style.paddingInlineStart = `calc(0.9rem + ${(this.quoteDepth - 1) * 0.42}rem)`;
    }
    container.append(
      createSyntaxSourceButton("Edit Mermaid source", () =>
        selectSyntaxRange(view, view.posAtDOM(container) + this.sourceOffset),
      ),
    );
    void this.render(container, view);
    return container;
  }

  private async render(container: HTMLElement, view: EditorView) {
    try {
      const { render } = await import("pele");
      if (!view.contentDOM.contains(container)) return;

      const { svg } = render(this.source, {
        fontFamily: "system-ui, sans-serif",
        idPrefix: `obim-mermaid-${++nextDiagramId}`,
        links: false,
        images: false,
        math: (tex, size) => typesetMermaidMath(container.ownerDocument, tex, size),
      });
      container.insertAdjacentHTML("afterbegin", svg);
    } catch (error) {
      container.classList.add("cm-mermaid-error");
      container.prepend(
        `Could not render the Mermaid diagram. ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (view.dom.isConnected) view.requestMeasure();
  }
}

type MermaidDiagram = {
  from: number;
  to: number;
  sourceOffset: number;
  source: string;
  quoteDepth: number;
};

const emptyMermaidDecorations = { diagrams: new Map<number, MermaidDiagram>(), decorations: Decoration.none };
const cachedFenceOffsets = new WeakMap<Text, readonly number[]>();
// Start at the first delimiter in a run to avoid retrying long runs at every character.
const candidateFence = /(?:(?<!`)`{3,}|(?<!~)~{3,})[ \t\r]*mermaid(?=\s|$)/gi;

function mermaidFenceOffsets(doc: Text): readonly number[] {
  const cached = cachedFenceOffsets.get(doc);
  if (cached) return cached;

  const offsets: number[] = [];
  if (doc.children) {
    let childStart = 0;
    for (const child of doc.children) {
      for (const offset of mermaidFenceOffsets(child)) offsets.push(childStart + offset);
      // CodeMirror separates children with a line break.
      childStart += child.length + 1;
    }
  } else {
    for (const match of doc.toString().matchAll(candidateFence)) offsets.push(match.index);
  }
  cachedFenceOffsets.set(doc, offsets);
  return offsets;
}

function collectMermaidDiagrams(state: EditorState) {
  const offsets = mermaidFenceOffsets(state.doc);
  if (!offsets.length) return emptyMermaidDecorations.diagrams;

  const diagrams = new Map<number, MermaidDiagram>();
  const tree = syntaxTree(state);
  for (const offset of offsets) {
    let node = tree.resolve(offset, 1);
    while (node.parent && node.name !== "FencedCode") node = node.parent;
    if (node.name !== "FencedCode" || node.from !== offset) continue;

    const info = directChildren(node, "CodeInfo")[0];
    if (!info || state.sliceDoc(info.from, info.to).split(/\s+/, 1)[0].toLowerCase() !== "mermaid") continue;

    const closingMark = directChildren(node, "CodeMark")[1];
    if (!closingMark) continue;

    const code = directChildren(node, "CodeText");
    const source = code.map(({ from, to }) => state.sliceDoc(from, to)).join("");
    if (!code.length || !source.trim()) continue;

    const firstLine = state.doc.lineAt(node.from);
    const prefix = state.sliceDoc(firstLine.from, node.from);
    const from = /^[\s>]*$/.test(prefix) ? firstLine.from : node.from;
    diagrams.set(node.from, {
      from,
      to: state.doc.lineAt(closingMark.to).to,
      sourceOffset: code[0].from - from,
      source,
      quoteDepth: Math.min(prefix.match(/>/g)?.length ?? 0, 4),
    });
  }
  return diagrams;
}

function buildMermaidDecorations(state: EditorState, diagrams = collectMermaidDiagrams(state)) {
  if (!diagrams.size) return emptyMermaidDecorations;

  const ranges: Range<Decoration>[] = [];
  const query = searchPanelOpen(state) ? getSearchQuery(state) : null;
  for (const { from, to, sourceOffset, source, quoteDepth } of diagrams.values()) {
    if (isSyntaxRangeActive(state, from, to) || (query?.valid && !query.getCursor(state, from, to).next().done))
      continue;

    ranges.push(
      Decoration.replace({ widget: new MermaidDiagramWidget(source, sourceOffset, quoteDepth), block: true }).range(
        from,
        to,
      ),
    );
  }
  return { diagrams, decorations: decorationSet(ranges) };
}

export const MermaidDiagramExtension = StateField.define({
  create: buildMermaidDecorations,
  update(value, { startState, state, docChanged }) {
    if (docChanged || syntaxTree(startState) !== syntaxTree(state)) return buildMermaidDecorations(state);
    if (
      value.diagrams.size &&
      (!startState.selection.eq(state.selection) ||
        searchPanelOpen(startState) !== searchPanelOpen(state) ||
        !getSearchQuery(startState).eq(getSearchQuery(state)))
    ) {
      return buildMermaidDecorations(state, value.diagrams);
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

export function mermaidFencePresentation(state: EditorState, from: number) {
  const mermaid = state.field(MermaidDiagramExtension, false);
  if (!mermaid?.diagrams.has(from)) return undefined;
  const preview = mermaid.decorations.iter(from);
  return preview.value && preview.from <= from && from < preview.to ? "preview" : "source";
}
