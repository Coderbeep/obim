import { IconFilePlus, IconFolderPlus, IconPlus, IconSearch } from "@pierre/icons";
import { memo, useId, useLayoutEffect, useRef, useState, type JSX } from "react";

import { useDirectoryCreate } from "../fileActions";
import { useFileCreate } from "../useFileCreate";
import { ACTION_LABELS } from "@renderer/shared/actionLabels";
import { IconButton } from "@renderer/shared/ui/IconButton";

import { WorkspaceSwitcher } from "./WorkspaceSwitcher";
import { ExplorerSortMenu } from "./ExplorerSortMenu";

export const FileExplorerHeader = memo(function FileExplorerHeader({
  onSearch,
  workspaceName = "Workspace",
  workspacePath,
  onWorkspaceSelected,
  allDirectoriesExpanded = false,
  onToggleAllDirectories,
}: {
  onSearch: () => void;
  workspaceName?: string;
  workspacePath?: string;
  onWorkspaceSelected?: () => void;
  allDirectoriesExpanded?: boolean;
  onToggleAllDirectories?: () => void;
}): JSX.Element {
  return (
    <div className="file-explorer-toolbar">
      {workspacePath ? (
        <WorkspaceSwitcher
          workspaceName={workspaceName}
          workspacePath={workspacePath}
          onWorkspaceSelected={onWorkspaceSelected}
        />
      ) : (
        <div className="file-explorer-workspace">
          <span className="file-explorer-workspace-name">{workspaceName}</span>
        </div>
      )}
      <div className="file-explorer-toolbar-actions">
        <IconButton variant="ghost" icon={IconSearch} label="Search files" onClick={onSearch} />
        <ExplorerSortMenu
          allDirectoriesExpanded={allDirectoriesExpanded}
          onToggleAllDirectories={onToggleAllDirectories}
        />
      </div>
    </div>
  );
});

export const FileExplorerActions = () => {
  const { createNewFile } = useFileCreate();
  const { createDirectory } = useDirectoryCreate();
  const [open, setOpen] = useState(false);
  const optionsId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);
  const focusFirstAction = useRef(false);
  const restoreFocus = useRef(false);

  useLayoutEffect(() => {
    if (open) {
      if (focusFirstAction.current) firstAction.current?.focus();
      focusFirstAction.current = false;
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus();
    }
  }, [open]);

  const close = () => {
    restoreFocus.current = true;
    setOpen(false);
  };

  return (
    <div
      className="file-explorer-section-actions"
      role="group"
      aria-label="File actions"
      data-open={open}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse" && !open) {
          focusFirstAction.current = trigger.current === document.activeElement;
          setOpen(true);
        }
      }}
      onPointerLeave={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) setOpen(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <span inert={open} aria-hidden={open}>
        <IconButton
          ref={trigger}
          variant="ghost"
          icon={IconPlus}
          label="Create"
          className="file-explorer-create-trigger"
          aria-expanded={open}
          aria-controls={optionsId}
          onClick={() => {
            focusFirstAction.current = true;
            setOpen(true);
          }}
        />
      </span>
      <div id={optionsId} className="file-explorer-create-options" inert={!open} aria-hidden={!open}>
        <IconButton
          ref={firstAction}
          variant="ghost"
          icon={IconFilePlus}
          label={ACTION_LABELS.newNote}
          onClick={() => {
            close();
            void createNewFile();
          }}
        />
        <IconButton
          variant="ghost"
          icon={IconFolderPlus}
          label={ACTION_LABELS.newFolder}
          onClick={() => {
            close();
            void createDirectory();
          }}
        />
      </div>
    </div>
  );
};
