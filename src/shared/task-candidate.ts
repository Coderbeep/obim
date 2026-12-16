import { getFrontmatterProperty, type FrontmatterResult } from "./frontmatter";
import { TASK_NOTE_FIELD_KEYS, TASK_NOTE_TYPE } from "./note-type-templates";

const RAW_INVALID_TASK_PATTERN = new RegExp(
  `^${TASK_NOTE_FIELD_KEYS.type}:[ \\t]+(?:${TASK_NOTE_TYPE}|"${TASK_NOTE_TYPE}"|'${TASK_NOTE_TYPE}')[ \\t]*(?:#.*)?$`,
  "m",
);

/** Discovery includes recoverable task notes. It does not authorize metadata edits. */
export function isTaskCandidate(source: string, parsed: FrontmatterResult): boolean {
  if (parsed.kind === "invalid" && parsed.envelope) {
    const { from, to } = parsed.envelope.bodyRange;
    return RAW_INVALID_TASK_PATTERN.test(source.slice(from, to));
  }
  const type = getFrontmatterProperty(parsed, TASK_NOTE_FIELD_KEYS.type)?.value;
  return type?.kind === "string" && type.value === TASK_NOTE_TYPE;
}
