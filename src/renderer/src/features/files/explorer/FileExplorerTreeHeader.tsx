import { IconFilePlus, IconFolderPlus, IconPlus, IconSearch } from "@pierre/icons";
import { memo, type JSX } from "react";

import { useDirectoryCreate, useFileCreate } from "../fileActions";
import { ACTION_LABELS } from "@renderer/shared/actionLabels";
import { IconButton } from "@renderer/shared/ui/IconButton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";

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
  return (
    <div className="file-explorer-section-actions" role="group" aria-label="File actions">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" icon={IconPlus} label="Create" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void createNewFile()}>
            <IconFilePlus aria-hidden="true" />
            {ACTION_LABELS.newNote}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void createDirectory()}>
            <IconFolderPlus aria-hidden="true" />
            {ACTION_LABELS.newFolder}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};
