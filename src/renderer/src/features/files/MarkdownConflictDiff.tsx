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
    }),
    [dark],
  );

  return (
    <section aria-label="Markdown source comparison" className="min-h-[18rem] border border-[var(--border-default)]">
      <div className="flex flex-wrap gap-x-6 gap-y-1 border-b border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 text-ui-control font-semibold">
        <h3>− Your edits</h3>
        <h3>+ Version on disk</h3>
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
          } as CSSProperties
        }
      />
    </section>
  );
}
