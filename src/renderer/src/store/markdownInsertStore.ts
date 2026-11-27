import type { IndexedPdfReference } from "@shared/workspace-index";
import { atom } from "jotai";
import type { MarkdownInsertId } from "@renderer/shared/markdownInsertOptions";

/** Routed to the source editor in one pane; no document text is written by the menu. */
export const markdownInsertRequestAtom = atom<
  | ({
      filePath: string;
      paneId: string;
    } & ({ id: MarkdownInsertId } | { citation: IndexedPdfReference }))
  | null
>(null);
