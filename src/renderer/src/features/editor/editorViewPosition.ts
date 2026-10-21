import { EditorSelection, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  MAX_WORKSPACE_SESSION_SELECTION_RANGES,
  MAX_WORKSPACE_SESSION_TEXT_CONTEXT,
  type WorkspaceSessionEditorPosition,
  type WorkspaceSessionTextPoint,
} from "@shared/workspace-session";

const sources = new WeakMap<Text, string>();
const sourceFor = (doc: Text) => {
  let source = sources.get(doc);
  if (source === undefined) {
    source = doc.toString();
    sources.set(doc, source);
  }
  return source;
};

export const createSessionTextPoint = (source: string, offset: number): WorkspaceSessionTextPoint => {
  const position = Math.max(0, Math.min(source.length, offset));
  const from = Math.max(0, position - 32);
  return {
    offset: position,
    context: source.slice(from, from + MAX_WORKSPACE_SESSION_TEXT_CONTEXT),
    contextOffset: position - from,
  };
};

/** Prefer nearby matching text after external edits; shortened or replaced files clamp safely. */
export const resolveSessionTextPoint = (source: string, point: WorkspaceSessionTextPoint) => {
  const fallback = Math.min(source.length, Math.max(0, point.offset));
  if (!point.context) return fallback;
  const expected = point.offset - point.contextOffset;
  if (source.slice(expected, expected + point.context.length) === point.context) return fallback;
  let best = -1;
  let from = 0;
  // Repeated text should choose the occurrence nearest its previous offset.
  while (from <= source.length) {
    const match = source.indexOf(point.context, from);
    if (match < 0) break;
    if (best < 0 || Math.abs(match - expected) < Math.abs(best - expected)) best = match;
    if (match >= expected) break;
    from = match + Math.max(1, point.context.length);
  }
  return best < 0 ? fallback : Math.min(source.length, best + point.contextOffset);
};

export const readEditorSessionPosition = (view: EditorView): WorkspaceSessionEditorPosition | null => {
  // Detached/loading views must not replace a valid location with an empty viewport.
  if (!view.scrollDOM || !view.lineBlockAtHeight) return null;
  const source = sourceFor(view.state.doc);
  const block = view.lineBlockAtHeight(Math.max(0, view.scrollDOM.scrollTop - view.documentPadding.top));
  const bounds = view.scrollDOM.getBoundingClientRect?.();
  const visibleOffset =
    bounds && view.posAtCoords ? view.posAtCoords({ x: bounds.left + 8, y: bounds.top + 1 }, false) : null;
  const top = visibleOffset ?? block.from;
  const coords = bounds && view.coordsAtPos ? view.coordsAtPos(top) : null;
  const selection = view.state.selection;
  const ranges =
    selection.ranges.length <= MAX_WORKSPACE_SESSION_SELECTION_RANGES ? selection.ranges : [selection.main];
  return {
    kind: "editor",
    ranges: ranges.map(({ anchor, head }) => ({
      anchor: createSessionTextPoint(source, anchor),
      head: createSessionTextPoint(source, head),
    })),
    mainIndex: ranges.length === selection.ranges.length ? selection.mainIndex : 0,
    top: createSessionTextPoint(source, top),
    topOffset:
      coords && bounds ? coords.top - bounds.top : block.top + view.documentPadding.top - view.scrollDOM.scrollTop,
    scrollLeft: view.scrollDOM.scrollLeft,
  };
};

export const restoreEditorSessionPosition = (view: EditorView, position: WorkspaceSessionEditorPosition) => {
  const source = sourceFor(view.state.doc);
  const top = resolveSessionTextPoint(source, position.top);
  view.dispatch({
    selection: EditorSelection.create(
      position.ranges.map(({ anchor, head }) =>
        EditorSelection.range(resolveSessionTextPoint(source, anchor), resolveSessionTextPoint(source, head)),
      ),
      position.mainIndex,
    ),
    effects: EditorView.scrollIntoView(top, { y: "start", yMargin: Math.max(0, position.topOffset) }),
  });
  const restoredState = view.state;
  // CodeMirror applies pending scrollIntoView after measure writes. Wait for that
  // frame before restoring a partially visible wrapped line and horizontal offset.
  window.requestAnimationFrame(() => {
    if ((view.dom && !view.dom.isConnected) || view.state !== restoredState) return;
    view.requestMeasure({
      read: () => {
        if (view.state !== restoredState) return null;
        const coords = view.coordsAtPos?.(top);
        const bounds = view.scrollDOM.getBoundingClientRect?.();
        return coords && bounds
          ? view.scrollDOM.scrollTop + coords.top - bounds.top - position.topOffset
          : view.lineBlockAt(top).top + view.documentPadding.top - position.topOffset;
      },
      write: (scrollTop) => {
        if (scrollTop === null || view.state !== restoredState) return;
        view.scrollDOM.scrollTop = Math.max(0, scrollTop);
        view.scrollDOM.scrollLeft = position.scrollLeft;
      },
    });
  });
};
