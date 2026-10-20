import { atom } from "jotai";
export interface PdfLinkTargetRequest {
  sourcePath?: string;
  destination: string;
  candidates: string[];
  open(destination: string): Promise<boolean>;
}
export const pdfLinkTargetRequestAtom = atom<PdfLinkTargetRequest | null>(null);
