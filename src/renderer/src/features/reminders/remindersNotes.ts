import { parseFrontmatter } from "@shared/frontmatter";

const notesEnvelope = (source: string) => {
  const frontmatter = parseFrontmatter(source);
  if (frontmatter.kind !== "valid") throw new Error("Repair the task’s metadata before syncing its notes.");
  return frontmatter.envelope;
};

export const readReminderNotes = (source: string): string => source.slice(notesEnvelope(source).range.to);

/** Keep authored task metadata out of Apple notes, including when the body starts with YAML fences. */
export const setReminderNotes = (source: string, notes: string): string => {
  const envelope = notesEnvelope(source);
  let prefix = source.slice(0, envelope.range.to);
  if (notes && !/[\r\n]$/u.test(prefix)) prefix += envelope.newline;
  return prefix + notes;
};
