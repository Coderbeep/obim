export interface PdfPageSize {
  width: number;
  height: number;
}

/** Unknown pages receive their own fallback before calculating the spread. */
export const pdfFitScale = (
  mode: "width" | "page",
  viewport: PdfPageSize,
  sizes: readonly PdfPageSize[],
  fallback: PdfPageSize,
) => {
  const pages = sizes.length ? sizes : [fallback];
  const width = pages.reduce((total, size) => total + size.width, 0);
  const height = Math.max(...pages.map((size) => size.height));
  const widthScale = (viewport.width - 48 - 18 * (pages.length - 1)) / width;
  return mode === "width" ? widthScale : Math.min(widthScale, (viewport.height - 48) / height);
};

type FragmentRect = Pick<DOMRect, "left" | "right" | "top" | "bottom" | "width" | "height">;

/** Client rectangles include PDF.js rotations and transforms. */
export const revealPdfFragment = (viewport: HTMLElement, fragment: FragmentRect, margin = 16) => {
  const bounds = viewport.getBoundingClientRect();
  const revealAxis = (start: number, end: number, origin: number, length: number, scroll: number, extent: number) => {
    if (start >= origin + margin && end <= origin + length - margin) return scroll;
    const size = end - start;
    const delta = size > length - margin * 2 ? start - origin - margin : (start + end) / 2 - origin - length / 2;
    return Math.max(0, Math.min(Math.max(0, extent - length), scroll + delta));
  };
  const left = revealAxis(
    fragment.left,
    fragment.right,
    bounds.left,
    viewport.clientWidth,
    viewport.scrollLeft,
    viewport.scrollWidth,
  );
  const top = revealAxis(
    fragment.top,
    fragment.bottom,
    bounds.top,
    viewport.clientHeight,
    viewport.scrollTop,
    viewport.scrollHeight,
  );
  if (left !== viewport.scrollLeft) viewport.scrollLeft = left;
  if (top !== viewport.scrollTop) viewport.scrollTop = top;
};
