import { IconDiffAdd, IconDiffDeleted, IconFileCode } from "@pierre/icons";
import { MultiFileDiff, type MultiFileDiffProps } from "@pierre/diffs/react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";

export default function MarkdownConflictDiff({
  path,
  editorText,
  diskText,
}: {
  path: string;
  editorText: string;
  diskText: string;
}) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.classList.contains("dark")));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  const oldFile = useMemo(() => ({ name: path, contents: editorText, lang: "markdown" }), [path, editorText]);
  const newFile = useMemo(() => ({ name: path, contents: diskText, lang: "markdown" }), [path, diskText]);
  const options = useMemo<NonNullable<MultiFileDiffProps<undefined, undefined>["options"]>>(
    () => ({
      theme: { dark: "pierre-dark", light: "pierre-light" },
      themeType: dark ? "dark" : "light",
      preferredHighlighter: "shiki-js",
      diffStyle: "unified",
      overflow: "wrap",
      lineDiffType: "word-alt",
      diffIndicators: "classic",
      disableFileHeader: true,
      expandUnchanged: true,
      unsafeCSS:
        "[data-column-number], [data-gutter-buffer] { padding-inline: .75ch .25ch; } [data-indicators=classic] [data-line] { padding-inline-start: 1.25ch; }",
    }),
    [dark],
  );

  return (
    <section
      aria-label="Markdown source comparison"
      className="overflow-hidden rounded-lg border border-[var(--border-default)]"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 text-ui-meta">
        <h3 className="inline-flex items-center gap-1.5 rounded-md bg-[var(--status-danger-background)] px-2 py-1 font-semibold text-[var(--status-danger)]">
          <IconDiffDeleted size={14} aria-hidden="true" /> Your edits
        </h3>
        <h3 className="inline-flex items-center gap-1.5 rounded-md bg-[var(--status-success-background)] px-2 py-1 font-semibold text-[var(--status-success)]">
          <IconDiffAdd size={14} aria-hidden="true" /> Version on disk
        </h3>
        <span className="ml-auto inline-flex items-center gap-1.5 text-muted-foreground">
          <IconFileCode size={14} aria-hidden="true" /> Markdown
        </span>
      </div>
      <MultiFileDiff
        oldFile={oldFile}
        newFile={newFile}
        options={options}
        style={
          {
            "--diffs-font-family": "var(--font-mono)",
            "--diffs-font-size": "13px",
            "--diffs-line-height": "1.6",
            "--diffs-min-number-column-width": "1ch",
          } as CSSProperties
        }
      />
    </section>
  );
}
