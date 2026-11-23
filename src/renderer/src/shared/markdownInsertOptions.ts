import type { MarkdownInsertId } from "@obim/editor/markdownInsert";
export type { MarkdownInsertId } from "@obim/editor/markdownInsert";

export const MARKDOWN_INSERT_OPTIONS = [
  ...([1, 2, 3, 4, 5, 6] as const).map((level) => ({
    id: `heading-${level}` as const,
    label: `Insert Heading ${level}`,
    description: `Make the current line or selected lines a level ${level} heading`,
    keywords: ["heading", "title", `h${level}`],
  })),
  {
    id: "table",
    label: "Insert Table",
    description: "Add a table with two columns and two rows",
    keywords: ["grid", "columns", "rows"],
  },
  {
    id: "image",
    label: "Insert Image",
    description: "Add an image and enter its path or URL",
    keywords: ["picture", "photo", "media"],
  },
  {
    id: "link",
    label: "Insert Link",
    description: "Add a link and enter its destination",
    keywords: ["url", "hyperlink"],
  },
  {
    id: "bullet-list",
    label: "Insert Bullet List",
    description: "Turn the current line or selected lines into a bullet list",
    keywords: ["unordered", "list"],
  },
  {
    id: "numbered-list",
    label: "Insert Numbered List",
    description: "Turn the current line or selected lines into a numbered list",
    keywords: ["ordered", "list"],
  },
  {
    id: "task-list",
    label: "Insert Task List",
    description: "Add checkboxes to the current line or selected lines",
    keywords: ["checkbox", "todo", "checklist"],
  },
  {
    id: "quote",
    label: "Insert Quote",
    description: "Quote the current line or selected lines",
    keywords: ["blockquote", "citation"],
  },
  {
    id: "code-block",
    label: "Insert Code Block",
    description: "Add a fenced code block around the selection",
    keywords: ["snippet", "fence", "preformatted"],
  },
  {
    id: "divider",
    label: "Insert Divider",
    description: "Add a horizontal rule after the current line",
    keywords: ["horizontal rule", "separator", "line"],
  },
] as const satisfies readonly {
  id: MarkdownInsertId;
  label: string;
  description: string;
  keywords: readonly string[];
}[];
