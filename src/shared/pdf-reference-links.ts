import { markdownPdfSourceLinks } from "@obim/editor/shared/pdf-reference-links";
import { getHeadingTargets } from "./markdown-heading-targets";
export * from "@obim/editor/shared/pdf-reference-links";

/** Offsets use CodeMirror's LF coordinates, including for files stored with CRLF. */
export function pdfCitationOccurrences(markdown: string) {
  const source = markdown.replace(/\r\n?/g, "\n");
  const links = markdownPdfSourceLinks(source);
  if (!links.length) return [];
  const headings = getHeadingTargets(source);
  let section = -1;
  return links.map(({ targetBasename, destination, label, line, from, to }) => {
    while (headings[section + 1]?.line <= line) section++;
    const before = source.slice(Math.max(0, from - 90), from).split("\n");
    const after = source
      .slice(to, to + 90)
      .split("\n")[0]
      .trim();
    const previous =
      before
        .pop()
        ?.replace(/^\s*> ?/, "")
        .trim() ||
      before
        .pop()
        ?.replace(/^\s*> ?/, "")
        .trim();
    const excerpt = [previous, label.trim(), after].filter(Boolean).join(" ").slice(0, 160);
    return {
      targetBasename,
      destination,
      label: label.trim(),
      line,
      occurrence: { from, to, heading: headings[section]?.text ?? "", excerpt },
    };
  });
}
