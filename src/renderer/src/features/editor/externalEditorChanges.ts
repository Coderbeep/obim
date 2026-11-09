import { EditorState, Transaction } from "@codemirror/state";
import { ExternalChange } from "@uiw/react-codemirror";
import type { EditorView } from "@codemirror/view";
import { textEdits } from "@shared/text-reconciliation";

/** Controlled-value updates must map local history and positions through the actual remote edits. */
export const externalEditorChanges = (view: () => EditorView | null) =>
  EditorState.transactionFilter.of((transaction) => {
    if (!transaction.docChanged || !transaction.annotation(ExternalChange)) return transaction;
    const changes = transaction.startState.changes(
      textEdits(transaction.startState.doc.toString(), transaction.newDoc.toString()),
    );
    const scroll = view()?.scrollSnapshot();
    return {
      changes,
      effects: scroll ? scroll.map(changes) : [],
      annotations: [ExternalChange.of(true), Transaction.addToHistory.of(false)],
    };
  });
