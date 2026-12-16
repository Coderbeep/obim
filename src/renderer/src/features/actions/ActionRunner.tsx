import { IconArrowLeftBar, IconFolder, IconSearch, IconTerminal, IconX } from "@pierre/icons";
import { useKeyboardShortcuts } from "@renderer/shared/keyboardShortcuts";
import { shortcutBindings, shortcutLabel } from "@shared/keyboard-shortcuts";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getWorkspacePath } from "@renderer/config";
import { useDailyNoteOpen } from "@renderer/features/daily-notes/useDailyNoteOpen";
import {
  useDirectoryCreate,
  useFileCopy,
  useFileRemove,
  useManageFileBookmark,
} from "@renderer/features/files/fileActions";
import { useFileCreate } from "@renderer/features/files/useFileCreate";
import { useFileMove, useFileRename } from "@renderer/features/files/fileMoveActions";
import { useFileOpenInNewPane } from "@renderer/features/files/useFileOpenInNewPane";
import { useNotePdfExport } from "@renderer/features/files/useNotePdfExport";
import { revealInSystemFileManager } from "@renderer/features/files/workspaceFileService";
import { useGitActionCommands } from "@renderer/features/git/useGitActionCommands";
import { Notifications } from "@renderer/features/notifications/notifications";
import { SearchHighlightedText, SearchKeyHint } from "@renderer/features/search/SearchUi";
import { useListKeyboardNavigation } from "@renderer/features/search/useListKeyboardNavigation";
import { Button } from "@renderer/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@renderer/shared/ui/dialog";
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyMedia } from "@renderer/shared/ui/empty";
import { Kbd } from "@renderer/shared/ui/kbd";
import { Input } from "@renderer/shared/ui/input";
import { actionRunnerRequestAtom } from "@renderer/store/actionRunnerStore";
import { settingsDialogOpenRequestAtom, shortcutHelpOpenAtom } from "@renderer/store/appSessionStore";
import { bookmarksAtom } from "@renderer/store/bookmarkStore";
import { explorerSelectionPathsAtom, fileTreeAtom } from "@renderer/store/fileExplorerStore";
import { canEnterFocusModeAtom, focusModePaneIdAtom, toggleFocusModeAtom } from "@renderer/store/focusModeStore";
import { addNotificationAtom } from "@renderer/store/NotificationsStore";
import { isVisibleAtom } from "@renderer/store/SearchWindowStore";
import { activateWorkspaceResourceAtom } from "@renderer/store/workspaceActionStore";
import { activePaneIdAtom } from "@renderer/store/editorPaneStore";
import { markdownInsertRequestAtom } from "@renderer/store/markdownInsertStore";
import { pdfLinkEditGateAtom } from "@renderer/store/workspaceTransitionStore";
import { isMarkdownFile } from "@shared/mime-types";
import { currentFileAtom } from "@renderer/store/workspaceResourceStore";
import type { FileItem } from "@shared/file-item";
import { getPathWithoutFilename } from "@shared/pathUtils";
import { createTaskBoardWorkspaceItem } from "@shared/workspace";

import {
  ACTION_COMMAND_PURPOSES,
  createActionCommands,
  rankActionCommands,
  type ActionCommand,
} from "./actionCommands";
import { CreateTaskAction } from "./CreateTaskAction";
import { getMoveDestinations, getTargetsForDestination } from "./moveToFolder";
import { ImportArticleAction } from "./ImportArticleAction";

const targetSummary = (targets: readonly FileItem[]) => {
  if (targets.length === 1) return targets[0].filename;
  return `${targets.length} items`;
};

const destinationParent = (directory: FileItem) => {
  if (!directory.relativePath) return "Top level of this workspace";
  return getPathWithoutFilename(directory.relativePath) || "Workspace root";
};

const ActionRunner = () => {
  const store = useStore();
  const request = useAtomValue(actionRunnerRequestAtom);
  const activeFile = useAtomValue(currentFileAtom);
  const activePaneId = useAtomValue(activePaneIdAtom);
  const editBlocked = useAtomValue(pdfLinkEditGateAtom);
  const insertingRef = useRef(false);
  const canInsertMarkdown = Boolean(
    activeFile && !activeFile.isDirectory && isMarkdownFile(activeFile.mimeType, activeFile.path) && !editBlocked,
  );
  const focusModeActive = Boolean(useAtomValue(focusModePaneIdAtom));
  const canEnterFocusMode = useAtomValue(canEnterFocusModeAtom);
  const fileTree = useAtomValue(fileTreeAtom);
  const bookmarks = useAtomValue(bookmarksAtom);
  const setRequest = useSetAtom(actionRunnerRequestAtom);
  const notify = useSetAtom(addNotificationAtom);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const listRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const mouseNavigationRef = useRef(false);
  const { createNewFile } = useFileCreate();
  const { createDirectory } = useDirectoryCreate();
  const { copyManyToDirectory } = useFileCopy();
  const { remove } = useFileRemove();
  const openFileInNewPane = useFileOpenInNewPane();
  const { openNotePdfExport } = useNotePdfExport();
  const openDailyNote = useDailyNoteOpen();
  const { moveManyToDirectory } = useFileMove({
    withPdfNotes: request?.view === "move-to-folder" && request.withPdfNotes,
  });
  const { startRenaming } = useFileRename();
  const { addBookmark, removeBookmark } = useManageFileBookmark();
  const { currentlySelected, handleKeyDown, setCurrentlySelected, setMaxIndex } = useListKeyboardNavigation();
  const keyboardShortcuts = useKeyboardShortcuts();
  const shortcutText = (id: Parameters<typeof shortcutBindings>[0]) =>
    shortcutBindings(id, keyboardShortcuts)
      .map((binding) => shortcutLabel(binding, Boolean(window.config?.isMacOS)))
      .join(" · ");
  const primaryKey = window.config.isMacOS ? "⌘" : "Ctrl";
  const isMoveView = request?.view === "move-to-folder";

  const close = useCallback(() => {
    setRequest(null);
    setQuery("");
  }, [setRequest]);

  const gitCommands = useGitActionCommands({ activeFile, enabled: request?.view === "commands", close });

  const commands = createActionCommands({
    activeFile,
    canInsertMarkdown,
    insertMarkdown: (id) => {
      if (!activeFile) return;
      insertingRef.current = true;
      store.set(markdownInsertRequestAtom, { filePath: activeFile.path, paneId: activePaneId, id });
      close();
    },
    isActiveFileBookmarked: Boolean(activeFile && bookmarks.some((bookmark) => bookmark.path === activeFile.path)),
    primaryKey,
    shortcutLabels: {
      newNote: shortcutText("new-note"),
      searchFiles: shortcutText("search-files"),
      focusMode: shortcutText("focus-mode"),
    },
    focusModeActive,
    canEnterFocusMode,
    toggleFocusMode: () => {
      close();
      store.set(toggleFocusModeAtom);
    },
    createFolder: () => {
      close();
      return createDirectory();
    },
    createTask: () => setRequest({ view: "create-task", returnToCommands: true }),
    createNote: () => {
      close();
      return createNewFile();
    },
    openTodayDailyNote: () => {
      close();
      return openDailyNote(new Date());
    },
    importArticle: () => {
      setRequest({ view: "import-article", returnToCommands: true });
    },
    findFiles: () => {
      close();
      store.set(isVisibleAtom, true);
    },
    duplicateFile: (file) => {
      close();
      return copyManyToDirectory([file], getPathWithoutFilename(file.path));
    },
    moveFileToTrash: (file) => {
      close();
      return remove(file);
    },
    openFileInNewPane: (file) => {
      close();
      return openFileInNewPane(file);
    },
    openSettings: () => {
      close();
      store.set(settingsDialogOpenRequestAtom, (requestNumber) => requestNumber + 1);
    },
    openTaskBoard: () => {
      close();
      const item = createTaskBoardWorkspaceItem();
      store.set(activateWorkspaceResourceAtom, { item, resourceKey: item.key });
    },
    showKeyboardShortcuts: () => {
      close();
      window.setTimeout(() => store.set(shortcutHelpOpenAtom, true), 0);
    },
    exportNotePdf: (file) => {
      close();
      openNotePdfExport(file);
    },
    gitCommands,
    openMoveToFolder: (file) => {
      setQuery("");
      setRequest({ view: "move-to-folder", targets: [file], returnToCommands: true });
    },
    renameFile: (file) => {
      close();
      startRenaming(file.path, "file-header");
    },
    revealFile: (file) => {
      close();
      return revealInSystemFileManager(file.path);
    },
    toggleBookmark: (file, bookmarked) => {
      close();
      return bookmarked ? removeBookmark(file) : addBookmark(file);
    },
  });

  const commandResults = request?.view === "commands" ? rankActionCommands(commands, query) : [];
  const showCommandGroups = request?.view === "commands" && !query.trim();
  const commandGroups = showCommandGroups
    ? ACTION_COMMAND_PURPOSES.map((purpose) => ({
        purpose,
        commands: commandResults.filter((command) => command.purpose === purpose),
      })).filter(({ commands: groupedCommands }) => groupedCommands.length > 0)
    : [];
  const displayedCommandResults = showCommandGroups
    ? commandGroups.flatMap(({ commands: groupedCommands }) => groupedCommands)
    : commandResults;
  const commandResultIndexes = new Map(displayedCommandResults.map((command, index) => [command.id, index]));
  const destinationResults = useMemo(
    () =>
      request?.view === "move-to-folder"
        ? getMoveDestinations(fileTree, getWorkspacePath(), request.targets, query, request.withPdfNotes)
        : [],
    [fileTree, query, request],
  );
  const resultCount = isMoveView ? destinationResults.length : displayedCommandResults.length;

  const goBackOrClose = () => {
    if (request?.view !== "commands" && request?.returnToCommands) {
      setQuery("");
      setRequest({ view: "commands" });
      return;
    }
    close();
  };

  const runCommand = (command: ActionCommand) => {
    if (command.disabled) return;
    void command.perform();
  };

  const moveToDestination = async (destination: FileItem) => {
    if (request?.view !== "move-to-folder") return;
    const targets = getTargetsForDestination(request.targets, destination.path);
    if (!targets.length) {
      close();
      return;
    }

    close();
    try {
      const result = await moveManyToDirectory(targets, destination.path);
      const movedPaths = new Map(result.moved.map(({ file, movedPath }) => [file.path, movedPath]));
      const selectedPaths = store.get(explorerSelectionPathsAtom);
      if (selectedPaths.some((path) => movedPaths.has(path))) {
        store.set(
          explorerSelectionPathsAtom,
          selectedPaths.map((path) => movedPaths.get(path) ?? path),
        );
      }
      if (result.failures.length) {
        notify({
          id: crypto.randomUUID(),
          ...Notifications.FILE_MOVE_FAILED(result.moved.length, result.failures.length, result.failures[0].error),
          timestamp: Date.now(),
        });
      }
    } catch (error) {
      notify({
        id: crypto.randomUUID(),
        ...Notifications.FILE_MOVE_FAILED(0, targets.length, error instanceof Error ? error.message : String(error)),
        timestamp: Date.now(),
      });
    }
  };

  const handleKeyboardNavigation = (event: React.KeyboardEvent<HTMLInputElement>) => {
    const navigationKeys = ["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"];
    if (navigationKeys.includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      mouseNavigationRef.current = false;
      handleKeyDown(event.nativeEvent);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (isMoveView) {
        const destination = destinationResults[currentlySelected];
        if (destination) void moveToDestination(destination);
      } else {
        const command = displayedCommandResults[currentlySelected];
        if (command) runCommand(command);
      }
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      goBackOrClose();
      return;
    }

    if (event.key === "Backspace" && !query && request?.view !== "commands" && request?.returnToCommands) {
      event.preventDefault();
      goBackOrClose();
    }
  };

  useEffect(() => {
    setMaxIndex(resultCount - 1);
  }, [resultCount, setMaxIndex]);

  useEffect(() => {
    if (!mouseNavigationRef.current) {
      listRefs.current[currentlySelected]?.scrollIntoView?.({ behavior: "instant", block: "nearest" });
    }
  }, [currentlySelected]);

  useEffect(() => {
    if (!request) return;
    insertingRef.current = false;
    setQuery("");
    setCurrentlySelected(0);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [request, setCurrentlySelected]);

  if (!request) return null;
  if (request.view === "create-task") return <CreateTaskAction onClose={close} />;
  if (request.view === "import-article") return <ImportArticleAction onClose={close} />;

  const results = isMoveView ? destinationResults : displayedCommandResults;
  const moveTargets = request.view === "move-to-folder" ? request.targets : [];
  const renderCommand = (command: ActionCommand, index: number) => {
    const Icon = command.icon;
    return (
      <Button
        variant="ghost"
        key={command.id}
        id={`action-runner-result-${index}`}
        ref={(element) => {
          listRefs.current[index] = element;
        }}
        type="button"
        className="search-panel-result action-runner-result"
        data-selected={currentlySelected === index ? "true" : undefined}
        data-disabled={command.disabled ? "true" : undefined}
        aria-disabled={command.disabled || undefined}
        aria-selected={currentlySelected === index}
        role="option"
        onClick={() => runCommand(command)}
        onMouseMove={() => {
          mouseNavigationRef.current = true;
          setCurrentlySelected(index);
        }}
      >
        <span className="search-panel-file-icon">
          <Icon aria-hidden="true" />
        </span>
        <span className="search-panel-result-copy">
          <span className="search-panel-result-title">
            <SearchHighlightedText query={query} text={command.label} />
          </span>
          <span className="search-panel-result-path">
            <SearchHighlightedText query={query} text={command.description} />
          </span>
        </span>
        {command.shortcut ? <Kbd className="action-runner-shortcut">{command.shortcut}</Kbd> : null}
      </Button>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="search-panel action-runner translate-y-0"
        showCloseButton={false}
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          if (insertingRef.current) event.preventDefault();
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{isMoveView ? "Move to folder" : "Action menu"}</DialogTitle>
        </DialogHeader>

        <div className="search-panel-query-row ui-field">
          {isMoveView ? (
            <IconSearch className="search-panel-search-icon" aria-hidden="true" />
          ) : (
            <IconTerminal className="search-panel-search-icon" aria-hidden="true" />
          )}
          <span className="action-runner-context">
            {isMoveView ? (
              <>
                {request.returnToCommands ? (
                  <Button
                    variant="ghost"
                    type="button"
                    size="icon-xs"
                    onClick={goBackOrClose}
                    aria-label="Back to actions"
                  >
                    <IconArrowLeftBar aria-hidden="true" />
                  </Button>
                ) : null}
                <span>Move</span>
                <strong title={moveTargets.map((target) => target.relativePath).join(", ")}>
                  {targetSummary(moveTargets)}
                </strong>
              </>
            ) : (
              <>
                <span>Actions</span>
                {activeFile ? <strong title={activeFile.relativePath}>{activeFile.filename}</strong> : null}
              </>
            )}
          </span>
          <Input
            appearance="embedded"
            ref={inputRef}
            className="search-panel-input"
            value={query}
            onChange={(event) => {
              mouseNavigationRef.current = false;
              setQuery(event.currentTarget.value);
              setCurrentlySelected(0);
            }}
            onKeyDown={handleKeyboardNavigation}
            placeholder={isMoveView ? "Search folders…" : "Search actions…"}
            aria-label={isMoveView ? "Search destination folders" : "Search actions"}
            aria-autocomplete="list"
            aria-controls="action-runner-results"
            aria-expanded="true"
            aria-activedescendant={results[currentlySelected] ? `action-runner-result-${currentlySelected}` : undefined}
            role="combobox"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
          {query ? (
            <Button
              variant="ghost"
              type="button"
              size="icon-xs"
              onClick={() => {
                setQuery("");
                setCurrentlySelected(0);
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <IconX aria-hidden="true" />
            </Button>
          ) : (
            <SearchKeyHint>{isMoveView ? "Move" : shortcutText("action-menu")}</SearchKeyHint>
          )}
        </div>

        <div className="search-panel-results-shell action-runner-results-shell">
          {results.length ? (
            <>
              {isMoveView ? (
                <div className="search-panel-results-heading">
                  <span>{"Choose a destination"}</span>
                </div>
              ) : null}
              <div className="search-panel-results" id="action-runner-results" role="listbox">
                {isMoveView
                  ? destinationResults.map((directory, index) => (
                      <Button
                        variant="ghost"
                        key={directory.path}
                        id={`action-runner-result-${index}`}
                        ref={(element) => {
                          listRefs.current[index] = element;
                        }}
                        type="button"
                        className="search-panel-result action-runner-result"
                        data-selected={currentlySelected === index ? "true" : undefined}
                        aria-selected={currentlySelected === index}
                        role="option"
                        onClick={() => void moveToDestination(directory)}
                        onMouseMove={() => {
                          mouseNavigationRef.current = true;
                          setCurrentlySelected(index);
                        }}
                      >
                        <span className="search-panel-file-icon">
                          <IconFolder aria-hidden="true" />
                        </span>
                        <span className="search-panel-result-copy">
                          <span className="search-panel-result-title">
                            <SearchHighlightedText query={query} text={directory.filename} />
                          </span>
                          <span className="search-panel-result-path">
                            <SearchHighlightedText query={query} text={destinationParent(directory)} />
                          </span>
                        </span>
                      </Button>
                    ))
                  : showCommandGroups
                    ? commandGroups.map(({ commands: groupedCommands, purpose }) => {
                        const headingId = `action-runner-group-${purpose.toLocaleLowerCase().replaceAll(/[^a-z]+/gu, "-")}`;
                        return (
                          <section
                            key={purpose}
                            className="action-runner-command-group"
                            role="group"
                            aria-labelledby={headingId}
                          >
                            <div id={headingId} className="action-runner-command-group-heading">
                              {purpose}
                            </div>
                            {groupedCommands.map((command) =>
                              renderCommand(command, commandResultIndexes.get(command.id)!),
                            )}
                          </section>
                        );
                      })
                    : displayedCommandResults.map(renderCommand)}
              </div>
            </>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  {isMoveView ? <IconFolder aria-hidden="true" /> : <IconTerminal aria-hidden="true" />}
                </EmptyMedia>
                <EmptyTitle>{isMoveView ? "No folders found" : "No actions found"}</EmptyTitle>
                <EmptyDescription>
                  {isMoveView
                    ? "Try another folder name or path. Invalid destinations are hidden."
                    : "Try a command name or a related word."}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </div>

        <div className="search-panel-footer">
          <span className="search-panel-shortcuts">
            <span>
              <SearchKeyHint>↑↓</SearchKeyHint> Navigate
            </span>
            <span>
              <SearchKeyHint>↵</SearchKeyHint> {isMoveView ? "Move" : "Run"}
            </span>
            <span>
              <SearchKeyHint>esc</SearchKeyHint>{" "}
              {request.view !== "commands" && request.returnToCommands ? "Back" : "Close"}
            </span>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ActionRunner;
