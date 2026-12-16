import { decodePdfWorkspaceUriPath, pdfWikiDestination } from "@obim/editor/shared/pdf-reference";
import type { MarkdownSourceLink } from "./markdown-link-source";

export * from "@obim/editor/shared/pdf-reference";

/** Keep the original wiki wrapper and alias unless the new filename requires a Markdown link. */
export function planPdfWikiLinkEdit(link: MarkdownSourceLink, destination: string) {
  const hash = destination.lastIndexOf("#");
  const path = decodePdfWorkspaceUriPath(hash < 0 ? destination : destination.slice(0, hash));
  const target = path === null ? null : path + (hash < 0 ? "" : destination.slice(hash));
  if (target && pdfWikiDestination(target)) return { ...link.destinationSpan, text: target };

  const label = link.label.replace(/[\\`*_{}[\]()#+\-.!<>|&$~]/g, "\\$&");
  return { from: link.from, to: link.to, text: `[${label}](${destination})` };
}
