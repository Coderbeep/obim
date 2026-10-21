import { parser, Strikethrough } from "@lezer/markdown";

export type TableCellDecodedSource = { source: string; offsets: readonly number[] };
export type TableCellDecoder = (source: string) => TableCellDecodedSource;

const inlineParser = parser.configure([
  {
    remove: [
      "ATXHeading",
      "Blockquote",
      "BulletList",
      "FencedCode",
      "HTMLBlock",
      "HorizontalRule",
      "IndentedCode",
      "LinkReference",
      "OrderedList",
      "SetextHeading",
    ],
  },
  Strikethrough,
]);
const sourceFrom = "data-tbl-source-from";
const sourceTo = "data-tbl-source-to";
const sourceOffsets = "data-tbl-source-offsets";
const atomicSource = "[data-tbl-source-atomic]";

type SourceUnit = { text: string; from: number; to: number };
type SourceRange = { from: number; to: number };

function plainSource(source: string) {
  return !/[\\`*_~[\]<>!$&\n]/.test(source);
}

function rangeOf(element: Element): SourceRange | null {
  const from = Number(element.getAttribute(sourceFrom));
  const to = Number(element.getAttribute(sourceTo));
  return element.hasAttribute(sourceFrom) &&
    element.hasAttribute(sourceTo) &&
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= 0 &&
    to >= from
    ? { from, to }
    : null;
}

function setRange(element: Element, from: number, to: number) {
  element.setAttribute(sourceFrom, String(from));
  element.setAttribute(sourceTo, String(to));
}

function visibleSourceUnits(source: string, atomics: SourceRange[], document: Document) {
  const hidden = new Uint8Array(source.length);
  const replacements = new Map<number, SourceUnit>();
  const hide = (from: number, to: number) => hidden.fill(1, from, to);
  for (const { from, to } of atomics) hide(from, to);
  const tree = inlineParser.parse(source);
  tree.iterate({
    enter(node) {
      if (atomics.some(({ from, to }) => node.from >= from && node.to <= to)) return false;
      const name = node.name;
      const parent = node.node.parent;
      const resolvedLink = parent && ["Link", "Image"].includes(parent.name) && parent.getChild("URL");
      if (name === "Link" && node.node.getChild("URL")) {
        const marks = node.node.getChildren("LinkMark");
        if (marks.length >= 2) {
          hide(node.from, marks[0].to);
          // The entire destination/title suffix is syntax, including separating whitespace.
          hide(marks[1].from, node.to);
        }
      }
      if (
        ["EmphasisMark", "CodeMark", "StrikethroughMark"].includes(name) ||
        (name === "LinkMark" && (resolvedLink || !["Link", "Image"].includes(parent?.name ?? ""))) ||
        ((name === "URL" || name === "LinkTitle") && resolvedLink)
      ) {
        hide(node.from, node.to);
      } else if (name === "Escape") {
        hide(node.from, node.to);
        replacements.set(node.from, { text: source.slice(node.from + 1, node.to), from: node.from, to: node.to });
      } else if (name === "Entity") {
        const decoder = document.createElement("span");
        decoder.innerHTML = source.slice(node.from, node.to);
        hide(node.from, node.to);
        replacements.set(node.from, { text: decoder.textContent ?? "", from: node.from, to: node.to });
      } else if (name === "HardBreak") {
        // Markdown's two spaces or backslash disappear before a hard line break.
        hide(node.from, source[node.to - 1] === "\n" ? node.to - 1 : node.to);
      } else if (name === "InlineCode") {
        const marks = node.node.getChildren("CodeMark");
        const from = marks[0]?.to ?? node.from;
        const to = marks[marks.length - 1]?.from ?? node.to;
        const content = source.slice(from, to).replaceAll("\n", " ");
        if (content.startsWith(" ") && content.endsWith(" ") && /\S/.test(content)) {
          hide(from, from + 1);
          hide(to - 1, to);
        }
        for (let index = from; index < to; index += 1) {
          if (source[index] === "\n") replacements.set(index, { text: " ", from: index, to: index + 1 });
        }
      }
      return true;
    },
  });
  const units: SourceUnit[] = [];
  for (let index = 0; index < source.length; index += 1) {
    const replacement = replacements.get(index);
    if (replacement) {
      // DOM text and editor offsets both count UTF-16 code units.
      for (let part = 0; part < replacement.text.length; part += 1) {
        units.push({ text: replacement.text[part], from: replacement.from, to: replacement.to });
      }
    } else if (!hidden[index]) {
      units.push({ text: source[index], from: index, to: index + 1 });
    }
  }
  return units;
}

function literalPreview(source: string, document: Document) {
  const span = document.createElement("span");
  span.textContent = source;
  setRange(span, 0, source.length);
  span.setAttribute(sourceOffsets, Array.from({ length: source.length + 1 }, (_, index) => index).join(","));
  span.setAttribute("data-tbl-source-fallback", "true");
  return span.outerHTML;
}

/** Annotate rendered text with decoded Markdown offsets before it enters the live DOM. */
export function annotateTableCellMarkdown(source: string, html: string) {
  if (typeof document === "undefined" || plainSource(source)) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  const atomics = [...template.content.querySelectorAll(atomicSource)].flatMap((element) => {
    const range = rangeOf(element);
    return range ? [range] : [];
  });
  const units = visibleSourceUnits(source, atomics, document);
  const visible = units.map((unit) => unit.text).join("");
  let cursor = 0;
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    if (!text.data || text.parentElement?.closest(atomicSource)) continue;
    const from = cursor;
    // A renderer/parser disagreement must not silently bind a later repeated label.
    if (!visible.startsWith(text.data, cursor)) return literalPreview(source, document);
    const mapped = units.slice(from, from + text.length);
    if (!mapped.length) continue;
    const offsets = [mapped[0].from, ...mapped.map((unit) => unit.to)];
    const span = document.createElement("span");
    setRange(span, offsets[0], offsets[offsets.length - 1]);
    span.setAttribute(sourceOffsets, offsets.join(","));
    text.replaceWith(span);
    span.appendChild(text);
    cursor = from + text.length;
  }
  return cursor === visible.length ? template.innerHTML : literalPreview(source, document);
}

/** Compatibility decoder. Callers with a custom cell codec supply its exact boundary map. */
function decodeLegacySource(serialized: string): TableCellDecodedSource {
  let source = "";
  const offsets = [0];
  for (let index = 0; index < serialized.length;) {
    const length = serialized.startsWith("<br>", index) ? 4 : serialized.startsWith("\\|", index) ? 2 : 1;
    source += length === 4 ? "\n" : length === 2 ? "|" : serialized[index];
    index += length;
    offsets.push(index);
  }
  return { source, offsets };
}

function edgePosition(node: Node, end: boolean): number | null {
  if (node instanceof Element) {
    const range = rangeOf(node);
    if (range) return end ? range.to : range.from;
  }
  const children = [...node.childNodes];
  if (end) children.reverse();
  for (const child of children) {
    const position = edgePosition(child, end);
    if (position !== null) return position;
  }
  return null;
}

function sourcePosition(root: HTMLElement, node: Node, offset: number, length: number): number | null {
  if (node !== root && !root.contains(node)) return null;
  const element = node instanceof Element ? node : node.parentElement;
  const atomic = element?.closest(atomicSource);
  if (atomic && root.contains(atomic)) {
    const range = rangeOf(atomic);
    if (!range) return null;
    const before = root.ownerDocument.createRange();
    before.selectNodeContents(atomic);
    before.setEnd(node, offset);
    const total = atomic.textContent?.length ?? 0;
    const atEnd = total ? before.toString().length >= total / 2 : offset > 0;
    return atEnd ? range.to : range.from;
  }
  if (node.nodeType === Node.TEXT_NODE) {
    if (!node.textContent && node.parentNode) {
      return sourcePosition(root, node.parentNode, [...node.parentNode.childNodes].indexOf(node as ChildNode), length);
    }
    const mapped = element?.getAttribute(sourceOffsets)?.split(",").map(Number);
    return mapped && offset < mapped.length ? mapped[offset] : null;
  }
  if (node === root && offset === root.childNodes.length) return length;
  if (node === root && offset === 0) return 0;
  for (const after of [...node.childNodes].slice(offset)) {
    const position = edgePosition(after, false);
    if (position !== null) return position;
  }
  if (node === root) return length;
  for (const before of [...node.childNodes].slice(0, offset).reverse()) {
    const position = edgePosition(before, true);
    if (position !== null) return position;
  }
  return edgePosition(node, false);
}

/** Translate both native selection endpoints to the package's serialized cell offsets. */
export function resolveTableCellSelection(
  serialized: string,
  root: HTMLElement,
  selection: Selection,
  decode: TableCellDecoder = decodeLegacySource,
): { anchor: number; head: number } | null {
  if (!selection.anchorNode || !selection.focusNode) return null;
  const decoded = decode(serialized);
  if (plainSource(decoded.source) && root.textContent === decoded.source) {
    const position = (node: Node, offset: number) => {
      if (node !== root && !root.contains(node)) return null;
      const range = root.ownerDocument.createRange();
      range.selectNodeContents(root);
      range.setEnd(node, offset);
      return decoded.offsets[range.toString().length] ?? null;
    };
    const anchor = position(selection.anchorNode, selection.anchorOffset);
    const head = position(selection.focusNode, selection.focusOffset);
    return anchor === null || head === null ? null : { anchor, head };
  }
  const anchor = sourcePosition(root, selection.anchorNode, selection.anchorOffset, decoded.source.length);
  const head = sourcePosition(root, selection.focusNode, selection.focusOffset, decoded.source.length);
  if (anchor === null || head === null) return null;
  const serializedAnchor = decoded.offsets[anchor];
  const serializedHead = decoded.offsets[head];
  return serializedAnchor === undefined || serializedHead === undefined
    ? null
    : { anchor: serializedAnchor, head: serializedHead };
}
