import { IconCalendar, IconChevronSm, IconPlus } from "@pierre/icons";
import { addDays, format, isSameDay } from "date-fns";
import { useAtom, useAtomValue, useStore } from "jotai";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";

import { getWorkspacePath } from "@renderer/config";
import { LazyObimEditor } from "@renderer/features/editor/editorLoader";
import { FileBufferBoundary } from "@renderer/features/files/FileBufferBoundary";
import { saveDirtyFileBuffers } from "@renderer/features/files/dirtyFileBuffers";
import { useFileCreate, useFileOpen } from "@renderer/features/files/fileActions";
import { readTextFile } from "@renderer/features/files/workspaceFileService";
import { Button } from "@renderer/shared/ui/button";
import { fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { editorFocusRequestAtom } from "@renderer/store/editorPaneStore";
import { workspaceFilesAtom } from "@renderer/store/fileExplorerStore";
import { hydrateFileBufferAtom } from "@renderer/store/fileLifecycleStore";
import { fileLoadStatesByPathAtom } from "@renderer/store/fileLoadStore";
import { openWorkspaceItemsByKeyAtom } from "@renderer/store/workspaceResourceStore";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
} from "@renderer/store/workspaceTransitionStore";
import type { FileItem } from "@shared/file-item";
import { isLargeTextFile } from "@shared/large-files";
import { joinFsPath } from "@shared/pathUtils";
import { createCalendarWorkspaceItem, isCalendarWorkspaceItem } from "@shared/workspace";
import { LargeFilePreview } from "@renderer/features/editor/LargeFilePreview";

import {
  calendarBusyAtom,
  calendarCreatedFileAtom,
  calendarDirectoryAtom,
  calendarSelectedDateAtom,
} from "@renderer/store/calendarStore";
import { DailyNoteHeading } from "./DailyNoteHeading";
import { DailyNotesCalendar } from "./DailyNotesCalendar";
import { dailyNoteDateFromPath, dailyNoteFilename, dailyNoteInitialContent, dailyNoteRelativePath } from "./dailyNotes";
import { useDailyNoteDirectory } from "./useDailyNoteDirectory";
import "./CalendarApp.css";

const calendarKey = createCalendarWorkspaceItem().key;

function CalendarNoteEditor({
  file,
  paneId,
  tabId,
  openLinkedFile,
}: {
  file: FileItem;
  paneId: string;
  tabId?: string;
  openLinkedFile: (path: string, sourceFilePath?: string) => void | Promise<void>;
}) {
  const store = useStore();
  useEffect(() => {
    if (isLargeTextFile(file) || store.get(fileBuffersByPathAtom)[file.path] || isWorkspaceTransitionActive()) return;
    let cancelled = false;
    const generation = getWorkspaceTransitionGeneration();
    const workspace = getWorkspacePath();
    store.set(fileLoadStatesByPathAtom, (states) => ({ ...states, [file.path]: { phase: "loading" } }));
    void readTextFile(file.path)
      .catch((error: unknown) => ({
        success: false as const,
        error: error instanceof Error ? error.message : String(error),
      }))
      .then((result) => {
        if (cancelled || generation !== getWorkspaceTransitionGeneration() || workspace !== getWorkspacePath()) return;
        if (result.success) {
          if (!store.get(fileBuffersByPathAtom)[file.path])
            store.set(hydrateFileBufferAtom, file.path, result.content, result.version);
        } else {
          store.set(fileLoadStatesByPathAtom, (states) => ({
            ...states,
            [file.path]: { phase: "error", message: result.error },
          }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [file.path, store]);

  if (isLargeTextFile(file)) return <LargeFilePreview file={file} />;
  return (
    <FileBufferBoundary filePath={file.path}>
      <Suspense
        fallback={
          <p className="calendar-app-status" role="status">
            Opening daily note…
          </p>
        }
      >
        <LazyObimEditor
          fileId={file.id}
          filePath={file.path}
          paneId={paneId}
          tabId={tabId}
          isMarkdown
          openResource={(path) => openLinkedFile(path, file.path)}
        />
      </Suspense>
    </FileBufferBoundary>
  );
}

export function CalendarApp({
  paneId,
  tabId,
  openLinkedFile,
  initialDate,
}: {
  paneId: string;
  tabId?: string;
  openLinkedFile: (path: string, sourceFilePath?: string) => void | Promise<void>;
  initialDate?: Date;
}) {
  const store = useStore();
  const [storedDate, setDate] = useAtom(calendarSelectedDateAtom);
  const [startDate] = useState(() => initialDate ?? new Date());
  const date = storedDate ?? startDate;
  const loadedDirectory = useDailyNoteDirectory();
  const [directory, setDirectory] = useAtom(calendarDirectoryAtom);
  const files = useAtomValue(workspaceFilesAtom);
  const items = useAtomValue(openWorkspaceItemsByKeyAtom);
  const { createMarkdownFile } = useFileCreate();
  const { open } = useFileOpen();
  const [createdFile, setCreatedFile] = useAtom(calendarCreatedFileAtom);
  const [busy, setBusy] = useAtom(calendarBusyAtom);
  const mounted = useRef(true);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const item = items[calendarKey];
  const workspacePath = getWorkspacePath();
  const relativePath = directory === null ? null : dailyNoteRelativePath(date, directory);
  const selectedFile = useMemo(() => {
    if (!relativePath) return null;
    const known = files.find((file) => !file.isDirectory && file.relativePath.replaceAll("\\", "/") === relativePath);
    if (known) return known;
    // Creation can finish before the explorer reload publishes its new file tree.
    return createdFile?.relativePath === relativePath && createdFile.path === joinFsPath(workspacePath, relativePath)
      ? createdFile
      : null;
  }, [createdFile, files, relativePath, workspacePath]);
  const recentNotes = useMemo(
    () =>
      directory === null
        ? []
        : files
            .flatMap((file) => {
              if (file.isDirectory) return [];
              const noteDate = dailyNoteDateFromPath(file.relativePath, directory);
              return noteDate ? [{ file, date: noteDate }] : [];
            })
            .sort((a, b) => b.date.getTime() - a.date.getTime())
            .slice(0, 5),
    [directory, files],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!storedDate) setDate(startDate);
  }, [setDate, startDate, storedDate]);
  useEffect(() => {
    // Every split must resolve the same file even while configuration reads finish at different times.
    if (loadedDirectory !== null) setDirectory(loadedDirectory);
  }, [loadedDirectory, setDirectory]);
  useEffect(() => {
    if (directory === null || !isCalendarWorkspaceItem(item) || item.file === (selectedFile ?? undefined)) return;
    store.set(openWorkspaceItemsByKeyAtom, (current) => {
      const calendar = current[calendarKey];
      return isCalendarWorkspaceItem(calendar)
        ? { ...current, [calendarKey]: { ...calendar, file: selectedFile ?? undefined } }
        : current;
    });
  }, [directory, item, selectedFile, store]);
  useEffect(() => {
    if (createdFile && files.some((file) => file.path === createdFile.path)) setCreatedFile(null);
  }, [createdFile, files]);

  const selectDate = async (next: Date) => {
    if (store.get(calendarBusyAtom) || isSameDay(date, next) || isWorkspaceTransitionActive()) return;
    setBusy(true);
    setError(null);
    const generation = getWorkspaceTransitionGeneration();
    try {
      const current = store.get(openWorkspaceItemsByKeyAtom)[calendarKey];
      const path = isCalendarWorkspaceItem(current) ? current.file?.path : undefined;
      const result = await saveDirtyFileBuffers(store, (candidate) => candidate === path);
      if (!mounted.current || generation !== getWorkspaceTransitionGeneration()) return;
      if (!result.success) {
        setError("Your note could not be saved. Please retry before changing days.");
        return;
      }
      setDate(next);
      setCreatedFile(null);
    } catch {
      if (mounted.current) setError("Your note could not be saved. Please retry before changing days.");
    } finally {
      setBusy(false);
    }
  };

  const createNote = async () => {
    if (directory === null || selectedFile || store.get(calendarBusyAtom) || isWorkspaceTransitionActive()) return;
    setBusy(true);
    setError(null);
    const generation = getWorkspaceTransitionGeneration();
    try {
      const file = await createMarkdownFile(
        joinFsPath(getWorkspacePath(), directory),
        dailyNoteFilename(date),
        dailyNoteInitialContent(date),
        false,
      );
      if (!mounted.current || generation !== getWorkspaceTransitionGeneration()) return;
      if (file) {
        store.set(editorFocusRequestAtom, { filePath: file.path, paneId, revision: Date.now(), position: 0 });
        setCreatedFile(file);
      } else setError("The daily note could not be created. Please try again.");
    } catch {
      if (mounted.current) setError("The daily note could not be created. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="calendar-app" aria-label="Calendar app" data-sidebar-open={sidebarOpen} aria-busy={busy}>
      <header className="calendar-app-toolbar">
        <div className="calendar-app-identity">
          <IconCalendar size={16} />
          <span>Calendar</span>
          <span className="calendar-app-view-label">Daily notes</span>
        </div>
        <nav className="calendar-app-navigation" aria-label="Day navigation">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous day"
            disabled={busy}
            onClick={() => void selectDate(addDays(date, -1))}
          >
            <IconChevronSm className="rotate-90" />
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => void selectDate(new Date())}>
            Today
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next day"
            disabled={busy}
            onClick={() => void selectDate(addDays(date, 1))}
          >
            <IconChevronSm className="-rotate-90" />
          </Button>
          <span className="calendar-app-toolbar-divider" />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Toggle calendar sidebar"
            aria-expanded={sidebarOpen}
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <IconCalendar />
          </Button>
        </nav>
      </header>
      {error && (
        <div role="alert" className="calendar-app-error">
          {error}
        </div>
      )}
      <div className="calendar-app-layout">
        <div className="calendar-app-day" aria-label={format(date, "EEEE, MMMM d, yyyy")}>
          {directory === null ? (
            <p className="calendar-app-status" role="status">
              Opening calendar…
            </p>
          ) : selectedFile ? (
            <CalendarNoteEditor
              key={selectedFile.path}
              file={selectedFile}
              paneId={paneId}
              tabId={tabId}
              openLinkedFile={openLinkedFile}
            />
          ) : (
            <div className="calendar-app-empty-day">
              <DailyNoteHeading date={date} />
              <section className="calendar-app-note-prompt" aria-label="Daily note">
                <div className="calendar-app-section-label">
                  <span>Daily note</span>
                  <span className="calendar-app-section-rule" />
                </div>
                <div className="calendar-app-empty-icon">
                  <IconCalendar size={24} />
                </div>
                <h2>A little space for your day.</h2>
                <p>Capture a thought, make a plan, or leave a note for your future self.</p>
                <Button onClick={() => void createNote()} disabled={busy}>
                  <IconPlus />
                  {busy ? "Creating daily note…" : "Create daily note"}
                </Button>
                <span className="calendar-app-empty-hint">Your day, in your own words.</span>
              </section>
            </div>
          )}
        </div>
        {sidebarOpen && (
          <aside className="calendar-app-sidebar" aria-label="Calendar sidebar">
            <div className="calendar-app-sidebar-title">
              <span>Your calendar</span>
              <span>{format(date, "yyyy")}</span>
            </div>
            <DailyNotesCalendar
              initialMonth={date}
              selectedDate={date}
              onSelectDate={(next) => void selectDate(next)}
              disabled={busy}
            />
            <section className="calendar-app-recent" aria-label="Recent daily notes">
              <h2>
                Recent daily notes <span>{recentNotes.length}</span>
              </h2>
              {recentNotes.length ? (
                <ul>
                  {recentNotes.map(({ file, date: noteDate }) => (
                    <li key={file.path}>
                      <button
                        type="button"
                        disabled={busy}
                        aria-current={isSameDay(date, noteDate) ? "date" : undefined}
                        onClick={() => void selectDate(noteDate)}
                      >
                        <span className="calendar-app-recent-day">{format(noteDate, "dd")}</span>
                        <span>
                          <strong>{format(noteDate, "EEEE")}</strong>
                          <small>{format(noteDate, "MMMM d, yyyy")}</small>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Your daily notes will appear here.</p>
              )}
            </section>
            {selectedFile && (
              <div className="calendar-app-file-link">
                <Button
                  variant="ghost"
                  onClick={() => void open(selectedFile, { openInNewTab: true, focusEditor: true })}
                >
                  Open note in its own tab ↗
                </Button>
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
