import { describe, expect, it } from "vitest";

import { DEFAULT_NOTE_PDF_EXPORT_OPTIONS, normalizeNotePdfExportOptions } from "../src/shared/note-pdf-export";
import { notePdfBodySource, renderNotePdfMarkdown } from "../src/renderer/src/features/files/notePdfMarkdown";

describe("note PDF export options", () => {
  it("normalizes persisted layout preferences to safe print bounds", () => {
    expect(
      normalizeNotePdfExportOptions({
        pageSize: "letter",
        orientation: "landscape",
        columns: 3,
        columnGapMm: 99,
        marginMm: 1,
        scalePercent: 175,
        theme: "dark",
        includeTitle: false,
      }),
    ).toEqual({
      pageSize: "letter",
      orientation: "landscape",
      columns: 3,
      columnGapMm: 30,
      marginMm: 5,
      scalePercent: 150,
      theme: "dark",
      includeTitle: false,
    });
    expect(normalizeNotePdfExportOptions(null)).toEqual(DEFAULT_NOTE_PDF_EXPORT_OPTIONS);
  });

  it("migrates the previous font-size preference to an equivalent document scale", () => {
    expect(normalizeNotePdfExportOptions({ fontSizePx: 10 }).scalePercent).toBeCloseTo(71.43, 1);
    expect(normalizeNotePdfExportOptions({ fontSizePx: 14 }).scalePercent).toBe(100);
  });
});

describe("note PDF Markdown rendering", () => {
  it("omits frontmatter and renders styled note features", () => {
    const source = `---\ntags: [export]\n---\n# Heading\n\n> [!info]\n> Useful note.\n\n- [x] Done\n\n$$\nx^2 + y^2\n$$\n\n![Plot](attachments/plot.png)`;
    const html = renderNotePdfMarkdown(source);

    expect(notePdfBodySource(source)).toMatch(/^# Heading/u);
    expect(html).not.toContain("tags:");
    expect(html).toContain("note-pdf-callout-info");
    expect(html).toContain("note-pdf-checkbox is-checked");
    expect(html).toContain("note-pdf-math-block");
    expect(html).toContain('class="katex"');
    expect(html).toContain('src="media:///attachments/plot.png"');
  });

  it("keeps raw HTML escaped", () => {
    expect(renderNotePdfMarkdown("<script>alert(1)</script>")).not.toContain("<script>");
  });

  it("renders readable PDF wiki aliases as links with literal Unicode, spaces and percent filenames", () => {
    const html = renderNotePdfMarkdown(
      "[[Papers/Żółć 100% Paper.pdf#page=4&annotation=123R|My Paper, p. 4]]\n\n[[Papers/My%20Paper.pdf#page=2&selection=0,0,0,4|Literal percent]]",
    );
    expect(html).toContain(
      '<a href="Papers/%C5%BB%C3%B3%C5%82%C4%87%20100%25%20Paper.pdf#page=4&amp;annotation=123R">My Paper, p. 4</a>',
    );
    expect(html).toContain('<a href="Papers/My%2520Paper.pdf#page=2&amp;selection=0,0,0,4">Literal percent</a>');
  });

  it("escapes PDF wiki alias markup without formatting the displayed filename", () => {
    const wiki = "[[My Paper.pdf#page=1&annotation=12R|*Literal* & <tag>]]";
    const html = renderNotePdfMarkdown(wiki);
    expect(html).toContain('<a href="My%20Paper.pdf#page=1&amp;annotation=12R">*Literal* &amp; &lt;tag&gt;</a>');
    expect(html).not.toContain("<em>");
  });

  it("keeps entity, math and strikethrough syntax literal inside PDF wiki aliases", () => {
    const html = renderNotePdfMarkdown("[[My Paper.pdf#page=1&annotation=12R|&copy; $x$ ~~text~~]]");
    expect(html).toContain('<a href="My%20Paper.pdf#page=1&amp;annotation=12R">&amp;copy; $x$ ~~text~~</a>');
    expect(html).not.toContain("katex");
    expect(html).not.toContain("<s>");
    expect(html).not.toContain("©");
  });

  it("leaves PDF wiki references in code and images and ordinary note wikis unchanged", () => {
    const wiki = "[[My Paper.pdf#page=1&annotation=12R|Paper alias]]";
    const html = renderNotePdfMarkdown(
      [`\`${wiki}\``, "```md", wiki, "```", `!${wiki}`, `\\${wiki}`, "[[Ordinary note|Note alias]]"].join("\n\n"),
    );
    expect(html).not.toContain("<a ");
    expect(html).toContain("[[Ordinary note|Note alias]]");
    expect(html).toContain("<code>");
  });

  it("preserves unordered and ordered lists for styled PDF markers", () => {
    const html = renderNotePdfMarkdown("- First\n- Second\n\n1. One\n2. Two");

    expect(html).toContain("<ul>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<li>First</li>");
    expect(html).toContain("<li>One</li>");
  });

  it("renders parenthesized LaTeX used inside Markdown tables", () => {
    const html = renderNotePdfMarkdown("| Estimate |\n| --- |\n| \\(3.04 \\cdot 10^{62}\\) |");
    expect(html).toContain("note-pdf-math-inline");
    expect(html).toContain("⋅");
  });
});
