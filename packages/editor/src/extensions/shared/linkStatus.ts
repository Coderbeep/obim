import { decodePdfWorkspaceUriPath, parsePdfDestination } from "../../shared/pdf-reference.js";

export function pdfReferenceTitle(destination: string) {
  const ref = parsePdfDestination(destination);
  if (!ref || ref.invalidAnnotation || ref.invalidSelection) return;
  const kind = ref.annotationId ? " · Saved highlight" : ref.selection ? " · Cited passage" : "";
  return `${decodePdfWorkspaceUriPath(ref.path)} · Page ${ref.page}${kind}`;
}

export type WorkspaceLinkStatus =
  { status: "resolved" } | { status: "missing" } | { status: "ambiguous"; matches: number; target: string };

export interface LinkStatusPort {
  resolve(destination: string, syntax: "markdown" | "wiki"): WorkspaceLinkStatus;
  subscribe(listener: () => void): () => void;
}

export function linkStatusPresentation(status?: WorkspaceLinkStatus) {
  if (status?.status === "missing") return { className: "cm-link-missing", title: "Note not found" };
  if (status?.status === "ambiguous")
    return {
      className: "cm-link-ambiguous",
      title: `${status.matches} ${/\.pdf(?:#|$)/i.test(status.target) ? "PDFs" : "notes"} match “${status.target}”`,
    };
  return { className: "", title: "" };
}
