import type { Extension } from "@codemirror/state";
import { ViewPlugin, type EditorView } from "@codemirror/view";
import type { ImageActions } from "./ImageExtension.js";
import { decodeTableCellSourceWithOffsets } from "./tableCellCodec.js";
import { tableCellSourceLocation } from "./tableCellDom.js";

function imageTarget(event: Event) {
  return event.target instanceof Element
    ? event.target.closest<HTMLElement>(".tbl-cell-view .tbl-cell-image-action")
    : null;
}

function imageRange(element: HTMLElement) {
  const location = tableCellSourceLocation(element);
  if (!location) return null;
  const from = Number(element.dataset.tblImageFrom);
  const to = Number(element.dataset.tblImageTo);
  const decoded = decodeTableCellSourceWithOffsets(location.source);
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to > decoded.source.length ||
    to < from ||
    decoded.source.slice(from, to) !== element.dataset.tblImageSource
  )
    return null;
  return { view: location.view, from: location.from + decoded.offsets[from], to: location.from + decoded.offsets[to] };
}

export function createTableCellImageExtension(actions?: ImageActions): Extension {
  if (!actions) return [];
  return ViewPlugin.fromClass(
    class {
      constructor(private readonly view: EditorView) {
        view.dom.addEventListener("pointerdown", this.pointerDown, true);
        view.dom.addEventListener("click", this.click, true);
        view.dom.addEventListener("contextmenu", this.contextMenu, true);
        view.dom.addEventListener("keydown", this.keyDown, true);
      }

      private readonly pointerDown = (event: PointerEvent) => {
        if (!imageTarget(event) || event.button !== 0 || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
      };

      private readonly click = (event: MouseEvent) => {
        const image = imageTarget(event);
        if (!image || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        actions?.open(image.dataset.tblImageSrc ?? "");
      };

      private readonly contextMenu = (event: MouseEvent) => {
        const image = imageTarget(event);
        if (!image) return;
        event.preventDefault();
        event.stopPropagation();
        actions?.contextMenu(
          event,
          image.dataset.tblImageSrc ?? "",
          () => {
            const range = imageRange(image);
            if (!range) return;
            range.view.dispatch({ selection: { anchor: range.from, head: range.to }, scrollIntoView: true });
            range.view.focus();
          },
          () => {
            const range = imageRange(image);
            if (!range) return;
            range.view.dispatch({ changes: { from: range.from, to: range.to }, userEvent: "delete" });
          },
          image,
        );
      };

      private readonly keyDown = (event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        const image = imageTarget(event);
        if (!image) return;
        event.preventDefault();
        event.stopPropagation();
        actions?.open(image.dataset.tblImageSrc ?? "");
      };

      destroy() {
        this.view.dom.removeEventListener("pointerdown", this.pointerDown, true);
        this.view.dom.removeEventListener("click", this.click, true);
        this.view.dom.removeEventListener("contextmenu", this.contextMenu, true);
        this.view.dom.removeEventListener("keydown", this.keyDown, true);
      }
    },
  );
}
