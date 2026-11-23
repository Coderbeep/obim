import { createListKeymap } from "./ListsCommands.js";
import { orderedListRenumberFilter } from "./ListsRenumbering.js";
import { ListsViewPlugin } from "./ListsRendering.js";

export { listAwareIndentLess, listAwareIndentMore } from "./ListsCommands.js";
export { transactionMayTouchOrderedListMarker } from "./ListsRenumbering.js";
export { buildListDecorations, ListsViewPlugin } from "./ListsRendering.js";

export function createListsExtension(isEditorOverlayOpen: () => boolean) {
  return [createListKeymap(isEditorOverlayOpen), orderedListRenumberFilter, ListsViewPlugin];
}
