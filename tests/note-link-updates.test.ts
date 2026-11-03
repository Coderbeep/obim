import { describe, expect, it } from "vitest";
import { rewriteNoteLinks, type NoteLinkMove } from "../src/shared/note-link-updates";

const move: NoteLinkMove = {
  beforePaths: ["Old/Principles of Diffusion Models.md", "Notes/source.md", "Other.md"],
  afterPaths: ["New/Diffusion.md", "Notes/source.md", "Other.md"],
  sourceBefore: "Notes/source.md",
  sourceAfter: "Notes/source.md",
};
describe("automatic note link updates", () => {
  it("moves vetted wiki targets containing literal code and HTML markup without editing nested alias links", () => {
    const alias = "*Literal* <tag> `code` [other](Other.pdf#page=1&annotation=456R)";
    const source = `[[Papers/My \`draft\` <final>.pdf#page=2&annotation=123R|${alias}]]`;
    expect(
      rewriteNoteLinks(source, {
        beforePaths: ["Papers/My `draft` <final>.pdf", "Other.pdf", "source.md"],
        afterPaths: ["Archive/New `draft` <final>.pdf", "Renamed.pdf", "source.md"],
        sourceBefore: "source.md",
        sourceAfter: "source.md",
      }),
    ).toBe(`[[Archive/New \`draft\` <final>.pdf#page=2&annotation=123R|${alias}]]`);
  });

  it("preserves literal wiki alias markup when a reserved rename requires a Markdown wrapper", () => {
    const alias = "*Literal* <tag> `code` &copy; $x$ ~strike~";
    expect(
      rewriteNoteLinks(`[[Paper.pdf#page=1&annotation=123R|${alias}]]`, {
        beforePaths: ["Paper.pdf", "source.md"],
        afterPaths: ["Hash#paper.pdf", "source.md"],
        sourceBefore: "source.md",
        sourceAfter: "source.md",
      }),
    ).toBe(
      "[\\*Literal\\* \\<tag\\> \\`code\\` \\&copy; \\$x\\$ \\~strike\\~](Hash%23paper.pdf#page=1&annotation=123R)",
    );
  });

  it("does not reinterpret obsolete PDF wiki fragments as headings of a similarly named note", () => {
    const source =
      "[[Paper.pdf#page=1&comment=old-id|Obsolete]] [[Paper.pdf#page=1&color=red]] [[Paper.pdf#Heading]] [[Paper.pdf]]";
    expect(
      rewriteNoteLinks(source, {
        beforePaths: ["Paper.pdf", "Paper.pdf.md", "source.md"],
        afterPaths: ["New.pdf", "Other.md", "source.md"],
        sourceBefore: "source.md",
        sourceAfter: "source.md",
      }),
    ).toBe("[[Paper.pdf#page=1&comment=old-id|Obsolete]] [[Paper.pdf#page=1&color=red]] [[Other#Heading]] [[Other]]");
  });

  it("moves readable PDF wikilinks while keeping aliases, fragments, Unicode and literal percent identity", () => {
    const annotation = "#page=2&annotation=123R";
    const source =
      `[[  Papers/My%20Paper – 測試.pdf${annotation}  | Exact alias ]]\r\n` +
      `[[./Local paper.pdf#page=1&selection=0,0,0,4|Local]]`;
    expect(
      rewriteNoteLinks(source, {
        beforePaths: [
          "Papers/My%20Paper – 測試.pdf",
          "Papers/My Paper – 測試.pdf",
          "Notes/Local paper.pdf",
          "Notes/source.md",
        ],
        afterPaths: [
          "Archive/Final%20 – 結果.pdf",
          "Papers/My Paper – 測試.pdf",
          "Notes/Local paper.pdf",
          "Deep/Notes/source.md",
        ],
        sourceBefore: "Notes/source.md",
        sourceAfter: "Deep/Notes/source.md",
      }),
    ).toBe(
      `[[  Archive/Final%20 – 結果.pdf${annotation}  | Exact alias ]]\r\n` +
        `[[../../Notes/Local paper.pdf#page=1&selection=0,0,0,4|Local]]`,
    );
  });

  it("leaves inert wiki PDF references unchanged and falls back to Markdown for reserved renamed filenames", () => {
    const wiki = "[[Paper.pdf#page=1&annotation=123R|Passage]]";
    const inert = `---\nexample: '${wiki}'\n---\n\n\`${wiki}\`\n\n\`\`\`md\n${wiki}\n\`\`\`\n\n    ${wiki}\n\n<!-- ${wiki} -->\n\\${wiki}\n!${wiki}\n[${wiki}](https://example.com)\n\n`;
    expect(
      rewriteNoteLinks(inert + wiki, {
        beforePaths: ["Paper.pdf", "Paper.pdf.md", "source.md"],
        afterPaths: ["Archive/Hash#paper.pdf", "Other.md", "source.md"],
        sourceBefore: "source.md",
        sourceAfter: "source.md",
      }),
    ).toBe(inert + "[Passage](Archive/Hash%23paper.pdf#page=1&annotation=123R)");
  });

  it("renames short and qualified wiki destinations while retaining aliases, headings, and extensions", () => {
    expect(
      rewriteNoteLinks(
        "[[Principles of Diffusion Models]] [[Old/Principles of Diffusion Models#Training|My label]] [[Principles of Diffusion Models.md]]",
        move,
      ),
    ).toBe("[[Diffusion]] [[New/Diffusion#Training|My label]] [[Diffusion.md]]");
  });
  it("keeps unique short links unchanged after a folder move", () => {
    expect(
      rewriteNoteLinks("[[Principles of Diffusion Models]]", {
        ...move,
        afterPaths: ["New/Principles of Diffusion Models.md", "Notes/source.md", "Other.md"],
      }),
    ).toBe("[[Principles of Diffusion Models]]");
  });
  it("qualifies short links when a rename introduces a duplicate name", () => {
    const duplicated = { ...move, afterPaths: ["New/Other.md", "Notes/source.md", "Other.md"] };
    expect(rewriteNoteLinks("[[Principles of Diffusion Models]] [[Other]]", duplicated)).toBe(
      "[[New/Other]] [[Other]]",
    );
  });
  it("does not guess the target of already ambiguous short links", () => {
    expect(
      rewriteNoteLinks("[[Same]] [[A/Same]]", {
        beforePaths: ["A/Same.md", "B/Same.md"],
        afterPaths: ["A/New.md", "B/Same.md"],
        sourceBefore: "source.md",
        sourceAfter: "source.md",
      }),
    ).toBe("[[Same]] [[A/New]]");
  });
  it("preserves code, frontmatter, comments, escaped links, and unresolved links", () => {
    const text =
      "---\nexample: '[[Principles of Diffusion Models]]'\n---\n`[[Principles of Diffusion Models]]`\n\n```md\n[[Principles of Diffusion Models]]\n```\n\n    [[Principles of Diffusion Models]]\n\n<!-- [[Principles of Diffusion Models]] -->\n\\[[Principles of Diffusion Models]] [[Missing]]";
    expect(rewriteNoteLinks(text, move)).toBe(text);
  });
  it("rewrites Markdown destinations and reference definitions without changing labels or titles", () => {
    const text =
      '[Read](../Old/Principles%20of%20Diffusion%20Models.md#Training "Title")\n[Root](/Old/Principles%20of%20Diffusion%20Models.md)\n[Angle](<../Old/Principles of Diffusion Models.md>)\n\n[ref]: ../Old/Principles%20of%20Diffusion%20Models.md\n[Web](https://example.com/Other.md)';
    expect(rewriteNoteLinks(text, move)).toBe(
      '[Read](../New/Diffusion.md#Training "Title")\n[Root](/New/Diffusion.md)\n[Angle](<../New/Diffusion.md>)\n\n[ref]: ../New/Diffusion.md\n[Web](https://example.com/Other.md)',
    );
  });
  it("repairs outgoing relative note links when the source note moves", () => {
    expect(
      rewriteNoteLinks("[Other](../Other.md) [[Other]]", {
        ...move,
        sourceBefore: "Notes/source.md",
        sourceAfter: "Archive/Deep/source.md",
      }),
    ).toBe("[Other](../../Other.md) [[Other]]");
  });

  it("preserves PDF passage fragments, labels, titles, and destination encoding", () => {
    const passage = "#page=12&selection=3,2,8,10";
    const source =
      `[Passage](../Papers/Old%20Report.pdf${passage} "Original title")\n` +
      `[Root](Papers/Old%20Report.pdf${passage})\n` +
      `[Angle](<../Papers/Old%20Report.pdf${passage}>)\n\n` +
      `[clip]: ../Papers/Old%20Report.pdf${passage}\n` +
      `[Web](https://example.com/Papers/Old%20Report.pdf${passage})`;
    expect(
      rewriteNoteLinks(source, {
        beforePaths: ["Papers/Old Report.pdf", "Notes/source.md"],
        afterPaths: ["Archive/Final (1).pdf", "Notes/source.md"],
        sourceBefore: "Notes/source.md",
        sourceAfter: "Notes/source.md",
      }),
    ).toBe(
      `[Passage](../Archive/Final%20%281%29.pdf${passage} "Original title")\n` +
        `[Root](Archive/Final%20%281%29.pdf${passage})\n` +
        `[Angle](<../Archive/Final%20%281%29.pdf${passage}>)\n\n` +
        `[clip]: ../Archive/Final%20%281%29.pdf${passage}\n` +
        `[Web](https://example.com/Papers/Old%20Report.pdf${passage})`,
    );
  });

  it("does not let PDF paths make wiki note names ambiguous", () => {
    expect(
      rewriteNoteLinks("[[Report.pdf]] [[Papers/Report.pdf]] [PDF](Papers/Report.pdf#page=1)", {
        beforePaths: ["Papers/Report.pdf", "Notes/Report.pdf.md"],
        afterPaths: ["Archive/Report.pdf", "Notes/Final.pdf.md"],
        sourceBefore: "source.md",
        sourceAfter: "source.md",
      }),
    ).toBe("[[Final.pdf]] [[Papers/Report.pdf]] [PDF](Archive/Report.pdf#page=1)");
  });
});

it("keeps explicit note-relative identity while treating bare PDF paths as vault-root", () => {
  const beforePaths = ["Paper.pdf", "Notes/Paper.pdf", "Notes/n.md"];
  const base = {
    beforePaths,
    afterPaths: ["New.pdf", "Notes/Paper.pdf", "Notes/n.md"],
    sourceBefore: "Notes/n.md",
    sourceAfter: "Notes/n.md",
    workspaceRoot: "/w",
  };
  expect(rewriteNoteLinks("[PDF](./Paper.pdf#page=1&selection=0,0,0,4)", base)).toBe(
    "[PDF](./Paper.pdf#page=1&selection=0,0,0,4)",
  );
  expect(rewriteNoteLinks("[PDF](Paper.pdf#page=1)", base)).toBe("[PDF](New.pdf#page=1)");
  expect(rewriteNoteLinks("[PDF](Paper.pdf#page=1)", { ...base, afterPaths: beforePaths })).toBe(
    "[PDF](Paper.pdf#page=1)",
  );
});

it("uses decoded vault-root paths for fragment-free links and retains rooted legacy ambiguity checks", () => {
  const move = {
    beforePaths: ["Paper.pdf", "Notes/Paper.pdf", "Notes/n.md"],
    afterPaths: ["New.pdf", "Notes/Paper.pdf", "Notes/n.md"],
    sourceBefore: "Notes/n.md",
    sourceAfter: "Notes/n.md",
  };
  expect(rewriteNoteLinks("[PDF](Paper.pdf)", move)).toBe("[PDF](New.pdf)");
  const encoded = {
    ...move,
    beforePaths: ["My Paper.pdf", "My%20Paper.pdf", "Notes/n.md"],
    afterPaths: ["New.pdf", "My%20Paper.pdf", "Notes/n.md"],
  };
  expect(rewriteNoteLinks("[PDF](My%20Paper.pdf)", encoded)).toBe("[PDF](New.pdf)");
  expect(rewriteNoteLinks("[PDF](./Paper.pdf)", move)).toBe("[PDF](./Paper.pdf)");
  expect(
    rewriteNoteLinks("[PDF](/w/Paper.pdf)", {
      ...move,
      beforePaths: ["Paper.pdf", "w/Paper.pdf", "Notes/n.md"],
      afterPaths: ["New.pdf", "w/Paper.pdf", "Notes/n.md"],
      workspaceRoot: "/w",
    }),
  ).toBe("[PDF](/w/Paper.pdf)");
});
