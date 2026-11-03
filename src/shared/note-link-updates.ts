import {
  isPdfReferenceDestination,
  isPdfWorkspaceDestination,
  resolvePdfWorkspaceDestination,
} from "./pdf-workspace-destination";
import { decodePdfWorkspaceUriPath, pdfWikiDestination, pdfWorkspaceDestination } from "./pdf-reference";
import { markdownSourceLinks, type MarkdownSourceLink } from "./markdown-link-source";
import MarkdownIt from "markdown-it";
const markdown = new MarkdownIt();
import { parser } from "@lezer/markdown";

const stem = (value: string) =>
  value
    .split("/")
    .at(-1)!
    .replace(/\.(?:md|markdown)$/i, "");
const normalize = (value: string) => {
  const segments: string[] = [];
  for (const part of value.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!segments.length) return null;
      segments.pop();
    } else segments.push(part);
  }
  return segments.join("/");
};
const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};
const directory = (value: string) => value.slice(0, Math.max(0, value.lastIndexOf("/")));
const relative = (source: string, target: string) => {
  const from = directory(source).split("/").filter(Boolean);
  const to = target.split("/");
  while (from.length && to.length && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  return [...from.map(() => ".."), ...to].join("/");
};

export interface AmbiguousMovedPdfLink {
  destination: string;
  candidates: string[];
}

export interface NoteLinkMove {
  beforePaths: string[];
  afterPaths: string[];
  sourceBefore: string;
  sourceAfter: string;
  workspaceRoot?: string;
  /** Postcommit drafts retain ambiguous text for an explicit user choice. Main preflight remains strict. */
  onAmbiguousPdf?: (link: AmbiguousMovedPdfLink) => void;
  skipPdfDestinations?: ReadonlySet<string>;
  /** A new URL may have been authored against provisional explorer paths. */
  pdfContext?: (
    destination: string,
  ) => Pick<NoteLinkMove, "beforePaths" | "afterPaths" | "sourceBefore" | "sourceAfter"> | undefined;
}

/** Updates known note and PDF destinations; code and ambiguous wiki targets stay literal. */
export const rewriteNoteLinks = (content: string, move: NoteLinkMove): string =>
  rewriteNoteLinksWithCount(content, move).content;

export const rewriteNoteLinksWithCount = (content: string, move: NoteLinkMove) => {
  const remap = new Map(move.beforePaths.map((value, index) => [value, move.afterPaths[index]]));
  const notesBefore = move.beforePaths.filter((value) => /\.(md|markdown)$/i.test(value));
  const notesAfter = move.afterPaths.filter((value) => /\.(md|markdown)$/i.test(value));
  const edits: { from: number; to: number; text: string }[] = [];
  const blocked: { from: number; to: number }[] = [];
  const urls: { from: number; to: number; wiki?: MarkdownSourceLink }[] = [];
  const wikiLinks = markdownSourceLinks(content).links.filter((link) => link.syntax === "wiki");
  parser.parse(content).iterate({
    enter(node) {
      if (
        ["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "HTMLTag", "Comment", "CommentBlock"].includes(node.name)
      ) {
        blocked.push({ from: node.from, to: node.to });
        return false;
      }
      if (node.name === "URL") urls.push({ from: node.from, to: node.to });
      return undefined;
    },
  });
  const frontmatter = /^(?:\uFEFF)?---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(content);
  if (frontmatter) blocked.push({ from: 0, to: frontmatter[0].length });
  const isBlocked = (from: number, to: number) => blocked.some((range) => from < range.to && to > range.from);
  const splitFragment = (target: string) => {
    const index = target.indexOf("#");
    return index < 0 ? [target, ""] : [target.slice(0, index), target.slice(index)];
  };
  for (const link of wikiLinks) urls.push({ ...link.destinationSpan, wiki: link });

  for (const match of content.matchAll(/(?<!!)\[\[([^\]\r\n]+)\]\]/g)) {
    const start = match.index;
    if (isBlocked(start, start + match[0].length) || (start > 0 && content[start - 1] === "\\")) continue;
    const raw = match[1].split("|")[0];
    if (isPdfReferenceDestination(raw.trim())) continue;
    const [target, fragment] = splitFragment(raw.trim());
    if (!target) continue;
    let resolved: string | undefined;
    for (const value of [target, decode(target)]) {
      const withoutExtension = value.replace(/\.(?:md|markdown)$/i, "");
      const matches = withoutExtension.includes("/")
        ? notesBefore.filter((p) => p.replace(/\.(?:md|markdown)$/i, "") === normalize(withoutExtension))
        : notesBefore.filter((p) => stem(p).toLowerCase() === withoutExtension.toLowerCase());
      if (matches.length === 1) {
        resolved = matches[0];
        break;
      }
      if (matches.length > 1) break;
    }
    if (!resolved) continue;
    const next = remap.get(resolved)!;
    const unique = notesAfter.filter((p) => stem(p).toLowerCase() === stem(next).toLowerCase()).length === 1;
    if (next === resolved && (target.includes("/") || unique)) continue;
    const destination = target.includes("/") || !unique ? next.replace(/\.(?:md|markdown)$/i, "") : stem(next);
    const extension = /\.(md|markdown)$/i.exec(target)?.[0] ?? "";
    const whitespace = raw.match(/^(\s*)[\s\S]*?(\s*)$/)!;
    edits.push({
      from: start + 2,
      to: start + 2 + raw.length,
      text: `${whitespace[1]}${destination}${extension}${fragment}${whitespace[2]}`,
    });
  }

  for (const url of urls) {
    if (
      !url.wiki &&
      (isBlocked(url.from, url.to) || wikiLinks.some((link) => link.from <= url.from && url.to <= link.to))
    )
      continue;
    const raw = content.slice(url.from, url.to);
    const angled = !url.wiki && raw.startsWith("<") && raw.endsWith(">");
    const literalUrl = url.wiki?.destination ?? (angled ? raw.slice(1, -1) : raw);
    const normalizedUrl = url.wiki ? literalUrl : markdown.utils.unescapeAll(literalUrl);
    if (move.skipPdfDestinations?.has(normalizedUrl)) continue;
    const urlMove = move.pdfContext?.(normalizedUrl) ?? move;
    const urlRemap =
      urlMove === move ? remap : new Map(urlMove.beforePaths.map((value, index) => [value, urlMove.afterPaths[index]]));
    const pdf = isPdfWorkspaceDestination(normalizedUrl);
    const pdfHash = pdf ? literalUrl.lastIndexOf("#") : -1;
    const [target, originalFragment] =
      pdfHash >= 0 ? [literalUrl.slice(0, pdfHash), literalUrl.slice(pdfHash)] : splitFragment(literalUrl);
    let fragment = originalFragment;
    if (!target || (/^[a-z][a-z\d+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) || target.startsWith("//"))
      continue;
    const rooted = target.startsWith("/");
    const noteRelative = target.startsWith("./") || target.startsWith("../");
    const pdfResolution = pdf
      ? resolvePdfWorkspaceDestination(normalizedUrl, {
          paths: urlMove.beforePaths,
          sourcePath: urlMove.sourceBefore,
          workspaceRoot: move.workspaceRoot,
        })
      : null;
    if (pdfResolution?.status === "ambiguous") {
      if (
        urlMove.sourceBefore !== urlMove.sourceAfter ||
        pdfResolution.candidates.some((candidate) => urlRemap.get(candidate) !== candidate)
      ) {
        if (move.onAmbiguousPdf) {
          move.onAmbiguousPdf({ destination: normalizedUrl, candidates: pdfResolution.candidates });
          continue;
        }
        throw new Error(
          `Ambiguous PDF link in ${move.sourceBefore}: ${pdfResolution.candidates.join(" or ")}. Use an explicit PDF path before moving files.`,
        );
      }
      continue;
    }
    const candidates = [target, decode(target)].flatMap((value) => {
      const root = normalize(value);
      const local = normalize(`${directory(move.sourceBefore)}/${value}`);
      return rooted ? [root] : noteRelative ? [local] : [root, local];
    });
    const resolved = pdf
      ? pdfResolution?.status === "resolved"
        ? pdfResolution.path
        : undefined
      : candidates.find((p): p is string => p !== null && remap.has(p));
    if (!resolved) continue;
    const next = (pdf ? urlRemap : remap).get(resolved)!;
    const sourceBefore = pdf ? urlMove.sourceBefore : move.sourceBefore;
    const sourceAfter = pdf ? urlMove.sourceAfter : move.sourceAfter;
    if (next === resolved && sourceBefore === sourceAfter) continue;
    let destination =
      pdf && !rooted && !noteRelative
        ? next
        : rooted
          ? `/${next}`
          : noteRelative || resolved !== normalize(target)
            ? relative(sourceAfter, next)
            : next;
    if (target.startsWith("./") && !destination.startsWith(".")) destination = `./${destination}`;
    if (pdf || !angled)
      destination = destination
        .split("/")
        .map((part) =>
          encodeURIComponent(part).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`),
        )
        .join("/");
    if (pdf) {
      const after = resolvePdfWorkspaceDestination(markdown.utils.unescapeAll(`${destination}${fragment}`), {
        paths: urlMove.afterPaths,
        sourcePath: urlMove.sourceAfter,
        workspaceRoot: move.workspaceRoot,
      });
      if (after.status !== "resolved" || after.path !== next) {
        const canonical = pdfWorkspaceDestination(next, markdown.utils.unescapeAll(fragment));
        const hash = canonical.lastIndexOf("#");
        destination = hash < 0 ? canonical : canonical.slice(0, hash);
        const separator = fragment.includes("&amp;") ? "&amp;" : fragment.includes("\\&") ? "\\&" : "&";
        fragment = hash < 0 ? "" : canonical.slice(hash).replaceAll("&", separator);
      }
    }
    if (url.wiki) {
      const literalPath = decodePdfWorkspaceUriPath(destination);
      const wikiTarget = literalPath === null ? null : `${literalPath}${fragment}`;
      if (wikiTarget && pdfWikiDestination(wikiTarget)) edits.push({ ...url, text: wikiTarget });
      else {
        const label = url.wiki.label.replace(/[\\`*_{}[\]()#+\-.!<>|&$~]/g, "\\$&");
        edits.push({ from: url.wiki.from, to: url.wiki.to, text: `[${label}](${destination}${fragment})` });
      }
    } else edits.push({ ...url, text: angled ? `<${destination}${fragment}>` : `${destination}${fragment}` });
  }
  const changes = edits.filter((edit) => content.slice(edit.from, edit.to) !== edit.text);
  return {
    count: changes.length,
    content: changes
      .sort((a, b) => b.from - a.from)
      .reduce((text, edit) => text.slice(0, edit.from) + edit.text + text.slice(edit.to), content),
  };
};
