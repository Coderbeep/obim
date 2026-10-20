import { parser, GFM } from "@lezer/markdown";
import type { SyntaxNode } from "@lezer/common";
import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: false, linkify: false });
const syntax = parser.configure(GFM);
export interface SourceSpan {
  from: number;
  to: number;
}
export interface MarkdownLinkDefinition extends SourceSpan {
  name: string;
  key: string;
  labelSpan: SourceSpan;
  destinationSpan: SourceSpan;
  destination: string;
}
export interface MarkdownSourceLink extends SourceSpan {
  line: number;
  label: string;
  image: boolean;
  destination: string;
  destinationSpan: SourceSpan;
  definition?: MarkdownLinkDefinition;
  referenceSpan?: SourceSpan;
}
const children = (node: SyntaxNode) => {
  const result: SyntaxNode[] = [];
  for (let child = node.firstChild; child; child = child.nextSibling) result.push(child);
  return result;
};
export const decodeMarkdownDestination = (value: string) => markdown.utils.unescapeAll(value);
const decode = decodeMarkdownDestination;
const referenceKey = (value: string) => markdown.utils.normalizeReference(decode(value));
const destinationInfo = (source: string, span: SourceSpan) => {
  const raw = source.slice(span.from, span.to);
  const angled = raw.startsWith("<") && raw.endsWith(">");
  const destinationSpan = { from: span.from + Number(angled), to: span.to - Number(angled) };
  return { destinationSpan, destination: decode(source.slice(destinationSpan.from, destinationSpan.to)) };
};

/** A source-bound projection. Definition consumers include images even though annotations exclude them. */
export const markdownSourceLinks = (source: string) => {
  const definitions = new Map<string, MarkdownLinkDefinition>();
  const nodes: SyntaxNode[] = [];
  const frontmatter = /^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(source);
  syntax.parse(source).iterate({
    enter(node) {
      if (frontmatter && node.from < frontmatter[0].length && node.name !== "Document") return false;
      if (
        ["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "HTMLTag", "Comment", "CommentBlock"].includes(node.name)
      )
        return false;
      if (node.name === "LinkReference") {
        const parts = children(node.node);
        const label = parts.find((part) => part.name === "LinkLabel");
        const url = parts.find((part) => part.name === "URL");
        if (label && url) {
          const name = source.slice(label.from + 1, label.to - 1);
          const key = referenceKey(name);
          if (!definitions.has(key))
            definitions.set(key, {
              from: node.from,
              to: node.to,
              name,
              key,
              labelSpan: { from: label.from + 1, to: label.to - 1 },
              ...destinationInfo(source, url),
            });
        }
        return false;
      }
      if (node.name === "Link" || node.name === "Image") {
        nodes.push(node.node);
        // A link label may contain an image using a shared definition. Its
        // consumer must remain visible to safe definition edits. Image alt
        // syntax itself does not introduce additional clickable text links.
        return node.name === "Image" ? false : undefined;
      }
      return undefined;
    },
  });
  const lineStarts = [0];
  for (let index = 0; index < source.length; index++) if (source[index] === "\n") lineStarts.push(index + 1);
  const lineAt = (position: number) => {
    let left = 0,
      right = lineStarts.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (lineStarts[mid] <= position) left = mid + 1;
      else right = mid;
    }
    return left;
  };
  const links: MarkdownSourceLink[] = [];
  for (const node of nodes) {
    const parts = children(node);
    const marks = parts.filter((part) => part.name === "LinkMark");
    if (marks.length < 2) continue;
    const labelSource = source.slice(marks[0].to, marks[1].from);
    const label = markdown
      .parseInline(labelSource, {})
      .flatMap((token) => token.children ?? [])
      .filter((token) => token.type === "text" || token.type === "code_inline")
      .map((token) => token.content)
      .join("");
    const url = parts.find((part) => part.name === "URL");
    const reference = parts.find((part) => part.name === "LinkLabel");
    const definition = url
      ? undefined
      : definitions.get(
          referenceKey(
            reference && reference.to > reference.from + 2
              ? source.slice(reference.from + 1, reference.to - 1)
              : labelSource,
          ),
        );
    if (!url && !definition) continue;
    links.push({
      from: node.from,
      to: node.to,
      line: lineAt(node.from),
      label,
      image: node.name === "Image",
      ...(url
        ? destinationInfo(source, url)
        : { destination: definition!.destination, destinationSpan: definition!.destinationSpan }),
      ...(definition
        ? {
            definition,
            referenceSpan: reference ? { from: reference.from, to: reference.to } : { from: node.to, to: node.to },
          }
        : {}),
    });
  }
  return { links, definitions };
};

/** Changes only the raw color parameter, preserving path spelling, escaping and other parameters. */
export const colorMarkdownPdfDestination = (raw: string, color: string) => {
  const hash = raw.lastIndexOf("#");
  if (hash < 0) return raw;
  const fragment = raw.slice(hash + 1);
  const separators = [...fragment.matchAll(/&amp;|\\&|&/g)];
  const tokens = [{ separator: "", text: fragment.slice(0, separators[0]?.index ?? fragment.length) }];
  separators.forEach((match, index) =>
    tokens.push({
      separator: match[0],
      text: fragment.slice(match.index + match[0].length, separators[index + 1]?.index ?? fragment.length),
    }),
  );
  const keep = tokens.filter((token) => {
    try {
      return decodeURIComponent(decode(token.text).split("=")[0]) !== "color";
    } catch {
      return true;
    }
  });
  const separator = separators[0]?.[0] ?? "&";
  const next = keep.map((token, index) => `${index ? token.separator || separator : ""}${token.text}`).join("");
  return `${raw.slice(0, hash + 1)}${next}${color === "yellow" ? "" : `${separator}color=${color}`}`;
};

/** Produces one safe edit batch; image consumers retain their original shared definition. */
export const rewriteMarkdownSourceLinkDestinations = (
  source: string,
  projection: ReturnType<typeof markdownSourceLinks>,
  selected: readonly MarkdownSourceLink[],
  rewrite: (raw: string) => string,
) => {
  const edits = new Map<string, SourceSpan & { text: string }>();
  const selectedSet = new Set(selected);
  const consumersByDefinition = new Map<MarkdownLinkDefinition, MarkdownSourceLink[]>();
  for (const consumer of projection.links)
    if (consumer.definition) {
      const consumers = consumersByDefinition.get(consumer.definition) ?? [];
      consumers.push(consumer);
      consumersByDefinition.set(consumer.definition, consumers);
    }
  const add = (span: SourceSpan, text: string) => edits.set(`${span.from}:${span.to}`, { ...span, text });
  const handled = new Set<MarkdownLinkDefinition>();
  const used = new Set(projection.definitions.keys());
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  for (const link of selected) {
    const definition = link.definition;
    const raw = source.slice(link.destinationSpan.from, link.destinationSpan.to);
    const next = rewrite(raw);
    if (raw === next) continue;
    if (!definition) {
      add(link.destinationSpan, next);
      continue;
    }
    if (handled.has(definition)) continue;
    handled.add(definition);
    const consumers = consumersByDefinition.get(definition) ?? [];
    if (consumers.every((consumer) => selectedSet.has(consumer) && !consumer.image)) {
      add(definition.destinationSpan, next);
      continue;
    }
    let number = 1;
    let name = `${definition.name}-annotation`;
    while (used.has(referenceKey(name))) name = `${definition.name}-annotation-${++number}`;
    used.add(referenceKey(name));
    const localEdits = [
      { ...definition.destinationSpan, text: next },
      { ...definition.labelSpan, text: name },
    ].sort((a, b) => b.from - a.from);
    let clone = source.slice(definition.from, definition.to);
    for (const edit of localEdits)
      clone = clone.slice(0, edit.from - definition.from) + edit.text + clone.slice(edit.to - definition.from);
    add({ from: definition.to, to: definition.to }, `${newline}${clone}`);
    for (const consumer of consumers)
      if (selectedSet.has(consumer) && !consumer.image && consumer.referenceSpan)
        add(consumer.referenceSpan, `[${name}]`);
  }
  return [...edits.values()]
    .sort((a, b) => b.from - a.from)
    .reduce((text, edit) => text.slice(0, edit.from) + edit.text + text.slice(edit.to), source);
};

export const recolorMarkdownSourceLinks = (
  source: string,
  projection: ReturnType<typeof markdownSourceLinks>,
  selected: readonly MarkdownSourceLink[],
  color: string,
) =>
  rewriteMarkdownSourceLinkDestinations(source, projection, selected, (raw) => colorMarkdownPdfDestination(raw, color));
