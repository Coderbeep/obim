import { describe, expect, it } from "vitest";
import { resolvePdfWorkspaceDestination } from "../src/shared/pdf-workspace-destination";
import { markdownPdfReferenceLinks } from "../src/shared/pdf-reference-links";
import { recolorPdfReferenceSource } from "../src/renderer/src/features/files/pdfReferenceActions";

const passage = "#page=1&selection=0,0,0,4";
const context = {
  paths: ["Paper.pdf", "Notes/Paper.pdf", "Notes/sub/n.md"],
  sourcePath: "Notes/sub/n.md",
  workspaceRoot: "/w",
};
describe("PDF reference integrity", () => {
  it("resolves explicit note-relative paths without root shadowing", () => {
    expect(resolvePdfWorkspaceDestination(`../Paper.pdf${passage}`, context)).toMatchObject({
      status: "resolved",
      path: "Notes/Paper.pdf",
    });
    expect(resolvePdfWorkspaceDestination(`../../../../Paper.pdf${passage}`, context).status).toBe("invalid");
  });
  it("refuses legacy root/local and literal/decoded ambiguity regardless of order", () => {
    const paths = ["Papers/Report.pdf", "Znotes/Papers/Report.pdf", "Znotes/n.md"];
    for (const order of [paths, [...paths].reverse()])
      expect(
        resolvePdfWorkspaceDestination(`Papers/Report.pdf${passage}`, { paths: order, sourcePath: "Znotes/n.md" }),
      ).toMatchObject({ status: "ambiguous", candidates: ["Papers/Report.pdf", "Znotes/Papers/Report.pdf"] });
    expect(
      resolvePdfWorkspaceDestination(`My%20Paper.pdf${passage}`, { paths: ["My Paper.pdf", "My%20Paper.pdf"] }).status,
    ).toBe("ambiguous");
  });
  it("round-trips scoped encoded paths and separates legacy filesystem input", () => {
    const options = { paths: ["My Paper.pdf", "My%20Paper.pdf", "w/Paper.pdf", "Paper.pdf"], workspaceRoot: "/w" };
    expect(resolvePdfWorkspaceDestination(`/My%2520Paper.pdf${passage}&obim-scope=workspace`, options)).toMatchObject({
      status: "resolved",
      path: "My%20Paper.pdf",
    });
    expect(resolvePdfWorkspaceDestination(`/w/Paper.pdf${passage}`, options).status).toBe("ambiguous");
    expect(resolvePdfWorkspaceDestination(`/w/Paper.pdf${passage}&obim-scope=workspace`, options)).toMatchObject({
      status: "resolved",
      path: "w/Paper.pdf",
    });
    expect(resolvePdfWorkspaceDestination("/w/Paper.pdf", { ...options, inputKind: "absolute-fs-path" })).toMatchObject(
      { status: "resolved", path: "Paper.pdf" },
    );
    expect(resolvePdfWorkspaceDestination(`Paper.pdf${passage}&obim-scope=workspace`, options).status).toBe("invalid");
  });
  it("recolors actual links while preserving code and exact occurrence lines", () => {
    const destination = `Paper.pdf${passage}`;
    const source = `\`[Example](${destination})\`\n[Actual](${destination})`;
    const links = markdownPdfReferenceLinks(source);
    expect(links.map(({ line }) => line)).toEqual([2]);
    expect(
      recolorPdfReferenceSource(source, { ...links[0], notePath: "/w/n.md", noteRelativePath: "n.md" }, "red"),
    ).toBe(source.replace(`[Actual](${destination})`, `[Actual](${destination}&color=red)`));
  });
  it("supports titled, angled, multiline and reference-definition destinations", () => {
    const destination = `Paper.pdf${passage}`;
    for (const source of [
      `[Actual](${destination} "Title")`,
      `[Actual](<${destination}>)`,
      `[Actual](\n${destination}\n"Title")`,
      `[Actual][id]\n\n[id]: ${destination} "Title"`,
    ]) {
      const links = markdownPdfReferenceLinks(source);
      expect(links).toHaveLength(1);
      const next = recolorPdfReferenceSource(
        source,
        { ...links[0], notePath: "/w/n.md", noteRelativePath: "n.md" },
        "red",
      );
      expect(next).not.toBeNull();
      expect(markdownPdfReferenceLinks(next!)[0].destination).toBe(`${destination}&color=red`);
      expect(next).toContain(source.includes("Title") ? "Title" : "Actual");
    }
  });
  it("excludes inert source and accepts fragment parameters in any order", () => {
    expect(
      markdownPdfReferenceLinks(
        `---\nexample: "[Template](Paper.pdf${passage})"\n---\n\n<!-- [Removed](Paper.pdf${passage}) -->`,
      ),
    ).toEqual([]);
    expect(markdownPdfReferenceLinks("[Actual](Paper.pdf#selection=0,0,0,4&page=1&color=blue)")).toHaveLength(1);
  });
});

import { rewriteNoteLinks } from "../src/shared/note-link-updates";
import { markdownSourceLinks, recolorMarkdownSourceLinks } from "../src/shared/markdown-link-source";
it("preserves a shared image definition while recoloring text consumers", () => {
  const source = `[One][id] [Two][id] ![Preview][id]\r\n\r\n[id]: <Paper.pdf${passage}> "Title"`;
  const projection = markdownSourceLinks(source);
  const next = recolorMarkdownSourceLinks(
    source,
    projection,
    projection.links.filter((link) => !link.image),
    "green",
  );
  const parsed = markdownSourceLinks(next);
  expect(parsed.links.filter((link) => !link.image).map((link) => link.destination)).toEqual([
    `Paper.pdf${passage}&color=green`,
    `Paper.pdf${passage}&color=green`,
  ]);
  expect(parsed.links.find((link) => link.image)?.destination).toBe(`Paper.pdf${passage}`);
  expect(next).toContain(`[id]: <Paper.pdf${passage}> "Title"`);
  expect(next.replaceAll("\r\n", "")).not.toContain("\n");
});
it("repairs moves using full pre-move identities and retains scope and unrelated parameters", () => {
  const destination = `/Papers/My%2520Paper.pdf${passage}&comment=annotation-id&color=red&obim-scope=workspace&extra=keep`;
  const move = {
    beforePaths: ["Papers/My%20Paper.pdf", "Papers/My Paper.pdf", "Notes/n.md"],
    afterPaths: ["Archive/Final.pdf", "Papers/My Paper.pdf", "Notes/n.md"],
    sourceBefore: "Notes/n.md",
    sourceAfter: "Notes/n.md",
    workspaceRoot: "/w",
  };
  const next = rewriteNoteLinks(`[Actual](${destination})`, move);
  expect(next).toBe(`[Actual](/Archive/Final.pdf${passage}&comment=annotation-id&color=red&obim-scope=workspace&extra=keep)`);
  const collision = {
    beforePaths: context.paths,
    afterPaths: ["New.pdf", "Notes/Paper.pdf", "Notes/sub/n.md"],
    sourceBefore: context.sourcePath,
    sourceAfter: context.sourcePath,
  };
  expect(rewriteNoteLinks(`[Actual](../Paper.pdf${passage})`, collision)).toBe(`[Actual](../Paper.pdf${passage})`);
  expect(() =>
    rewriteNoteLinks(`[Actual](Paper.pdf${passage})`, {
      ...collision,
      sourceBefore: "Notes/n.md",
      sourceAfter: "Notes/n.md",
    }),
  ).toThrow("Ambiguous PDF link");
});
it("canonicalizes a move result only when preserving its old spelling would change its meaning", () => {
  const move = {
    beforePaths: ["Old.pdf", "Notes/New.pdf", "Notes/n.md"],
    afterPaths: ["New.pdf", "Notes/New.pdf", "Notes/n.md"],
    sourceBefore: "Notes/n.md",
    sourceAfter: "Notes/n.md",
  };
  expect(rewriteNoteLinks(`[Actual](Old.pdf${passage})`, move)).toBe(
    `[Actual](/New.pdf${passage}&obim-scope=workspace)`,
  );
});
it("round-trips encoded hash, question and percent names without stripping path characters", () => {
  const path = "Papers/Hash#question?100%25.pdf";
  const full = "/Papers/Hash%23question%3F100%2525.pdf#page=1&selection=0,0,0,4&obim-scope=workspace";
  expect(resolvePdfWorkspaceDestination(full, { paths: [path] })).toMatchObject({ status: "resolved", path });
  const legacy = "Papers/Hash#question?100%25.pdf#page=1&selection=0,0,0,4";
  expect(resolvePdfWorkspaceDestination(legacy, { paths: [path] })).toMatchObject({ status: "resolved", path });
  const move = {
    beforePaths: [path, "n.md"],
    afterPaths: ["Archive/Next.pdf", "n.md"],
    sourceBefore: "n.md",
    sourceAfter: "n.md",
  };
  expect(rewriteNoteLinks(`[PDF](${legacy})`, move)).toBe("[PDF](Archive/Next.pdf#page=1&selection=0,0,0,4)");
});
it("keeps nested image consumers bound to their original shared definition", () => {
  const source = `[Passage][id]\n[![Preview][id]](https://example.com)\n\n[id]: Paper.pdf${passage} "Original title"`;
  const projection = markdownSourceLinks(source);
  expect(projection.links.find((link) => link.image)?.destination).toBe(`Paper.pdf${passage}`);
  const selected = projection.links.filter((link) => !link.image && link.destination === `Paper.pdf${passage}`);
  const next = recolorMarkdownSourceLinks(source, projection, selected, "red");
  const reparsed = markdownSourceLinks(next);
  expect(reparsed.links.find((link) => link.image)?.destination).toBe(`Paper.pdf${passage}`);
  expect(reparsed.links.find((link) => link.label === "Passage")?.destination).toBe(`Paper.pdf${passage}&color=red`);
  expect(next).toContain("[![Preview][id]](https://example.com)");
  expect(next).toContain(`[id]: Paper.pdf${passage} "Original title"`);
});
