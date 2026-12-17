import { getWorkspacePath } from "@renderer/config";
import { cn } from "@renderer/shared/classNames";
import { autoHideScrollbar } from "@renderer/shared/ui/autoHideScrollbar";
import { dailyNoteDateFromPath } from "@renderer/features/daily-notes/dailyNotes";
import { dailyNoteDirectoryAtom } from "@renderer/store/dailyNoteDirectoryStore";
import { DailyNoteFileNavigation } from "@renderer/features/daily-notes/DailyNoteFileNavigation";
import {
  isWorkspaceTransitionActive,
  pdfLinkEditGateAtom,
  workspaceTransitionAtom,
} from "@renderer/store/workspaceTransitionStore";
import { history } from "@codemirror/commands";
import { toggleEditorFindPanel } from "./editorFindPanel";
import { isShortcut } from "@renderer/shared/keyboardShortcuts";
import { dispatchPdfReferenceHover } from "@renderer/shared/pdfReferenceHover";
import { resolveTaskNoteSubtask } from "@renderer/shared/taskNoteSubtasks";
import { editorSubtaskRequestAtom } from "@renderer/store/editorPaneStore";
import { canLinkToSections, SECTION_LINK_FILENAME_MESSAGE } from "@shared/section-links";
import { forEachDiagnostic, forceLinting, setDiagnosticsEffect } from "@codemirror/lint";
import CodeMirror, { ExternalChange } from "@uiw/react-codemirror";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EditorSelection } from "@codemirror/state";
import {
  useWorkspaceViewPosition,
  useWorkspaceViewPositionCapture,
} from "@renderer/features/workspace/useWorkspaceViewPosition";
import { readEditorSessionPosition, restoreEditorSessionPosition } from "./editorViewPosition";
import type { ViewUpdate } from "@codemirror/view";
import { createFileWorkspaceItemKey } from "@shared/workspace";
import { focusEditorLine } from "@obim/editor/editorNavigation";
import { navigateToHeading } from "./headingNavigation";
import { JsonEditorToolbar, type JsonEditorStatus } from "./json/JsonEditorToolbar";
import { foldAllJson, formatJsonDocument, minifyJsonDocument, unfoldAllJson } from "@obim/editor/json/jsonCommands";

import { Compartment } from "@obim/editor/codemirror-state";
import { EditorView } from "@obim/editor/codemirror-view";
import { addNotificationAtom, NotificationLevel } from "@renderer/store/NotificationsStore";
import {
  closeEditorOverlayAtom,
  openEditorOverlayAtom,
  routeEditorOverlayHotkeyAtom,
  type EditorOverlayPort,
} from "@renderer/store/editorOverlayStore";
import { editorFocusRequestAtom, editorHeadingRequestAtom } from "@renderer/store/editorPaneStore";
import { createEditorTextAtom, fileBuffersByPathAtom, pdfLinkConflict } from "@renderer/store/fileBufferStore";
import {
  fileTreeAtom,
  reloadRevisionAtom,
  renamingRequestAtom,
  type RenamingRequest,
} from "@renderer/store/fileExplorerStore";
import { fileSaveStatesByPathAtom } from "@renderer/store/fileSaveStore";
import { activateWorkspacePaneAtom } from "@renderer/store/workspaceActionStore";
import { getFilenameNoExtFromPath, getRelativePathFromPath } from "@shared/pathUtils";
import { isPdfReferenceDestination } from "@shared/pdf-workspace-destination";
import { useFileRename } from "../files/fileMoveActions";
import {
  canonicalWikiNoteTarget,
  resolveWikiNoteWorkspacePath,
  resolveWorkspaceLinkStatus,
} from "../files/workspaceFileResolver";
import type { LinkStatusPort } from "@obim/editor/extensions/shared/linkStatus";
import { createNoteHeaderExtension, requestNoteTitleEditEffect } from "./extensions/NoteHeaderExtension";
import { createEditorExtensions, resetEditorHistory } from "./setup";
import { useEditorImages } from "./useEditorImages";
import { useMarkdownInsertRequest } from "./useMarkdownInsertRequest";
import { externalEditorChanges } from "./externalEditorChanges";
import { useObimEditor } from "./useObimEditor";

const editorBasicSetup = {
  highlightSelectionMatches: false,
  history: false,
  defaultKeymap: false,
  searchKeymap: false,
};
const jsonEditorBasicSetup = { ...editorBasicSetup, foldGutter: false };

export interface ObimEditorProps {
  tabId?: string;
  fileId: string;
  filePath: string;
  paneId: string;
  isMarkdown: boolean;
  isJson?: boolean;
  dailyNoteNavigation?: boolean;
  openResource(path: string): void | Promise<void>;
}

const ObimEditor = memo((props: ObimEditorProps) => {
  const {
    fileId,
    filePath,
    paneId,
    tabId,
    isMarkdown,
    isJson = false,
    dailyNoteNavigation = true,
    openResource,
  } = props;
  const { imageActions, imageViewer } = useEditorImages(filePath);
  const store = useStore();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorViewRef = useRef<EditorView | null>(null);
  const [jsonStatus, setJsonStatus] = useState<JsonEditorStatus>({ state: "checking", count: 0 });
  const consumeMarkdownInsert = useMarkdownInsertRequest(filePath, paneId, isMarkdown, editorViewRef);
  const { initialPosition, initialSessionPosition, savePosition, saveSessionPosition } = useWorkspaceViewPosition(
    tabId,
    createFileWorkspaceItemKey(filePath),
  );
  const rememberSessionPosition = useCallback(() => {
    const view = editorViewRef.current;
    const position = view ? readEditorSessionPosition(view) : null;
    if (position) saveSessionPosition(position);
  }, [saveSessionPosition]);
  const schedulePositionCapture = useWorkspaceViewPositionCapture(rememberSessionPosition);
  const refreshViewState = useCallback(
    (update: ViewUpdate) => {
      if (update.docChanged || update.selectionSet || update.viewportChanged) schedulePositionCapture();
      if (!isJson) return;

      const lintResult = update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(setDiagnosticsEffect)),
      );
      if (lintResult) {
        const diagnostics: Array<{ message: string; from: number }> = [];
        forEachDiagnostic(update.state, (diagnostic, from) => {
          diagnostics.push({ message: diagnostic.message, from });
        });
        const first = diagnostics[0];
        setJsonStatus(
          first
            ? {
                state: "invalid",
                count: diagnostics.length,
                message: first.message,
                line: update.state.doc.lineAt(first.from).number,
              }
            : { state: "valid", count: 0 },
        );
      } else if (update.docChanged) {
        setJsonStatus((current) => (current.state === "checking" ? current : { state: "checking", count: 0 }));
      }
    },
    [isJson, schedulePositionCapture],
  );
  useEffect(() => {
    if (!isJson) return;
    setJsonStatus({ state: "checking", count: 0 });
  }, [filePath, isJson]);
  const formatJson = useCallback(() => {
    const view = editorViewRef.current;
    if (view) formatJsonDocument(view);
  }, []);
  const minifyJson = useCallback(() => {
    const view = editorViewRef.current;
    if (view) minifyJsonDocument(view);
  }, []);
  const foldJson = useCallback(() => {
    const view = editorViewRef.current;
    if (view) foldAllJson(view);
  }, []);
  const unfoldJson = useCallback(() => {
    const view = editorViewRef.current;
    if (view) unfoldAllJson(view);
  }, []);
  const goToJsonError = useCallback((line: number) => {
    const view = editorViewRef.current;
    if (view) focusEditorLine(view, line);
  }, []);
  useLayoutEffect(
    () => () => {
      if (!tabId) return;
      const view = editorViewRef.current;
      if (view) {
        savePosition({
          kind: "editor",
          doc: view.state.doc,
          selection: view.state.selection,
          scroll: view.scrollSnapshot(),
        });
        rememberSessionPosition();
      }
    },
    [savePosition, tabId, rememberSessionPosition],
  );
  const historyCompartment = useMemo(() => new Compartment(), []);
  const historyExtension = useMemo(
    () => [historyCompartment.of(history()), externalEditorChanges(() => editorViewRef.current)],
    [historyCompartment],
  );
  const instanceId = useId();
  const setFileBuffers = useSetAtom(fileBuffersByPathAtom);
  const setFileSaveStates = useSetAtom(fileSaveStatesByPathAtom);
  const activateWorkspacePane = useSetAtom(activateWorkspacePaneAtom);
  const notify = useSetAtom(addNotificationAtom);
  const requestFileTreeReload = useSetAtom(reloadRevisionAtom);
  const { saveRename, stopRenaming } = useFileRename();
  const saveRenameRef = useRef(saveRename);
  const stopRenamingRef = useRef(stopRenaming);
  saveRenameRef.current = saveRename;
  stopRenamingRef.current = stopRenaming;
  const openOverlay = useSetAtom(openEditorOverlayAtom);
  const closeOverlay = useSetAtom(closeEditorOverlayAtom);
  const routeOverlayHotkey = useSetAtom(routeEditorOverlayHotkeyAtom);
  const { queueAutoSave } = useObimEditor(filePath);
  const editorTextAtom = useMemo(() => createEditorTextAtom(filePath), [filePath]);
  const text = useAtomValue(editorTextAtom);
  const pdfLinkEditGate = useAtomValue(pdfLinkEditGateAtom);

  // The edit gate also rejects controlled replacements. If the buffer changed
  // while locked, reconcile the current value once the workspace is ready.
  useLayoutEffect(() => {
    if (!isWorkspaceTransitionActive() || editorViewRef.current?.state.doc.toString() === text) return;
    const unsubscribe = store.sub(workspaceTransitionAtom, () => {
      if (store.get(workspaceTransitionAtom)) return;
      unsubscribe();
      const view = editorViewRef.current;
      const latest = store.get(fileBuffersByPathAtom)[filePath]?.editorText;
      if (!view || latest === undefined || view.state.doc.toString() === latest) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: latest },
        annotations: ExternalChange.of(true),
      });
    });
    return unsubscribe;
  }, [store, filePath, text]);

  const focusRequest = useAtomValue(editorFocusRequestAtom);
  const setFocusRequest = useSetAtom(editorFocusRequestAtom);
  const subtaskRequest = useAtomValue(editorSubtaskRequestAtom);
  const setSubtaskRequest = useSetAtom(editorSubtaskRequestAtom);
  const handledSubtaskRequestRef = useRef<typeof subtaskRequest>(null);
  const headingRequest = useAtomValue(editorHeadingRequestAtom);
  const setHeadingRequest = useSetAtom(editorHeadingRequestAtom);
  const handledHeadingRequestRef = useRef<typeof headingRequest>(null);
  const renamingRequest = useAtomValue(renamingRequestAtom);
  const handledTitleEditRequestRef = useRef<RenamingRequest | null>(null);
  const titleEditRequestRevisionRef = useRef(0);
  const owner = `${instanceId}:${paneId}:${filePath}`;
  const renameTitle = useCallback(
    async (title: string) => (await saveRenameRef.current(filePath, title)).success,
    [filePath],
  );
  const consumeTitleEditRequest = useCallback(() => stopRenamingRef.current(filePath), [filePath]);
  const dailyNoteDirectory = useAtomValue(dailyNoteDirectoryAtom);
  const dailyNoteDate = useMemo(() => {
    if (!isMarkdown || dailyNoteDirectory === null) return undefined;
    try {
      return (
        dailyNoteDateFromPath(getRelativePathFromPath(filePath, getWorkspacePath()), dailyNoteDirectory) ?? undefined
      );
    } catch {
      return undefined;
    }
  }, [dailyNoteDirectory, filePath, isMarkdown]);
  // Mount the daily header in the editor's commit so its first paint reserves the full header.
  const [dailyHeader, setDailyHeader] = useState<{ target: HTMLElement; content: ReactNode } | null>(null);
  const renderDailyHeader = useCallback((target: HTMLElement, content: ReactNode) => {
    setDailyHeader((current) => (content ? { target, content } : current?.target === target ? null : current));
  }, []);
  const noteHeader = useMemo(
    () =>
      createNoteHeaderExtension(
        getFilenameNoExtFromPath(filePath),
        renameTitle,
        consumeTitleEditRequest,
        dailyNoteDate,
        dailyNoteDate ? renderDailyHeader : undefined,
      ),
    [consumeTitleEditRequest, dailyNoteDate, filePath, renameTitle, renderDailyHeader],
  );
  const overlay = useMemo<EditorOverlayPort>(
    () => ({
      open: (request) => openOverlay({ ...request, notePath: filePath }),
      close: closeOverlay,
      hotkey: (overlayOwner, key) => routeOverlayHotkey({ owner: overlayOwner, key }),
    }),
    [closeOverlay, filePath, openOverlay, routeOverlayHotkey],
  );
  const openExternal = useCallback(
    async (url: string) => {
      try {
        const result = await window.api.openExternalLink(url);
        if (!result.success) throw new Error(result.error || "Could not open this link.");
      } catch (error) {
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.ERROR,
          title: "Could not open link",
          message: error instanceof Error ? error.message : "Could not open this link.",
          timestamp: Date.now(),
        });
      }
    },
    [notify],
  );

  const activatePane = useCallback(() => {
    activateWorkspacePane(paneId);
  }, [activateWorkspacePane, paneId]);
  const onFilesCreated = useCallback(() => {
    requestFileTreeReload((revision) => revision + 1);
  }, [requestFileTreeReload]);

  const openEditorResource = useCallback(
    (destination: string) => {
      if (!destination.startsWith("#")) return openResource(destination);
      if (!canLinkToSections(filePath)) {
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.INFO,
          title: "Section links unavailable",
          message: SECTION_LINK_FILENAME_MESSAGE,
          timestamp: Date.now(),
        });
        return;
      }
      const view = editorViewRef.current;
      if (view && !navigateToHeading(view, destination)) {
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.INFO,
          title: "Section not found",
          message: `No heading matches ${destination} in this note.`,
          timestamp: Date.now(),
        });
      }
    },
    [filePath, notify, openResource],
  );
  const openWikiResource = useCallback(
    (destination: string) =>
      openEditorResource(
        isPdfReferenceDestination(destination)
          ? destination
          : (resolveWikiNoteWorkspacePath(destination, store.get(fileTreeAtom)) ?? destination),
      ),
    [openEditorResource, store],
  );
  const hoverPdfReference = useCallback(
    (destination: string | null) => dispatchPdfReferenceHover({ owner, notePath: filePath, destination }),
    [filePath, owner],
  );
  const canonicalizeWikiResource = useCallback(
    (destination: string) => canonicalWikiNoteTarget(destination, store.get(fileTreeAtom)),
    [store],
  );

  const linkStatus = useMemo<LinkStatusPort>(
    () => ({
      resolve: (destination, syntax) => {
        const conflict =
          (syntax === "markdown" || isPdfReferenceDestination(destination)) &&
          pdfLinkConflict(store.get(fileBuffersByPathAtom)[filePath], destination);
        return conflict
          ? { status: "ambiguous", matches: conflict.candidates.length, target: destination }
          : resolveWorkspaceLinkStatus(destination, syntax, store.get(fileTreeAtom), filePath);
      },
      subscribe: (listener) => {
        const tree = store.sub(fileTreeAtom, listener);
        let conflicts = store.get(fileBuffersByPathAtom)[filePath]?.pdfLinkConflicts;
        const buffers = store.sub(fileBuffersByPathAtom, () => {
          const next = store.get(fileBuffersByPathAtom)[filePath]?.pdfLinkConflicts;
          if (next !== conflicts) {
            conflicts = next;
            listener();
          }
        });
        return () => {
          tree();
          buffers();
        };
      },
    }),
    [filePath, store],
  );

  const extensions = useMemo(
    () =>
      createEditorExtensions({
        isMarkdown,
        isJson,
        owner,
        overlay,
        notify,
        openResource: openEditorResource,
        onHoverPdfReference: hoverPdfReference,
        openWikiResource,
        canonicalizeWikiResource,
        linkStatus,
        openExternal,
        noteHeader,
        onFilesCreated,
        imageActions,
      }),
    [
      imageActions,
      filePath,
      isJson,
      isMarkdown,
      noteHeader,
      notify,
      onFilesCreated,
      openExternal,
      openEditorResource,
      hoverPdfReference,
      openWikiResource,
      canonicalizeWikiResource,
      linkStatus,
      overlay,
      owner,
    ],
  );
  const configuredExtensions = useMemo(() => [historyExtension, ...extensions], [extensions, historyExtension]);

  const dispatchPendingTitleEditRequest = useCallback(
    (view: EditorView) => {
      if (
        renamingRequest?.target !== "note-header" ||
        renamingRequest.filePath !== filePath ||
        handledTitleEditRequestRef.current === renamingRequest
      ) {
        return;
      }

      handledTitleEditRequestRef.current = renamingRequest;
      titleEditRequestRevisionRef.current += 1;
      view.dispatch({ effects: requestNoteTitleEditEffect.of(titleEditRequestRevisionRef.current) });
    },
    [filePath, renamingRequest],
  );

  const dispatchPendingHeadingRequest = useCallback(
    (view: EditorView) => {
      if (
        !headingRequest ||
        headingRequest.filePath !== filePath ||
        headingRequest.paneId !== paneId ||
        handledHeadingRequestRef.current === headingRequest
      )
        return;
      handledHeadingRequestRef.current = headingRequest;
      if (!navigateToHeading(view, headingRequest.fragment)) {
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.INFO,
          title: "Section not found",
          message: `No heading matches ${headingRequest.fragment} in this note.`,
          timestamp: Date.now(),
        });
      }
      setHeadingRequest((current) => (current === headingRequest ? null : current));
    },
    [filePath, headingRequest, notify, paneId, setHeadingRequest],
  );

  useEffect(() => {
    const view = editorViewRef.current;
    if (view) dispatchPendingHeadingRequest(view);
  }, [dispatchPendingHeadingRequest]);

  const dispatchPendingSubtaskRequest = useCallback(
    (view: EditorView) => {
      if (
        !subtaskRequest ||
        subtaskRequest.filePath !== filePath ||
        subtaskRequest.paneId !== paneId ||
        handledSubtaskRequestRef.current === subtaskRequest
      )
        return;
      handledSubtaskRequestRef.current = subtaskRequest;
      const from = resolveTaskNoteSubtask(view.state.doc.toString(), subtaskRequest.target);
      if (from !== null) focusEditorLine(view, view.state.doc.lineAt(from).number);
      else
        notify({
          id: crypto.randomUUID(),
          level: NotificationLevel.INFO,
          title: "Subtask not found",
          message: "This checkbox changed since the board was loaded. Refresh the board and try again.",
          timestamp: Date.now(),
        });
      setSubtaskRequest((current) => (current === subtaskRequest ? null : current));
    },
    [subtaskRequest, filePath, paneId, notify, setSubtaskRequest],
  );
  useEffect(() => {
    if (editorViewRef.current) dispatchPendingSubtaskRequest(editorViewRef.current);
  }, [dispatchPendingSubtaskRequest]);

  const handleCreateEditor = useCallback(
    (view: EditorView) => {
      editorViewRef.current = view;
      if (initialPosition?.kind === "editor") {
        const clamp = (position: number) => Math.min(position, view.state.doc.length);
        const selection = EditorSelection.create(
          initialPosition.selection.ranges.map((range) =>
            EditorSelection.range(clamp(range.anchor), clamp(range.head)),
          ),
          initialPosition.selection.mainIndex,
        );
        view.dispatch({
          selection,
          effects: initialPosition.doc.eq(view.state.doc)
            ? initialPosition.scroll
            : EditorView.scrollIntoView(selection.main.head, { y: "start" }),
        });
      } else if (initialSessionPosition?.kind === "editor") {
        restoreEditorSessionPosition(view, initialSessionPosition);
      }
      dispatchPendingTitleEditRequest(view);
      dispatchPendingHeadingRequest(view);
      dispatchPendingSubtaskRequest(view);
      consumeMarkdownInsert(view);
      if (isJson) {
        setJsonStatus({ state: "checking", count: 0 });
        forceLinting(view);
      }
    },
    [
      initialPosition,
      initialSessionPosition,
      consumeMarkdownInsert,
      dispatchPendingHeadingRequest,
      dispatchPendingTitleEditRequest,
      dispatchPendingSubtaskRequest,
      isJson,
    ],
  );

  useEffect(() => {
    const view = editorViewRef.current;
    if (view) dispatchPendingTitleEditRequest(view);
  }, [dispatchPendingTitleEditRequest]);

  const publishLocalText = useCallback(
    (value: string) => {
      setFileBuffers((current) => {
        const previous = current[filePath] ?? { savedText: value, editorText: value };
        return {
          ...current,
          [filePath]: { ...previous, editorText: value },
        };
      });
      setFileSaveStates((current) => ({
        ...current,
        [filePath]: current[filePath]?.phase === "conflict" ? current[filePath] : { phase: "dirty" },
      }));
      queueAutoSave(filePath, value);
    },
    [filePath, queueAutoSave, setFileBuffers, setFileSaveStates],
  );

  // @uiw delays incoming values while its onChange callback is active.
  // Publish through onUpdate so a queued value cannot overwrite later typing.
  const handleUpdate = useCallback(
    (update: ViewUpdate) => {
      if (update.docChanged && update.transactions.some((tr) => tr.docChanged && !tr.annotation(ExternalChange))) {
        publishLocalText(update.state.doc.toString());
      }
      refreshViewState(update);
    },
    [publishLocalText, refreshViewState],
  );

  useEffect(() => {
    const view = editorViewRef.current;
    if (view) resetEditorHistory(view, historyCompartment);
  }, [fileId, historyCompartment]);

  useEffect(() => {
    if (focusRequest?.filePath !== filePath || focusRequest.paneId !== paneId) return;

    const editorElement = containerRef.current?.querySelector<HTMLElement>(".cm-editor");
    if (editorElement) {
      const view = EditorView.findFromDOM(editorElement);
      if (view && focusRequest.position !== undefined)
        view.dispatch({
          selection: { anchor: Math.min(focusRequest.position, view.state.doc.length) },
          scrollIntoView: true,
        });
      view?.focus();
      if (view) setFocusRequest((current) => (current === focusRequest ? null : current));
    }
  }, [filePath, focusRequest, paneId, setFocusRequest]);

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isShortcut("find-note", event)) {
        return;
      }

      const pane = containerRef.current?.closest(".pane-column");
      const target = event.target;
      if (!pane || !(target instanceof Node) || !pane.contains(target)) return;
      if (target instanceof HTMLElement && target.closest("input, textarea, select, [contenteditable='true']")) return;

      const editorElement = containerRef.current?.querySelector<HTMLElement>(".cm-editor");
      const view = editorElement ? EditorView.findFromDOM(editorElement) : null;
      if (!view) return;

      event.preventDefault();
      toggleEditorFindPanel(view);
    };

    window.addEventListener("keydown", handleFindShortcut);
    return () => window.removeEventListener("keydown", handleFindShortcut);
  }, []);

  return (
    <div
      ref={containerRef}
      className={`flex h-full${dailyNoteDate && dailyNoteNavigation ? " daily-note-editor" : ""}`}
      onMouseDownCapture={activatePane}
      onScrollCapture={schedulePositionCapture}
    >
      {dailyNoteDate && dailyNoteDirectory !== null && dailyNoteNavigation && (
        <DailyNoteFileNavigation date={dailyNoteDate} directory={dailyNoteDirectory} paneId={paneId} tabId={tabId} />
      )}
      {dailyHeader && createPortal(dailyHeader.content, dailyHeader.target)}
      {imageViewer}
      <div className="editor-pane-shell" ref={autoHideScrollbar}>
        {isJson ? (
          <JsonEditorToolbar
            status={jsonStatus}
            onFormat={formatJson}
            onMinify={minifyJson}
            onFoldAll={foldJson}
            onUnfoldAll={unfoldJson}
            onGoToError={goToJsonError}
          />
        ) : null}
        <div className={isJson ? "cm-window json-editor-window" : "cm-window"} style={{ width: "100%" }}>
          <CodeMirror
            value={text}
            editable={!pdfLinkEditGate}
            readOnly={pdfLinkEditGate}
            onCreateEditor={handleCreateEditor}
            onUpdate={handleUpdate}
            basicSetup={isJson ? jsonEditorBasicSetup : editorBasicSetup}
            extensions={configuredExtensions}
            theme="none"
            className={cn(
              "editor-comp [--font-mono:var(--font-editor-mono)]",
              isJson && "json-editor-comp",
              isMarkdown && "markdown-editor-comp [--editor-content-font:var(--font-mono)]",
            )}
          />
        </div>
      </div>
    </div>
  );
});

export default ObimEditor;
