import { Alert, AlertDescription } from "@renderer/shared/ui/alert";
import {
  IconArchived,
  IconBook,
  IconBug,
  IconCalendar,
  IconDesktop,
  IconEye,
  IconFileExport,
  IconFolder,
  IconFolders,
  IconGear,
  IconInfo,
  IconKey,
  IconLink,
  IconMinus,
  IconPlus,
  IconSearch,
  IconSidebarLeft,
  IconTerminal,
  IconThemes,
  IconTrash,
} from "@pierre/icons";
import { switchWorkspaceSafely } from "@renderer/features/files/workspaceTransition";
import { flattenDirectories } from "@renderer/features/actions/moveToFolder";
import { IconGitBranch } from "@renderer/shared/icons/IconGitBranch";
import { IconTaskBoard } from "@renderer/shared/icons/IconTaskBoard";
import { useTaskBoardHideCompletedAfterDays } from "@renderer/features/task-board/useTaskBoardHideCompletedAfterDays";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { ZoomInIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardShortcutSettings } from "./KeyboardShortcutSettings";
import { AppleCalendarSettings } from "./AppleCalendarSettings";
import { AppleRemindersSettings } from "./AppleRemindersSettings";
import { AgentTaskSettings } from "./AgentTaskSettings";
import { SettingsDropdownButton } from "./SettingsDropdownButton";
import { SettingsGroup, SettingsPage, SettingsRow } from "./SettingsPrimitives";

import {
  getDailyNoteCreationDirectory,
  getTaskBoardOpenMode,
  getTaskCreationDirectory,
  updateConfig,
} from "@renderer/config";
import { saveDirtyFileBuffers } from "@renderer/features/files/dirtyFileBuffers";
import { Button } from "@renderer/shared/ui/button";
import { Input } from "@renderer/shared/ui/input";
import { Switch } from "@renderer/shared/ui/switch";
import { SegmentedControl } from "@renderer/shared/ui/segmented-control";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@renderer/shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import {
  integrationsSettingsOpenRequestAtom,
  settingsDialogOpenRequestAtom,
  shortcutHelpOpenAtom,
} from "@renderer/store/appSessionStore";
import { fileTreeAtom } from "@renderer/store/fileExplorerStore";
import {
  DEFAULT_DAILY_NOTE_CREATION_DIRECTORY,
  DEFAULT_TASK_CREATION_DIRECTORY,
  type TaskBoardHideCompletedAfterDays,
  type WorkspaceStatus,
} from "@shared/config";
import type { FileItem } from "@shared/file-item";
import { getPdfNotesGroups } from "@shared/explorer-pdf-notes";
import { basename, getPathWithoutFilename, isPathWithinBase } from "@shared/pathUtils";

import { GitSettings } from "./GitSettings";
import {
  applySidebarPlacement,
  persistSidebarPlacement,
  useSidebarPlacement,
  type SidebarPlacement,
} from "./sidebarPlacement";
import { applyAppTheme, persistAppTheme, readAppTheme, type AppTheme } from "./theme";
import { useWindowControls } from "./useWindowControls";
import { useFocusModeLayout } from "./useFocusModeLayout";
import { focusPaneContent } from "./useFocusMode";
import { focusModeLayoutAtom, focusModePaneIdAtom } from "@renderer/store/focusModeStore";
import type { FocusModeLayout } from "@shared/config";

type SettingsSection =
  "task-board" | "integrations" | "mcp" | "about" | "appearance" | "backup" | "git" | "keyboard" | "workspace";

const NAV_GROUPS = ["Preferences", "Workspace", "Data", "Help"] as const;
const NAV_ITEMS = [
  {
    id: "appearance",
    label: "Appearance",
    group: "Preferences",
    icon: IconThemes,
    terms: "theme color window sidebar layout zoom interface scale panels focus zen panes tabs",
  },
  { id: "keyboard", label: "Shortcuts", group: "Preferences", icon: IconKey, terms: "keyboard keys bindings" },
  {
    id: "integrations",
    label: "Integrations",
    group: "Preferences",
    icon: IconLink,
    terms:
      "apple calendar events visible calendars month dots indicators event editing read only default destination apple reminders iphone icloud sync accounts lists",
  },
  {
    id: "workspace",
    label: "Workspace",
    group: "Workspace",
    icon: IconFolders,
    terms: "folder recent creation location",
  },
  {
    id: "task-board",
    label: "Task Board",
    group: "Workspace",
    icon: IconTaskBoard,
    terms: "tasks opening projects completed done hide week days",
  },
  {
    id: "mcp",
    label: "Obim MCP",
    group: "Workspace",
    icon: IconTerminal,
    terms: "agents agent codex mcp server tools tasks access configuration",
  },
  { id: "backup", label: "Backup & export", group: "Data", icon: IconFileExport, terms: "archive save copy" },
  { id: "git", label: "Version history", group: "Data", icon: IconGitBranch, terms: "git repository sync remote" },
  {
    id: "about",
    label: "About & help",
    group: "Help",
    icon: IconBook,
    terms: "version guide documentation support issues",
  },
] as const;

const SettingsNavButton = ({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: typeof IconThemes;
  label: string;
  onClick(): void;
}) => (
  <Button
    type="button"
    variant="ghost"
    size="sm"
    className="settings-nav-button"
    data-active={active ? "true" : undefined}
    aria-current={active ? "page" : undefined}
    onClick={onClick}
  >
    <Icon data-icon="inline-start" aria-hidden="true" />
    <span>{label}</span>
  </Button>
);

type CreationDirectory = FileItem & { pdfTitle?: string };
const workspaceDirectoryOptions = (items: readonly FileItem[]): CreationDirectory[] => {
  const pdfGroups = getPdfNotesGroups(items);
  return flattenDirectories(items)
    .map((directory) => {
      const pdf = pdfGroups.find((group) => isPathWithinBase(directory.path, group.notesDirectoryPath));
      return {
        ...directory,
        relativePath: directory.relativePath.replaceAll("\\", "/"),
        pdfTitle: pdf ? basename(pdf.pdfPath) : undefined,
      };
    })
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath));
};

const CreationFolderPicker = ({
  disabled = false,
  label,
  options,
  value,
  onChange,
}: {
  disabled?: boolean;
  label: string;
  options: readonly CreationDirectory[];
  value: string;
  onChange(value: string): void;
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const queryTokens = query.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
  const visibleOptions = options.filter((directory) => {
    const searchable =
      `${directory.filename} ${directory.relativePath} ${directory.pdfTitle ? `PDF notes ${directory.pdfTitle}` : ""}`.toLocaleLowerCase();
    return queryTokens.every((token) => searchable.includes(token));
  });
  const rootSearchable = "workspace root top level";
  const rootVisible = queryTokens.every((token) => rootSearchable.includes(token));
  const selectedDirectory = options.find((directory) => directory.relativePath === value);
  const selectedPath = !value
    ? "Workspace root"
    : selectedDirectory
      ? `${value}${selectedDirectory.pdfTitle ? " (PDF notes)" : ""}`
      : `${value} (folder unavailable)`;

  useEffect(() => {
    if (!open) return undefined;
    const frame = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery("");
      }}
    >
      <DropdownMenuTrigger asChild>
        <SettingsDropdownButton
          type="button"
          className="settings-folder-picker"
          aria-label={label}
          title={selectedPath}
          disabled={disabled}
        >
          {selectedPath}
        </SettingsDropdownButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="settings-folder-picker-menu">
        <div className="settings-folder-picker-header">
          <div className="ui-search-field settings-folder-picker-search">
            <IconSearch size={14} aria-hidden="true" />
            <Input
              density="compact"
              inset="leadingIcon"
              ref={searchInputRef}
              type="search"
              aria-label={`Search folders for ${label.toLocaleLowerCase()}`}
              placeholder="Search folders…"
              value={query}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  const options = event.currentTarget
                    .closest('[role="menu"]')
                    ?.querySelectorAll<HTMLElement>('[role="menuitemradio"]:not([data-disabled])');
                  const option = options?.[event.key === "ArrowDown" ? 0 : options.length - 1];
                  if (option) {
                    event.preventDefault();
                    option.focus();
                  }
                }
                if (event.key !== "Escape" && event.key !== "Tab") event.stopPropagation();
              }}
            />
          </div>
        </div>
        <div className="settings-folder-picker-list">
          {rootVisible || visibleOptions.length ? (
            <DropdownMenuRadioGroup
              value={value}
              onValueChange={(directory) => {
                setQuery("");
                onChange(directory);
              }}
            >
              {rootVisible ? (
                <DropdownMenuRadioItem value="" className="settings-folder-picker-option">
                  <IconFolder aria-hidden="true" />
                  <span className="settings-folder-picker-option-copy">
                    <strong>Workspace root</strong>
                  </span>
                </DropdownMenuRadioItem>
              ) : null}
              {visibleOptions.map((directory) => {
                const detail = directory.pdfTitle
                  ? `PDF notes · ${directory.pdfTitle}`
                  : getPathWithoutFilename(directory.relativePath);
                return (
                  <DropdownMenuRadioItem
                    key={directory.path}
                    value={directory.relativePath}
                    className="settings-folder-picker-option"
                    title={directory.relativePath}
                  >
                    <IconFolder aria-hidden="true" />
                    <span className="settings-folder-picker-option-copy">
                      <strong>{directory.filename}</strong>
                      {detail ? <small>{detail}</small> : null}
                    </span>
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          ) : (
            <p className="settings-folder-picker-empty">No matching folders</p>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const SettingsDialog = () => {
  const store = useStore();
  const fileTree = useAtomValue(fileTreeAtom);
  const settingsDialogOpenRequest = useAtomValue(settingsDialogOpenRequestAtom);
  const integrationsSettingsOpenRequest = useAtomValue(integrationsSettingsOpenRequestAtom);
  const setShortcutHelpOpen = useSetAtom(shortcutHelpOpenAtom);
  const [open, setOpen] = useState(false);
  const settingsTriggerRef = useRef<HTMLButtonElement>(null);
  const handledSettingsDialogOpenRequest = useRef(settingsDialogOpenRequest);
  const handledIntegrationsSettingsOpenRequest = useRef(integrationsSettingsOpenRequest);

  useEffect(() => {
    if (settingsDialogOpenRequest === handledSettingsDialogOpenRequest.current) return;
    handledSettingsDialogOpenRequest.current = settingsDialogOpenRequest;
    if (!open) settingsTriggerRef.current?.click();
  }, [settingsDialogOpenRequest, open]);
  useEffect(() => {
    if (integrationsSettingsOpenRequest === handledIntegrationsSettingsOpenRequest.current) return;
    handledIntegrationsSettingsOpenRequest.current = integrationsSettingsOpenRequest;
    if (!window.config.isMacOS) return;
    setSection("integrations");
    setNavigationQuery("");
    if (!open) settingsTriggerRef.current?.click();
  }, [integrationsSettingsOpenRequest, open]);
  const [taskOpenMode, setTaskOpenMode] = useState<"tab" | "hover">("tab");
  const [taskOpenModeError, setTaskOpenModeError] = useState(false);
  const [savingTaskOpenMode, setSavingTaskOpenMode] = useState(false);
  useEffect(() => {
    void getTaskBoardOpenMode().then(setTaskOpenMode);
  }, []);
  const selectTaskOpenMode = async (mode: "tab" | "hover") => {
    if (savingTaskOpenMode) return;
    setSavingTaskOpenMode(true);
    setTaskOpenModeError(false);
    try {
      await updateConfig("taskBoardOpenMode", mode);
      setTaskOpenMode(mode);
    } catch {
      setTaskOpenModeError(true);
    } finally {
      setSavingTaskOpenMode(false);
    }
  };
  const hideCompletedAfterDays = useTaskBoardHideCompletedAfterDays();
  const [completedTaskSaveError, setCompletedTaskSaveError] = useState(false);
  const [savingCompletedTaskVisibility, setSavingCompletedTaskVisibility] = useState(false);
  const completedTaskSavePending = useRef(false);
  const selectCompletedTaskVisibility = async (days: TaskBoardHideCompletedAfterDays) => {
    if (completedTaskSavePending.current || days === hideCompletedAfterDays) return;
    completedTaskSavePending.current = true;
    setSavingCompletedTaskVisibility(true);
    setCompletedTaskSaveError(false);
    try {
      await updateConfig("taskBoardHideCompletedAfterDays", days);
    } catch {
      setCompletedTaskSaveError(true);
    } finally {
      completedTaskSavePending.current = false;
      setSavingCompletedTaskVisibility(false);
    }
  };
  const [section, setSection] = useState<SettingsSection>("appearance");
  const [navigationQuery, setNavigationQuery] = useState("");
  const visibleNavItems = NAV_ITEMS.filter(
    (item) =>
      (item.id !== "integrations" || window.config.isMacOS) &&
      `${item.label} ${item.group} ${item.terms}`
        .toLocaleLowerCase()
        .includes(navigationQuery.trim().toLocaleLowerCase()),
  );
  const [theme, setTheme] = useState<AppTheme>(readAppTheme);
  const [themeSaveError, setThemeSaveError] = useState(false);
  const themeSaveRequestRef = useRef(0);
  const focusModeLayout = useFocusModeLayout();
  const setFocusModeLayout = useSetAtom(focusModeLayoutAtom);
  const [savingFocusModeLayout, setSavingFocusModeLayout] = useState(false);
  const [focusModeLayoutSaveError, setFocusModeLayoutSaveError] = useState(false);
  const focusModeLayoutSavePending = useRef(false);
  const sidebarPlacement = useSidebarPlacement();
  const [sidebarPlacementSaveError, setSidebarPlacementSaveError] = useState(false);
  const sidebarPlacementSaveRequestRef = useRef(0);
  const [zoomFactor, setZoomFactor] = useState(() => window.config.getZoomFactorSync?.() ?? 1);
  const [savingZoom, setSavingZoom] = useState(false);
  const [zoomMessage, setZoomMessage] = useState<string | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceStatus>(
    () => window.config.getWorkspaceStatusSync?.() ?? { status: "unconfigured" },
  );
  const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>(
    () => window.config.getRecentWorkspacesSync?.() ?? [],
  );
  const [workspaceMessage, setWorkspaceMessage] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [helpMessage, setHelpMessage] = useState<string | null>(null);
  const [workspaceBusyAction, setWorkspaceBusyAction] = useState<"backup" | "switch" | null>(null);
  const workspaceActionPending = useRef(false);
  const [removingWorkspacePath, setRemovingWorkspacePath] = useState<string | null>(null);
  const [taskCreationDirectory, setTaskCreationDirectory] = useState(DEFAULT_TASK_CREATION_DIRECTORY);
  const [dailyNoteCreationDirectory, setDailyNoteCreationDirectory] = useState(DEFAULT_DAILY_NOTE_CREATION_DIRECTORY);
  const [creationDirectoryMessage, setCreationDirectoryMessage] = useState<string | null>(null);
  const [savingCreationDirectory, setSavingCreationDirectory] = useState({ dailyNote: false, task: false });
  const windowControls = useWindowControls();
  const appVersion = window.config.getAppVersionSync?.() ?? "development";
  const directoryOptions = useMemo(() => workspaceDirectoryOptions(fileTree), [fileTree]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([getTaskCreationDirectory(), getDailyNoteCreationDirectory()]).then(
      ([taskDirectory, dailyNoteDirectory]) => {
        if (cancelled) return;
        setTaskCreationDirectory(taskDirectory);
        setDailyNoteCreationDirectory(dailyNoteDirectory);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const selectTheme = (nextTheme: AppTheme) => {
    const requestId = ++themeSaveRequestRef.current;
    setTheme(nextTheme);
    applyAppTheme(nextTheme);
    setThemeSaveError(false);
    void persistAppTheme(nextTheme).catch((error) => {
      console.error("Unable to save color theme:", error);
      if (themeSaveRequestRef.current === requestId) setThemeSaveError(true);
    });
  };
  const selectFocusModeLayout = async (layout: FocusModeLayout) => {
    if (focusModeLayoutSavePending.current || layout === focusModeLayout) return;
    focusModeLayoutSavePending.current = true;
    setSavingFocusModeLayout(true);
    setFocusModeLayoutSaveError(false);
    try {
      await updateConfig("focusModeLayout", layout);
      setFocusModeLayout(layout);
    } catch {
      setFocusModeLayoutSaveError(true);
    } finally {
      focusModeLayoutSavePending.current = false;
      setSavingFocusModeLayout(false);
    }
  };
  const selectSidebarPlacement = (nextPlacement: SidebarPlacement) => {
    const requestId = ++sidebarPlacementSaveRequestRef.current;
    applySidebarPlacement(nextPlacement);
    setSidebarPlacementSaveError(false);
    void persistSidebarPlacement(nextPlacement).catch((error) => {
      console.error("Unable to save sidebar placement:", error);
      if (sidebarPlacementSaveRequestRef.current === requestId) setSidebarPlacementSaveError(true);
    });
  };
  const selectWindowControlsVisibility = (visible: boolean) => {
    void windowControls.updateVisibility(visible).catch((error) => {
      console.error("Unable to update window controls visibility:", error);
    });
  };
  const updateZoom = async (next: number) => {
    if (savingZoom || next === zoomFactor) return;
    setSavingZoom(true);
    setZoomMessage(null);
    try {
      const saved = await window.config.setZoomFactor(next);
      setZoomFactor(saved);
    } catch (error) {
      setZoomMessage(error instanceof Error ? error.message : "The zoom level could not be changed.");
    } finally {
      setSavingZoom(false);
    }
  };
  const saveCreationDirectory = async (kind: "dailyNote" | "task", nextDirectory: string) => {
    const key = kind === "task" ? "taskCreationDirectory" : "dailyNoteCreationDirectory";
    const selected = kind === "task" ? taskCreationDirectory : dailyNoteCreationDirectory;
    if (savingCreationDirectory[kind] || nextDirectory === selected) return;
    setSavingCreationDirectory((current) => ({ ...current, [kind]: true }));
    setCreationDirectoryMessage(null);
    try {
      await updateConfig(key, nextDirectory);
      if (kind === "task") setTaskCreationDirectory(nextDirectory);
      else setDailyNoteCreationDirectory(nextDirectory);
    } catch (error) {
      console.error("Unable to save creation folder:", error);
      setCreationDirectoryMessage("The folder couldn't be saved. Your previous folder is still selected.");
    } finally {
      setSavingCreationDirectory((current) => ({ ...current, [kind]: false }));
    }
  };
  const refreshWorkspaceDetails = () => {
    setWorkspaceStatus(window.config.getWorkspaceStatusSync?.() ?? { status: "unconfigured" });
    setRecentWorkspaces(window.config.getRecentWorkspacesSync?.() ?? []);
    setZoomFactor(window.config.getZoomFactorSync?.() ?? 1);
  };
  const changeWorkspace = async (select: () => ReturnType<typeof window.config.initializeConfig>) => {
    if (workspaceActionPending.current) return;
    workspaceActionPending.current = true;
    setWorkspaceMessage(null);
    setWorkspaceBusyAction("switch");
    try {
      const result = await switchWorkspaceSafely(store, select, () => window.location.reload());
      if (result.status === "cancelled") setWorkspaceMessage("No folder was selected. Your workspace is unchanged.");
      else if (result.status === "error") setWorkspaceMessage(result.error);
    } finally {
      workspaceActionPending.current = false;
      setWorkspaceBusyAction(null);
    }
  };
  const chooseWorkspace = () => changeWorkspace(() => window.config.initializeConfig());
  const selectRecentWorkspace = (workspacePath: string) =>
    changeWorkspace(() => window.config.selectRecentWorkspace(workspacePath));
  const removeRecentWorkspace = async (workspacePath: string) => {
    setWorkspaceMessage(null);
    setRemovingWorkspacePath(workspacePath);
    try {
      const nextRecentWorkspaces = await window.config.removeRecentWorkspace(workspacePath);
      setRecentWorkspaces(nextRecentWorkspaces);
      setWorkspaceMessage(`${basename(workspacePath)} was removed from recent workspaces. Its files remain on disk.`);
    } catch (error) {
      console.error("Unable to remove recent workspace:", error);
      setWorkspaceMessage("The workspace could not be removed from the recent list.");
    } finally {
      setRemovingWorkspacePath(null);
    }
  };
  const exportBackup = async () => {
    if (workspaceActionPending.current) return;
    workspaceActionPending.current = true;
    setWorkspaceBusyAction("backup");
    setBackupMessage(null);
    try {
      const saved = await saveDirtyFileBuffers(store);
      if (!saved.success) {
        setBackupMessage({
          kind: "error",
          text: "The backup was not created because one or more notes could not be saved.",
        });
        return;
      }
      const result = await window.config.exportWorkspaceBackup();
      if (result.status === "created") setBackupMessage({ kind: "success", text: `Backup created at ${result.path}` });
      else if (result.status === "cancelled")
        setBackupMessage({ kind: "success", text: "Backup cancelled. No files were changed." });
      else setBackupMessage({ kind: "error", text: result.error });
    } catch (error) {
      setBackupMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "The backup could not be created.",
      });
    } finally {
      workspaceActionPending.current = false;
      setWorkspaceBusyAction(null);
    }
  };
  const revealWorkspace = async () => {
    setWorkspaceMessage(null);
    try {
      const result = await window.api.revealInSystemFileManager("");
      if (!result.success) setWorkspaceMessage(result.error);
    } catch (error) {
      setWorkspaceMessage(error instanceof Error ? error.message : "The workspace folder could not be opened.");
    }
  };
  const openHelpLink = async (url: string) => {
    setHelpMessage(null);
    try {
      const result = await window.api.openExternalLink(url);
      if (!result.success) setHelpMessage("The help page could not be opened.");
    } catch {
      setHelpMessage("The help page could not be opened.");
    }
  };
  const availableRecentWorkspaces = recentWorkspaces.filter(
    (workspacePath) => workspaceStatus.status !== "ready" || workspacePath !== workspaceStatus.path,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          refreshWorkspaceDetails();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          ref={settingsTriggerRef}
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Open settings"
          title="Settings"
        >
          <IconGear size={16} />
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="settings-dialog"
        onCloseAutoFocus={(event) => {
          const paneId = store.get(focusModePaneIdAtom);
          if (!paneId) return;
          event.preventDefault();
          focusPaneContent(paneId);
        }}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Settings</DialogTitle>
        </DialogHeader>
        <div className="settings-shell">
          <nav className="settings-nav" aria-label="Settings sections">
            <label className="ui-search-field settings-nav-search">
              <IconSearch size={15} aria-hidden="true" />
              <Input
                inset="leadingIcon"
                type="search"
                aria-label="Search settings"
                placeholder="Search settings"
                value={navigationQuery}
                onChange={(event) => setNavigationQuery(event.currentTarget.value)}
              />
            </label>
            <div className="settings-nav-groups">
              {NAV_GROUPS.map((group) => {
                const items = visibleNavItems.filter((item) => item.group === group);
                if (!items.length) return null;
                return (
                  <section className="settings-nav-group" key={group} aria-label={group}>
                    <h2>{group}</h2>
                    {items.map((item) => (
                      <SettingsNavButton
                        key={item.id}
                        active={section === item.id}
                        icon={item.icon}
                        label={item.label}
                        onClick={() => {
                          setSection(item.id);
                          setNavigationQuery("");
                        }}
                      />
                    ))}
                  </section>
                );
              })}
              {!visibleNavItems.length ? <p className="settings-nav-empty">No matching settings pages</p> : null}
            </div>
          </nav>

          {section === "workspace" ? (
            <SettingsPage title="Workspace" description="Choose where Obim keeps and creates your files.">
              <SettingsGroup title="Current workspace">
                <SettingsRow
                  icon={IconFolder}
                  label={workspaceStatus.status === "ready" ? basename(workspaceStatus.path) : "No workspace selected"}
                  description={
                    workspaceStatus.status === "unconfigured" ? "Choose a folder to begin." : workspaceStatus.path
                  }
                >
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => void revealWorkspace()}
                    disabled={workspaceStatus.status !== "ready"}
                  >
                    Reveal
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void chooseWorkspace()}
                    disabled={workspaceBusyAction !== null}
                  >
                    {workspaceBusyAction === "switch" ? "Choosing…" : "Switch folder"}
                  </Button>
                </SettingsRow>
                {workspaceStatus.status === "unavailable" ? (
                  <Alert variant="destructive" className="my-3">
                    <AlertDescription>
                      This folder is unavailable. Choose another folder to reconnect Obim.
                    </AlertDescription>
                  </Alert>
                ) : null}
              </SettingsGroup>
              {workspaceStatus.status === "ready" ? (
                <SettingsGroup title="Creation locations">
                  <SettingsRow
                    icon={IconCalendar}
                    label="Daily notes"
                    description="Folder for date-based notes opened from the calendar."
                  >
                    <CreationFolderPicker
                      label="Folder for daily notes"
                      options={directoryOptions}
                      value={dailyNoteCreationDirectory}
                      disabled={savingCreationDirectory.dailyNote}
                      onChange={(value) => void saveCreationDirectory("dailyNote", value)}
                    />
                  </SettingsRow>
                  <SettingsRow
                    icon={IconTaskBoard}
                    label="New tasks"
                    description="Folder for tasks created from Task Board."
                  >
                    <CreationFolderPicker
                      label="Default folder for new tasks"
                      options={directoryOptions}
                      value={taskCreationDirectory}
                      disabled={savingCreationDirectory.task}
                      onChange={(value) => void saveCreationDirectory("task", value)}
                    />
                  </SettingsRow>
                  {creationDirectoryMessage ? (
                    <Alert variant="destructive" className="my-3">
                      <AlertDescription>{creationDirectoryMessage}</AlertDescription>
                    </Alert>
                  ) : null}
                </SettingsGroup>
              ) : null}
              {availableRecentWorkspaces.length ? (
                <SettingsGroup title="Recent workspaces">
                  {availableRecentWorkspaces.map((workspacePath) => (
                    <SettingsRow
                      key={workspacePath}
                      icon={IconFolder}
                      label={basename(workspacePath)}
                      description={workspacePath}
                    >
                      <Button
                        type="button"
                        variant="outline"
                        aria-label={`Open ${basename(workspacePath)} workspace`}
                        title={workspacePath}
                        disabled={workspaceBusyAction !== null || removingWorkspacePath !== null}
                        onClick={() => void selectRecentWorkspace(workspacePath)}
                      >
                        Open
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${basename(workspacePath)} from recent workspaces`}
                        title="Remove from recent workspaces"
                        disabled={workspaceBusyAction !== null || removingWorkspacePath !== null}
                        onClick={() => void removeRecentWorkspace(workspacePath)}
                      >
                        <IconTrash size={14} aria-hidden="true" />
                      </Button>
                    </SettingsRow>
                  ))}
                </SettingsGroup>
              ) : null}
              {workspaceMessage ? (
                <p className="settings-message" role="status">
                  {workspaceMessage}
                </p>
              ) : null}
            </SettingsPage>
          ) : section === "task-board" ? (
            <SettingsPage title="Task Board" description="Choose how tasks appear and open.">
              <SettingsGroup title="Behavior">
                <SettingsRow icon={IconDesktop} label="Open tasks in" description="Click a card or press Return.">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <SettingsDropdownButton
                        aria-label="Open tasks in"
                        aria-busy={savingTaskOpenMode}
                        disabled={savingTaskOpenMode}
                      >
                        {taskOpenMode === "tab" ? "New tab" : "Hover window"}
                      </SettingsDropdownButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="settings-dropdown-menu">
                      <DropdownMenuRadioGroup
                        value={taskOpenMode}
                        onValueChange={(value) => void selectTaskOpenMode(value as "tab" | "hover")}
                      >
                        <DropdownMenuRadioItem value="tab">New tab</DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="hover">Hover window</DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </SettingsRow>
                {taskOpenModeError ? (
                  <Alert variant="destructive" className="my-3">
                    <AlertDescription>Could not save this setting. Try again.</AlertDescription>
                  </Alert>
                ) : null}
                <SettingsRow
                  icon={IconArchived}
                  label="Hide completed tasks after"
                  description="Cards leave Done. Task files are kept."
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <SettingsDropdownButton
                        aria-label="Hide completed tasks after"
                        aria-busy={savingCompletedTaskVisibility}
                        disabled={savingCompletedTaskVisibility}
                      >
                        {hideCompletedAfterDays === 0
                          ? "Never"
                          : hideCompletedAfterDays === 1
                            ? "1 day"
                            : hideCompletedAfterDays === 7
                              ? "1 week"
                              : "30 days"}
                      </SettingsDropdownButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="settings-dropdown-menu">
                      <DropdownMenuRadioGroup
                        value={String(hideCompletedAfterDays)}
                        onValueChange={(value) =>
                          void selectCompletedTaskVisibility(Number(value) as TaskBoardHideCompletedAfterDays)
                        }
                      >
                        {(
                          [
                            [0, "Never"],
                            [1, "1 day"],
                            [7, "1 week"],
                            [30, "30 days"],
                          ] as const
                        ).map(([days, label]) => (
                          <DropdownMenuRadioItem key={days} value={String(days)}>
                            {label}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </SettingsRow>
                {completedTaskSaveError ? (
                  <Alert variant="destructive" className="my-3">
                    <AlertDescription>
                      Could not save this setting. Your previous choice is still selected. Try again.
                    </AlertDescription>
                  </Alert>
                ) : null}
              </SettingsGroup>
            </SettingsPage>
          ) : section === "integrations" ? (
            <SettingsPage title="Integrations">
              <AppleCalendarSettings />
              <AppleRemindersSettings />
            </SettingsPage>
          ) : section === "mcp" ? (
            <SettingsPage
              title="Obim MCP"
              description="Let agents read, create, and update tasks in this workspace through MCP."
            >
              <AgentTaskSettings />
            </SettingsPage>
          ) : section === "appearance" ? (
            <SettingsPage title="Appearance" description="Choose how Obim looks and arranges your workspace.">
              <SettingsGroup title="Display">
                <SettingsRow
                  icon={IconThemes}
                  label="Color theme"
                  description={theme === "system" ? "Follows your system appearance." : undefined}
                >
                  <SegmentedControl
                    role="radiogroup"
                    aria-label="Color theme"
                    value={theme}
                    onValueChange={selectTheme}
                    items={[
                      { value: "system", label: "System" },
                      { value: "light", label: "Light" },
                      { value: "dark", label: "Dark" },
                    ]}
                  />
                </SettingsRow>
                {themeSaveError ? (
                  <Alert variant="destructive" className="my-3">
                    <AlertDescription>The theme changed for this session but couldn't be saved.</AlertDescription>
                  </Alert>
                ) : null}
                <SettingsRow icon={ZoomInIcon} label="Zoom">
                  <div className="settings-stepper" role="group" aria-label="Zoom controls" aria-busy={savingZoom}>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Zoom out"
                      onClick={() => zoomFactor > 0.5 && void updateZoom(zoomFactor - 0.1)}
                      aria-disabled={savingZoom || zoomFactor <= 0.5}
                    >
                      <IconMinus size={14} />
                    </Button>
                    <output aria-live="polite">{Math.round(zoomFactor * 100)}%</output>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Zoom in"
                      onClick={() => zoomFactor < 2 && void updateZoom(zoomFactor + 0.1)}
                      aria-disabled={savingZoom || zoomFactor >= 2}
                    >
                      <IconPlus size={14} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-disabled={savingZoom || zoomFactor === 1}
                      onClick={() => void updateZoom(1)}
                    >
                      Reset
                    </Button>
                  </div>
                </SettingsRow>
                {zoomMessage ? (
                  <Alert variant="destructive" className="my-3">
                    <AlertDescription>{zoomMessage}</AlertDescription>
                  </Alert>
                ) : null}
              </SettingsGroup>
              <SettingsGroup title="Layout">
                <SettingsRow
                  icon={IconSidebarLeft}
                  label="Sidebar placement"
                  description="Explorer and widgets stay on opposite sides of the editor."
                >
                  <SegmentedControl
                    role="radiogroup"
                    aria-label="Sidebar placement"
                    value={sidebarPlacement}
                    onValueChange={selectSidebarPlacement}
                    items={[
                      { value: "explorer-left", label: "Sidebar left" },
                      { value: "explorer-right", label: "Sidebar right" },
                    ]}
                  />
                </SettingsRow>
                {windowControls.isMacOS ? (
                  <SettingsRow icon={IconDesktop} label="macOS window controls">
                    <Switch
                      density="compact"
                      aria-label="macOS window controls"
                      aria-checked={windowControls.visible}
                      onClick={() => selectWindowControlsVisibility(!windowControls.visible)}
                    />
                  </SettingsRow>
                ) : null}
                {sidebarPlacementSaveError ? (
                  <Alert variant="destructive" className="my-3">
                    <AlertDescription>
                      The sidebars moved for this session but their placement could not be saved.
                    </AlertDescription>
                  </Alert>
                ) : null}
                <SettingsRow
                  icon={IconEye}
                  label="Focus layout"
                  description={
                    focusModeLayout === "all-panes"
                      ? "Keeps tabs and all panes visible in focus mode."
                      : "Shows only the active pane, without tabs, in focus mode."
                  }
                >
                  <SegmentedControl
                    role="radiogroup"
                    aria-label="Focus mode layout"
                    aria-busy={savingFocusModeLayout}
                    value={focusModeLayout}
                    onValueChange={(value) => void selectFocusModeLayout(value)}
                    items={[
                      { value: "all-panes", label: "All panes", disabled: savingFocusModeLayout },
                      { value: "active-pane", label: "Active pane", disabled: savingFocusModeLayout },
                    ]}
                  />
                </SettingsRow>
                {focusModeLayoutSaveError ? (
                  <Alert variant="destructive" className="my-3">
                    <AlertDescription>
                      Could not save the focus layout. Your previous choice is still selected. Try again.
                    </AlertDescription>
                  </Alert>
                ) : null}
              </SettingsGroup>
            </SettingsPage>
          ) : section === "keyboard" ? (
            <SettingsPage title="Keyboard shortcuts" description="Find and change the keys you use across Obim.">
              <KeyboardShortcutSettings />
              <SettingsGroup title="Quick reference">
                <SettingsRow
                  icon={IconKey}
                  label="Shortcut card"
                  description="Keep a shortcut reference visible while you work."
                >
                  <Button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      setShortcutHelpOpen(true);
                    }}
                  >
                    Show shortcut card
                  </Button>
                </SettingsRow>
              </SettingsGroup>
            </SettingsPage>
          ) : section === "backup" ? (
            <SettingsPage title="Backup & export">
              <SettingsRow
                icon={IconFileExport}
                label="Workspace backup"
                description={
                  workspaceStatus.status === "ready"
                    ? "Copy notes and workspace files. Git history is not included."
                    : "Choose an available workspace in Settings → Workspace to create a backup."
                }
              >
                <Button
                  type="button"
                  onClick={() => void exportBackup()}
                  disabled={workspaceStatus.status !== "ready" || workspaceBusyAction !== null}
                >
                  {workspaceBusyAction === "backup" ? "Creating…" : "Create backup"}
                </Button>
              </SettingsRow>
              {backupMessage ? (
                <p
                  className={`settings-message${backupMessage.kind === "error" ? " settings-message-error" : ""}`}
                  role={backupMessage.kind === "error" ? "alert" : "status"}
                >
                  {backupMessage.text}
                </p>
              ) : null}
            </SettingsPage>
          ) : section === "git" ? (
            <GitSettings />
          ) : (
            <SettingsPage title="About & help">
              <SettingsGroup title="Obim">
                <SettingsRow icon={IconInfo} label={`Version ${appVersion}`} />
              </SettingsGroup>
              <SettingsGroup title="Help">
                <SettingsRow icon={IconBook} label="Documentation">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void openHelpLink("https://github.com/Coderbeep/obim#readme")}
                  >
                    Open guide
                  </Button>
                </SettingsRow>
                <SettingsRow
                  icon={IconBug}
                  label="Report a problem"
                  description="Include your operating system and the steps that reproduced the issue."
                >
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void openHelpLink("https://github.com/Coderbeep/obim/issues")}
                  >
                    Open issues
                  </Button>
                </SettingsRow>
              </SettingsGroup>
              {helpMessage ? (
                <Alert variant="destructive" className="my-3">
                  <AlertDescription>{helpMessage}</AlertDescription>
                </Alert>
              ) : null}
            </SettingsPage>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
