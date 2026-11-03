import { describe, expect, it } from "vitest";
import { getMarkdownSidebarInfo } from "../src/renderer/src/features/editor/inspector/documentInfo";

describe("PDF wiki references in document information", () => {
  it("treats inline markup inside a wiki alias as literal text rather than nested links", () => {
    const info = getMarkdownSidebarInfo(
      "[[Papers/My `draft` <final>.pdf#page=3&annotation=23R|*Literal* & <tag> `code` [other](Other.pdf#page=2)]]",
    );
    expect(info.links).toEqual([
      {
        kind: "internal",
        destination: "Papers/My%20%60draft%60%20%3Cfinal%3E.pdf#page=3&annotation=23R",
        text: "*Literal* & <tag> `code` [other](Other.pdf#page=2)",
        line: 1,
      },
    ]);
    expect(info.stats.links).toBe(1);
    expect(info.stats.images).toBe(0);
  });

  it("lists aliases in source order with canonical destinations and counts both link syntaxes", () => {
    const source = [
      "[[Papers/Żółć 100% Paper.pdf#page=4&annotation=123R|My *Paper*, p. 4]] [Website](https://example.com)",
      "[[Papers/My%20Paper.pdf#page=2&selection=0,0,0,4|Literal percent]]",
    ].join("\n");
    const info = getMarkdownSidebarInfo(source);
    expect(info.links).toEqual([
      {
        kind: "internal",
        destination: "Papers/%C5%BB%C3%B3%C5%82%C4%87%20100%25%20Paper.pdf#page=4&annotation=123R",
        text: "My *Paper*, p. 4",
        line: 1,
      },
      { kind: "external", destination: "https://example.com", text: "Website", line: 1 },
      {
        kind: "internal",
        destination: "Papers/My%2520Paper.pdf#page=2&selection=0,0,0,4",
        text: "Literal percent",
        line: 2,
      },
    ]);
    expect(info.stats.links).toBe(3);
  });

  it("excludes wiki references in metadata, code, comments, images and escaped wrappers", () => {
    const wiki = "[[My Paper.pdf#page=1&annotation=12R|Alias & <tag>]]";
    const source = [
      "---",
      `example: '${wiki}'`,
      "---",
      "",
      `\`${wiki}\``,
      "",
      "```md",
      wiki,
      "```",
      "",
      `    ${wiki}`,
      "",
      `<!-- ${wiki} -->`,
      "",
      `!${wiki}`,
      "",
      `\\${wiki}`,
      "",
      "[[Ordinary note|Note alias]]",
      "",
      wiki,
    ].join("\n");
    const info = getMarkdownSidebarInfo(source);
    expect(info.links).toEqual([
      { kind: "internal", destination: "My%20Paper.pdf#page=1&annotation=12R", text: "Alias & <tag>", line: 21 },
    ]);
    expect(info.stats.links).toBe(1);
  });
});
