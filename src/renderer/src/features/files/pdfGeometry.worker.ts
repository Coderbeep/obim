import { createPdfGeometryProcessor } from "./pdfGeometryProtocol";
import type { PdfGeometryMessage, PdfGeometryReply } from "./pdfGeometryProtocol";

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<PdfGeometryMessage>) => void) | null;
  postMessage(message: PdfGeometryReply, transfer?: Transferable[]): void;
};
const processor = createPdfGeometryProcessor((message, transfer) => scope.postMessage(message, transfer));
scope.onmessage = ({ data }) => processor.receive(data);
