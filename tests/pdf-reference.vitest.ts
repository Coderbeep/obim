// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  pdfReferenceMarkdown,
  pdfSelectionFromDom,
  pdfTextSelectionRanges,
  parsePdfTextSelection,
  resolvePdfTextSelectionRanges,
} from "../src/renderer/src/shared/pdfReference";
import {
  claimPdfDeepLink,
  dispatchPdfDeepLink,
  finishPdfDeepLink,
  parsePdfDeepLink,
} from "../src/renderer/src/shared/pdfDeepLink";
import { getMarkdownSidebarInfo } from "../src/renderer/src/features/editor/inspector/documentInfo";
import { markdownPdfReferenceLinks } from "../src/shared/pdf-reference-links";
import { pdfWorkspaceDestination, pdfWikiDestination } from "../src/shared/pdf-reference";

describe("PDF selection references", () => {
  it("preserves a current annotation fragment during explicit path repair", () => {
    expect(pdfWorkspaceDestination("Papers/100% Paper.pdf", "Old.pdf#page=4&annotation=123R")).toBe(
      "Papers/100%25%20Paper.pdf#page=4&annotation=123R",
    );
  });
  it("copies Obsidian annotation links without mixing selection, color or application markers", () => {
    const range = { startItem: 2, startOffset: 13, endItem: 2, endOffset: 24 };
    const markdown = pdfReferenceMarkdown("Papers/Paper.pdf", 4, range, "123R1");
    const destination = markdownPdfReferenceLinks(markdown)[0]?.destination;
    expect(destination).toBe("Papers/Paper.pdf#page=4&annotation=123R1");
    expect(parsePdfDeepLink(destination!)).toMatchObject({
      path: "Papers/Paper.pdf",
      page: 4,
      annotationId: "123R1",
    });
    expect(pdfReferenceMarkdown("Paper.pdf", 4, undefined, "123R")).toBe(
      "[[Paper.pdf#page=4&annotation=123R|Paper, p. 4]]",
    );
    expect(pdfReferenceMarkdown("Paper.pdf", 4)).toBe("[[Paper.pdf#page=4|Paper, p. 4]]");
    expect(pdfReferenceMarkdown("Papers/My (100%20).pdf", 4, undefined, "123R")).toBe(
      "[[Papers/My (100%20).pdf#page=4&annotation=123R|My (100%20), p. 4]]",
    );
  });

  it("keeps Unicode and spaces readable and treats wiki percent sequences as literal filenames", () => {
    const markdown = pdfReferenceMarkdown("Papers/Żółć 100%20.pdf", 4, undefined, "123R");
    expect(markdown).toBe("[[Papers/Żółć 100%20.pdf#page=4&annotation=123R|Żółć 100%20, p. 4]]");
    expect(markdownPdfReferenceLinks(markdown)[0]?.destination).toBe(
      "Papers/%C5%BB%C3%B3%C5%82%C4%87%20100%2520.pdf#page=4&annotation=123R",
    );
    expect(pdfWikiDestination("Papers/My Paper.pdf#page=4")).toBe("Papers/My%20Paper.pdf#page=4");
    expect(pdfWikiDestination("Papers/My%20Paper.pdf#page=4")).toBe("Papers/My%2520Paper.pdf#page=4");
  });

  it.each(["Hash#name", "Pipe|name", "Square[name]", "Double%%name", "Block^name", "Colon:name"])(
    "keeps copying safe for filenames with reserved wiki characters: %s",
    (name) => {
      const markdown = pdfReferenceMarkdown(`Papers/${name}.pdf`, 4, undefined, "123R");
      expect(markdown.startsWith("[[")).toBe(false);
      expect(markdownPdfReferenceLinks(markdown)[0]?.destination).toContain("#page=4&annotation=123R");
    },
  );

  it.each([
    "Paper.pdf",
    "/Paper.pdf#page=1",
    "../Paper.pdf#page=1&color=red",
    "Paper.pdf#page=1&comment=old",
    "Paper.pdf#page=1&annotation=123R&selection=0,0,0,1",
    "Paper.pdf#page=1&page=2",
    "Folder\\Paper.pdf#page=1",
  ])("does not normalize invalid or non-reference wiki targets: %s", (destination) => {
    expect(pdfWikiDestination(destination)).toBeNull();
  });

  it("preserves annotation identity in pending reader navigation", () => {
    const parsed = parsePdfDeepLink("Paper.pdf#page=7&annotation=123R")!;
    const request = dispatchPdfDeepLink({ ...parsed, readerId: "annotation-reader" });
    expect(claimPdfDeepLink(parsed.path, "annotation-reader", "test-viewer")).toMatchObject({
      page: 7,
      annotationId: "123R",
      requestId: request.requestId,
    });
    finishPdfDeepLink(request);
    expect(claimPdfDeepLink(parsed.path, "annotation-reader", "test-viewer")).toBeNull();
  });

  it.each([
    "/Paper.pdf#page=7",
    "Paper.pdf#page=7&comment=old-name",
    "Paper.pdf#page=7&color=red",
    "Paper.pdf#page=7&obim-scope=workspace",
    "Paper.pdf#page=7&annotation=123R&selection=0,0,0,4",
    "Paper.pdf#page=7&page=8",
    "Paper.pdf#page=7&annotation=123R&annotation=456R",
    "Paper.pdf#page=7&selection=0,0,0,4&selection=0,0,0,5",
    "Paper.pdf#page=7&offset=0,0,1",
  ])("rejects obsolete or conflicting destinations: %s", (destination) => {
    expect(parsePdfDeepLink(destination)).toBeNull();
    expect(markdownPdfReferenceLinks(`[PDF](${destination})`)).toEqual([]);
  });
  it("reports malformed current annotation targets without inventing an identity", () => {
    for (const fragment of ["annotation=", "annotation=not-a-reference"]) {
      expect(parsePdfDeepLink(`Paper.pdf#page=4&${fragment}`)).toMatchObject({ page: 4, invalidAnnotation: true });
    }
  });
  it("indexes current Markdown references while ignoring code and images", () => {
    const destination = "Papers/W12.pdf#page=4&selection=2,13,2,24";
    expect(
      markdownPdfReferenceLinks(`[Paper](${destination})\n\`[Code](W12.pdf#page=9)\`\n![Image](W12.pdf#page=2)`),
    ).toEqual([{ targetBasename: "w12.pdf", destination, label: "Paper", line: 1 }]);
    expect(pdfReferenceMarkdown("W12.pdf", 4, { startItem: 2, startOffset: 13, endItem: 2, endOffset: 24 })).toBe(
      "[[W12.pdf#page=4&selection=2,13,2,24|W12, p. 4]]",
    );
  });
  it("parses a bounded one-page item range and preserves it through deep-link parsing", () => {
    const range = parsePdfTextSelection("2,13,2,24");
    expect(range).toEqual({ startItem: 2, startOffset: 13, endItem: 2, endOffset: 24 });
    expect(parsePdfDeepLink("Papers/W12.pdf#page=4&selection=2,13,2,24")).toMatchObject({
      path: "Papers/W12.pdf",
      page: 4,
      selection: range,
    });
    expect(parsePdfTextSelection("2,24,2,13")).toBeNull();
    expect(parsePdfTextSelection("2,0,1000001,1")).toBeNull();
    expect(parsePdfDeepLink("Papers/W12.pdf#page=4x")).toBeNull();
    expect(parsePdfDeepLink("Papers/W12.pdf#page=4&selection=bad")).toMatchObject({
      page: 4,
      invalidSelection: true,
    });
  });

  it("maps a DOM selection over text items and creates a portable Markdown link", () => {
    const page = document.createElement("article");
    page.className = "pdf-page";
    const host = document.createElement("div");
    host.className = "pdf-page-text";
    const first = document.createElement("span");
    first.textContent = "Quarterly ";
    first.dataset.pdfTextItemIndex = "0";
    const second = document.createElement("span");
    second.textContent = "revenue report";
    second.dataset.pdfTextItemIndex = "1";
    host.append(first, second);
    page.append(host);
    document.body.append(page);
    const domRange = document.createRange();
    domRange.setStart(first.firstChild!, 4);
    domRange.setEnd(second.firstChild!, 7);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(domRange);
    const reference = pdfSelectionFromDom(selection, page);
    expect(reference).toEqual({ startItem: 0, startOffset: 4, endItem: 1, endOffset: 7 });
    expect(pdfTextSelectionRanges(reference!, [{ str: "Quarterly " }, { str: "revenue report" }])).toEqual([
      { itemIndex: 0, start: 4, end: 10 },
      { itemIndex: 1, start: 0, end: 7 },
    ]);
    expect(pdfReferenceMarkdown("Papers/My W12.pdf", 4, reference!)).toBe(
      "[[Papers/My W12.pdf#page=4&selection=0,4,1,7|My W12, p. 4]]",
    );
    expect(getMarkdownSidebarInfo(pdfReferenceMarkdown("Papers/My W12.pdf", 4, reference!)).links[0]?.destination).toBe(
      "Papers/My%20W12.pdf#page=4&selection=0,4,1,7",
    );
    expect(pdfReferenceMarkdown("Papers/Trial (revised).pdf", 4, reference!)).toContain(
      "Papers/Trial (revised).pdf#page=4&selection=0,4,1,7",
    );
    expect(pdfTextSelectionRanges(reference!, [{ str: "short" }])).toBeNull();
    selection.removeAllRanges();
    page.remove();
  });

  it("expands partial graphemes to complete UTF-16 boundaries without copying their text", () => {
    const page = document.createElement("div");
    page.innerHTML = '<div class="pdf-page-text"><span data-pdf-text-item-index="0">á🚀!</span></div>';
    document.body.append(page);
    const text = page.querySelector("span")!.firstChild!;
    const selection = window.getSelection()!;
    selection.setBaseAndExtent(text, 3, text, 1);
    const range = pdfSelectionFromDom(selection, page);
    expect(range).toEqual({ startItem: 0, startOffset: 0, endItem: 0, endOffset: 4 });
    expect(pdfReferenceMarkdown("Paper.pdf", 1, range!)).toBe("[[Paper.pdf#page=1&selection=0,0,0,4|Paper, p. 1]]");
    selection.removeAllRanges();
    page.remove();
  });

  it("retains PDF.js item indexes when empty text items have no DOM span", () => {
    const page = document.createElement("article");
    page.className = "pdf-page";
    const host = document.createElement("div");
    host.className = "pdf-page-text";
    const author = document.createElement("span");
    author.dataset.pdfTextItemIndex = "10";
    author.textContent = "Dongjun Kim";
    const institution = document.createElement("span");
    institution.dataset.pdfTextItemIndex = "12";
    institution.textContent = "Stanford University";
    host.append(author, institution);
    page.append(host);
    document.body.append(page);
    const domRange = document.createRange();
    domRange.setStart(author.firstChild!, 0);
    domRange.setEnd(institution.firstChild!, 19);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(domRange);

    const reference = pdfSelectionFromDom(selection, page);
    expect(reference).toEqual({ startItem: 10, startOffset: 0, endItem: 12, endOffset: 19 });
    expect(
      pdfTextSelectionRanges(reference!, [
        ...Array.from({ length: 10 }, () => ({ str: "" })),
        { str: "Dongjun Kim" },
        { str: "" },
        { str: "Stanford University" },
      ]),
    ).toEqual([
      { itemIndex: 10, start: 0, end: 11 },
      { itemIndex: 12, start: 0, end: 19 },
    ]);
    expect(
      resolvePdfTextSelectionRanges({ startItem: 5, startOffset: 0, endItem: 6, endOffset: 19 }, [
        { str: "The Principles of Diffusion Models" },
        { str: "" },
        { str: "Chieh-Hsin Lai" },
        { str: "" },
        { str: "Sony AI" },
        { str: "" },
        { str: "Yang Song" },
        { str: "" },
        { str: "OpenAI" },
        { str: "" },
        { str: "Dongjun Kim" },
        { str: "" },
        { str: "Stanford University" },
      ]),
    ).toBeNull();
    selection.removeAllRanges();
    page.remove();
  });
});
