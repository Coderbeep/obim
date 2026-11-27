import { markdownSourceLinks } from "./markdown-link-source.js";
import { parsePdfDestination } from "./pdf-reference.js";

export interface MarkdownPdfReferenceLink {
  targetBasename: string;
  destination: string;
  label: string;
  line: number;
}
/** Candidate aliases broaden discovery; only workspace resolution establishes the target. */
export const pdfReferenceTargetBasenames = (destination: string): string[] => {
  const parsed = parsePdfDestination(destination);
  if (!parsed) return [];
  const paths = [parsed.path];
  try {
    paths.push(decodeURIComponent(parsed.path));
  } catch {
    /* Legacy literal percent signs. */
  }
  return [
    ...new Set(
      paths
        .map((path) => path.replace(/\\/g, "/").split("/").at(-1) ?? "")
        .filter((basename) => /\.pdf$/i.test(basename))
        .map((basename) => basename.toLocaleLowerCase()),
    ),
  ];
};
export const pdfReferenceTargetBasename = (destination: string): string | null =>
  pdfReferenceTargetBasenames(destination).at(-1) ?? null;

export const markdownPdfSourceLinks = (source: string) =>
  markdownSourceLinks(source).links.flatMap((link) => {
    const targetBasename = !link.image && pdfReferenceTargetBasename(link.destination);
    return targetBasename ? [{ ...link, targetBasename }] : [];
  });

export const markdownPdfReferenceLinks = (source: string): MarkdownPdfReferenceLink[] =>
  markdownPdfSourceLinks(source).map(({ targetBasename, destination, label, line }) => ({
    targetBasename,
    destination,
    label: label.trim(),
    line,
  }));
