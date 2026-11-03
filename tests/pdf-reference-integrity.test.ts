import { describe, expect, it } from "vitest";
import { resolvePdfWorkspaceDestination } from "../src/shared/pdf-workspace-destination";
import { markdownPdfReferenceLinks } from "../src/shared/pdf-reference-links";
import { rewriteNoteLinks } from "../src/shared/note-link-updates";
import { markdownSourceLinks, rewriteMarkdownSourceLinkDestinations } from "../src/shared/markdown-link-source";

const passage = "#page=1&selection=0,0,0,4";
describe("current PDF reference integrity", () => {
  it("projects wiki references into canonical destinations without decoding literal percent sequences", () => {
    const target = "Papers/Żółć 100%20.pdf#page=4&annotation=123R";
    const source = `Before [[  ${target}  |Finding]] and [[${target}]].`;
    const links = markdownSourceLinks(source).links;
    expect(links).toHaveLength(2);
    expect(links.map((link) => link.label)).toEqual(["Finding", target]);
    for (const link of links) {
      expect(link.syntax).toBe("wiki");
      expect(source.slice(link.destinationSpan.from, link.destinationSpan.to)).toBe(target);
      expect(link.destination).toBe("Papers/%C5%BB%C3%B3%C5%82%C4%87%20100%2520.pdf#page=4&annotation=123R");
      expect(
        resolvePdfWorkspaceDestination(link.destination, {
          paths: ["Papers/Żółć 100%20.pdf", "Papers/Żółć 100 .pdf"],
        }),
      ).toEqual({ status: "resolved", path: "Papers/Żółć 100%20.pdf" });
    }
  });

  it("indexes only active wiki PDF references outside code, metadata, images and Markdown labels", () => {
    const wiki = "[[My Paper.pdf#page=4&annotation=123R|Finding]]";
    const source = [
      "---",
      `example: '${wiki}'`,
      "---",
      wiki,
      `!${wiki}`,
      `\\${wiki}`,
      `\`${wiki}\``,
      "```md",
      wiki,
      "```",
      `    ${wiki}`,
      `<!-- ${wiki} -->`,
      `[${wiki}](Other.pdf#page=1)`,
      `![${wiki}](image.png)`,
      "[Other](Other.pdf#page=1)",
    ].join("\n\n");
    const references = markdownPdfReferenceLinks(source);
    expect(references.filter((link) => link.destination.includes("annotation="))).toEqual([
      {
        targetBasename: "my paper.pdf",
        destination: "My%20Paper.pdf#page=4&annotation=123R",
        label: "Finding",
        line: 7,
      },
    ]);
    expect(references).toHaveLength(2);
  });

  it("treats wiki filenames and aliases as literal text even when they contain Markdown markup", () => {
    const destination = "Papers/My `draft` <final>.pdf#page=1&annotation=12R";
    const alias = "*Literal* & <tag> `code` [other](Other.pdf#page=2)";
    const links = markdownPdfReferenceLinks(`[[${destination}|${alias}]]`);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      destination: "Papers/My%20%60draft%60%20%3Cfinal%3E.pdf#page=1&annotation=12R",
      label: alias,
    });
  });

  it("resolves vault-root paths and explicit note-relative paths deterministically", () => {
    const context = { paths: ["Paper.pdf", "Notes/Paper.pdf", "Notes/sub/n.md"], sourcePath: "Notes/sub/n.md" };
    expect(resolvePdfWorkspaceDestination(`Paper.pdf${passage}`, context)).toEqual({
      status: "resolved",
      path: "Paper.pdf",
    });
    expect(resolvePdfWorkspaceDestination(`../Paper.pdf${passage}`, context)).toEqual({
      status: "resolved",
      path: "Notes/Paper.pdf",
    });
    expect(resolvePdfWorkspaceDestination(`../../../../Paper.pdf${passage}`, context).status).toBe("invalid");
    expect(resolvePdfWorkspaceDestination(`../Paper.pdf${passage}`, { paths: context.paths }).status).toBe("invalid");
  });
  it("decodes URI paths exactly once without raw-percent or note-local fallbacks", () => {
    const context = { paths: ["My Paper.pdf", "My%20Paper.pdf", "Notes/Only.pdf"], sourcePath: "Notes/n.md" };
    expect(resolvePdfWorkspaceDestination(`My%20Paper.pdf${passage}`, context)).toEqual({
      status: "resolved",
      path: "My Paper.pdf",
    });
    expect(resolvePdfWorkspaceDestination(`My%2520Paper.pdf${passage}`, context)).toEqual({
      status: "resolved",
      path: "My%20Paper.pdf",
    });
    expect(resolvePdfWorkspaceDestination(`My%20Paper.pdf${passage}`, { paths: ["My%20Paper.pdf"] })).toEqual({
      status: "missing",
    });
    expect(resolvePdfWorkspaceDestination(`Only.pdf${passage}`, context)).toEqual({ status: "missing" });
    expect(resolvePdfWorkspaceDestination(`./Only.pdf${passage}`, context)).toEqual({
      status: "resolved",
      path: "Notes/Only.pdf",
    });
  });
  it.each([
    `/Paper.pdf${passage}`,
    `/w/Paper.pdf${passage}`,
    `Paper.pdf${passage}&color=red`,
    `Paper.pdf${passage}&comment=old-id`,
    `Paper.pdf${passage}&obim-scope=workspace`,
    `Paper.pdf${passage}&annotation=123R`,
    `Bad%.pdf${passage}`,
    `My Paper.pdf${passage}`,
    `Folder%2fPaper.pdf${passage}`,
    `Folder%5cPaper.pdf${passage}`,
  ])("rejects obsolete or malformed Markdown destinations: %s", (destination) => {
    expect(
      resolvePdfWorkspaceDestination(destination, {
        paths: ["Paper.pdf", "My Paper.pdf", "Bad%.pdf"],
        workspaceRoot: "/w",
      }).status,
    ).toBe("invalid");
  });
  it("keeps absolute filesystem paths restricted to the explicit internal input kind", () => {
    const context = { paths: ["Paper.pdf"], workspaceRoot: "/w", inputKind: "absolute-fs-path" as const };
    expect(resolvePdfWorkspaceDestination("/w/Paper.pdf", context)).toEqual({ status: "resolved", path: "Paper.pdf" });
    expect(resolvePdfWorkspaceDestination("/other/Paper.pdf", context).status).toBe("invalid");
  });
  it("rewrites actual link destinations while preserving code and shared image consumers", () => {
    const destination = "Paper.pdf#page=1&annotation=123R";
    const source = `\`[Code](${destination})\`\n[One][id] ![Preview][id]\r\n\r\n[id]: <${destination}> "Title"`;
    const projection = markdownSourceLinks(source);
    const next = rewriteMarkdownSourceLinkDestinations(
      source,
      projection,
      projection.links.filter((link) => !link.image),
      () => "Renamed.pdf#page=1&annotation=123R",
    );
    const links = markdownSourceLinks(next).links;
    expect(links.find((link) => !link.image)?.destination).toBe("Renamed.pdf#page=1&annotation=123R");
    expect(links.find((link) => link.image)?.destination).toBe(destination);
    expect(next).toContain(`\`[Code](${destination})\``);
    expect(next).toContain(`[id]: <${destination}> "Title"`);
  });
  it("indexes titled, angled, multiline and reference-definition current links", () => {
    const destination = "Paper.pdf#page=1&annotation=123R";
    for (const source of [
      `[PDF](${destination} "Title")`,
      `[PDF](<${destination}>)`,
      `[PDF](\n${destination}\n"Title")`,
      `[PDF][id]\n\n[id]: ${destination} "Title"`,
    ]) {
      expect(markdownPdfReferenceLinks(source)).toMatchObject([{ destination }]);
    }
    expect(
      markdownPdfReferenceLinks(`---\nexample: '[PDF](${destination})'\n---\n<!-- [PDF](${destination}) -->`),
    ).toEqual([]);
  });
  it("preserves current references and encoding through PDF and note moves", () => {
    const move = {
      beforePaths: ["Papers/My%20Paper.pdf", "Notes/n.md"],
      afterPaths: ["Archive/Final (100%).pdf", "Deep/n.md"],
      sourceBefore: "Notes/n.md",
      sourceAfter: "Deep/n.md",
    };
    expect(rewriteNoteLinks("[Finding](Papers/My%2520Paper.pdf#page=4&annotation=123R1)", move)).toBe(
      "[Finding](Archive/Final%20%28100%25%29.pdf#page=4&annotation=123R1)",
    );
    expect(rewriteNoteLinks(`[Finding](../Papers/My%2520Paper.pdf${passage})`, move)).toBe(
      `[Finding](../Archive/Final%20%28100%25%29.pdf${passage})`,
    );
  });
  it("leaves obsolete links unusable instead of repairing their paths during moves", () => {
    const source = `[Old](/Paper.pdf${passage}&color=red&obim-scope=workspace)`;
    expect(
      rewriteNoteLinks(source, {
        beforePaths: ["Paper.pdf", "n.md"],
        afterPaths: ["New.pdf", "n.md"],
        sourceBefore: "n.md",
        sourceAfter: "n.md",
      }),
    ).toBe(source);
  });
});
