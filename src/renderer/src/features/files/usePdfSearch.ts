import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  createPdfPageTextIndex,
  findPdfPageTextMatches,
  normalizePdfSearchQuery,
  type PdfPageTextIndex,
  type PdfPageTextMatch,
} from "./pdfSearch";
import { textItemsFromContent, type PdfTextContent } from "./pdfTextLayer";
import type { PdfPageHighlight as PageHighlight } from "./pdfHighlightRects";
interface SearchResult extends PdfPageTextMatch {
  key: string;
  pageNumber: number;
}

export function usePdfSearch({
  path,
  document: pdfDocument,
  getTextContent,
  query,
}: {
  path: string;
  document: PDFDocumentProxy | null;
  getTextContent: (pageNumber: number) => Promise<PdfTextContent>;
  query: string;
}) {
  const textIndexRef = useRef<Array<PdfPageTextIndex | null>>([]);
  const textIndexDocumentRef = useRef<PDFDocumentProxy | null>(null);
  const indexingTimerRef = useRef(0);
  const [indexRevision, setIndexRevision] = useState(0);
  const [indexedPages, setIndexedPages] = useState(0);
  const [activeResultKey, setActiveResultKey] = useState<string | null>(null);
  const normalizedQuery = normalizePdfSearchQuery(query);
  useEffect(() => {
    textIndexRef.current = [];
    textIndexDocumentRef.current = null;
    setIndexedPages(0);
    setIndexRevision((revision) => revision + 1);
    setActiveResultKey(null);
  }, [path]);
  useEffect(() => {
    if (!pdfDocument || !normalizedQuery) return;
    let cancelled = false;
    const replacingIndex = !!textIndexDocumentRef.current && textIndexDocumentRef.current !== pdfDocument;
    const index =
      textIndexDocumentRef.current === pdfDocument
        ? textIndexRef.current
        : Array.from<PdfPageTextIndex | null>({ length: pdfDocument.numPages }).fill(null);
    const pagesToIndex = Array.from({ length: pdfDocument.numPages }, (_, index) => index + 1);
    let nextPageIndex = 0;
    let completedPages = index.filter((entry) => entry !== null).length;
    const publishIndex = () => {
      textIndexRef.current = index;
      textIndexDocumentRef.current = pdfDocument;
      setIndexedPages(completedPages);
      setIndexRevision((revision) => revision + 1);
    };

    const commitProgress = () => {
      // Keep the active occurrence stable while a changed document is reindexed.
      if (cancelled || replacingIndex || indexingTimerRef.current) return;
      indexingTimerRef.current = window.setTimeout(() => {
        indexingTimerRef.current = 0;
        if (cancelled) return;
        publishIndex();
      }, 100);
    };

    const indexPages = async () => {
      while (!cancelled && nextPageIndex < pagesToIndex.length) {
        const pageNumber = pagesToIndex[nextPageIndex++];
        if (index[pageNumber - 1]) continue;
        try {
          const content = await getTextContent(pageNumber);
          if (cancelled) return;
          index[pageNumber - 1] = createPdfPageTextIndex(textItemsFromContent(content));
        } catch (error) {
          if (cancelled) return;
          console.warn(`Could not index text on PDF page ${pageNumber}:`, error);
          index[pageNumber - 1] = createPdfPageTextIndex([]);
        }
        completedPages += 1;
        commitProgress();
      }
    };

    void indexPages().then(() => {
      if (!cancelled) {
        if (indexingTimerRef.current) window.clearTimeout(indexingTimerRef.current);
        indexingTimerRef.current = 0;
        publishIndex();
      }
    });

    return () => {
      cancelled = true;
      if (indexingTimerRef.current) window.clearTimeout(indexingTimerRef.current);
      indexingTimerRef.current = 0;
    };
  }, [getTextContent, normalizedQuery, pdfDocument]);

  const searchResults = useMemo(() => {
    if (!normalizedQuery) return [];
    const results: SearchResult[] = [];
    textIndexRef.current.forEach((index, pageIndex) => {
      if (!index) return;
      for (const match of findPdfPageTextMatches(index, normalizedQuery)) {
        const pageNumber = pageIndex + 1;
        const sourceKey = match.itemRanges.map((range) => `${range.itemIndex}:${range.start}:${range.end}`).join("|");
        results.push({ key: `${pageNumber}:${sourceKey}`, pageNumber, ...match });
      }
    });
    return results;
  }, [indexRevision, normalizedQuery]);

  useEffect(() => setActiveResultKey(null), [normalizedQuery]);
  useEffect(() => {
    setActiveResultKey((current) => {
      if (!searchResults.length) return null;
      return current && searchResults.some((result) => result.key === current) ? current : searchResults[0].key;
    });
  }, [searchResults]);

  const activeResultIndex = Math.max(
    0,
    activeResultKey ? searchResults.findIndex((result) => result.key === activeResultKey) : 0,
  );

  const pageHighlights = useMemo(() => {
    const highlights = new Map<number, PageHighlight[]>();
    searchResults.forEach((result) => {
      const page = highlights.get(result.pageNumber) ?? [];
      page.push(
        ...result.itemRanges.map((range) => ({
          ...range,
          active: result.key === activeResultKey,
          resultKey: result.key,
        })),
      );
      highlights.set(result.pageNumber, page);
    });
    return highlights;
  }, [activeResultKey, searchResults]);

  return {
    indexedPages,
    searchResults,
    activeResultKey,
    setActiveResultKey,
    activeResultIndex,
    pageHighlights,
  };
}
