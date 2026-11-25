import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@renderer/shared/ui/empty";
import { IconBraces, IconCalendar, IconCheckbox, IconInfo, IconLink, IconListCheck, IconTag } from "@pierre/icons";
import { useAtomValue } from "jotai";
import { useEffect, useMemo, useState } from "react";

import { DailyNotesCalendar } from "@renderer/features/daily-notes/DailyNotesCalendar";
import { TaskBoardInspector } from "@renderer/features/task-board/TaskBoardInspector";
import { getFileGlyph } from "@renderer/shared/icons/FileGlyphs";
import { IconFileQuestion } from "@renderer/shared/icons/IconFileQuestion";
import { fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { currentWorkspaceItemAtom } from "@renderer/store/workspaceResourceStore";
import { isLargeTextFile } from "@shared/large-files";
import { isJsonFile, isMarkdownFile } from "@shared/mime-types";
import {
  isFileHistoryWorkspaceItem,
  isFileWorkspaceItem,
  isGitConflictWorkspaceItem,
  isDailyNoteDayWorkspaceItem,
  WORKSPACE_ITEM_KINDS,
} from "@shared/workspace";
import { buildJsonStructure } from "@obim/editor/json/jsonDocument";
import { JsonStructure, JsonStructureActions, useJsonStructure } from "../json/JsonStructure";
import { getMarkdownSidebarInfo } from "./documentInfo";
import { DocumentOutline, DocumentOutlineActions, useDocumentOutline } from "./DocumentOutline";
import { RightSidebarWidget, RightSidebarWidgetStack } from "@renderer/features/workspace/WidgetStack";

import { DocumentProperties } from "./DocumentProperties";
import { NoteLinks } from "./NoteLinks";
import { NoteTasks } from "./NoteTasks";

const INSPECTOR_UPDATE_DELAY_MS = 120;

const EmptyInspector = ({ title, detail, filePath }: { title: string; detail?: string; filePath?: string }) => (
  <Empty className="min-h-28 p-4 md:p-4">
    <EmptyHeader>
      <EmptyMedia variant="icon">
        {filePath ? getFileGlyph(filePath) : <IconFileQuestion aria-hidden="true" />}
      </EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      {detail ? <EmptyDescription>{detail}</EmptyDescription> : null}
    </EmptyHeader>
  </Empty>
);

const calendarWidget = (
  <RightSidebarWidget
    id="daily-notes"
    title="Calendar"
    icon={IconCalendar}
    contentClassName="px-1 pb-2 pt-0 [scrollbar-gutter:stable]"
  >
    <DailyNotesCalendar context="inspector" />
  </RightSidebarWidget>
);

const MarkdownInspector = ({ text, sourcePath }: { text: string; sourcePath: string }) => {
  const [settled, setSettled] = useState({ sourcePath, text });
  // A new note updates immediately; typing within that note remains debounced.
  // Keep the widget stack mounted so the calendar and pane sizes stay stable.
  if (settled.sourcePath !== sourcePath) setSettled({ sourcePath, text });
  const settledText = settled.sourcePath === sourcePath ? settled.text : text;
  useEffect(() => {
    if (text === settledText) return;
    const timeout = window.setTimeout(() => setSettled({ sourcePath, text }), INSPECTOR_UPDATE_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [settledText, sourcePath, text]);

  const info = useMemo(() => getMarkdownSidebarInfo(settledText), [settledText]);
  const outline = useDocumentOutline(info.headings, sourcePath);
  const tasks = info.tasks ?? [];
  const links = info.links ?? [];

  return (
    <RightSidebarWidgetStack autoSaveId="note-right-sidebar-widget-stack">
      <RightSidebarWidget
        id="outline"
        title="Table of contents"
        tabTitle="Outline"
        icon={IconListCheck}
        actions={outline.hasBranches ? <DocumentOutlineActions outline={outline} /> : undefined}
        contentClassName="px-1.5 pb-2 [scrollbar-gutter:stable]"
      >
        <DocumentOutline headings={info.headings} outline={outline} />
      </RightSidebarWidget>
      <RightSidebarWidget id="note-tasks" title="Checklist" icon={IconCheckbox} contentClassName="px-1.5 pb-2">
        <NoteTasks key={sourcePath} tasks={tasks} />
      </RightSidebarWidget>
      <RightSidebarWidget id="note-links" title="Links" icon={IconLink} contentClassName="px-1.5 pb-2">
        <NoteLinks key={sourcePath} links={links} sourcePath={sourcePath} />
      </RightSidebarWidget>
      <RightSidebarWidget id="properties" title="Properties" icon={IconTag}>
        <DocumentProperties key={sourcePath} text={text} />
      </RightSidebarWidget>
      {calendarWidget}
    </RightSidebarWidgetStack>
  );
};

const JsonInspector = ({ text, sourcePath }: { text: string; sourcePath: string }) => {
  const [settled, setSettled] = useState({ sourcePath, text });
  if (settled.sourcePath !== sourcePath) setSettled({ sourcePath, text });
  const settledText = settled.sourcePath === sourcePath ? settled.text : text;
  useEffect(() => {
    if (text === settledText) return;
    const timeout = window.setTimeout(() => setSettled({ sourcePath, text }), INSPECTOR_UPDATE_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [settledText, sourcePath, text]);

  const structure = useMemo(() => buildJsonStructure(settledText), [settledText]);
  const outline = useJsonStructure(structure, sourcePath);

  return (
    <RightSidebarWidgetStack autoSaveId="json-right-sidebar-widget-stack">
      <RightSidebarWidget
        id="json-structure"
        title="JSON structure"
        icon={IconBraces}
        actions={outline.hasBranches ? <JsonStructureActions outline={outline} /> : undefined}
        contentClassName="px-1.5 pb-2 [scrollbar-gutter:stable]"
      >
        <JsonStructure structure={structure} outline={outline} />
      </RightSidebarWidget>
      {calendarWidget}
    </RightSidebarWidgetStack>
  );
};

export function DocumentInspector() {
  const currentItem = useAtomValue(currentWorkspaceItemAtom);
  const buffers = useAtomValue(fileBuffersByPathAtom);
  const file = currentItem ? (isFileWorkspaceItem(currentItem) ? currentItem.file : null) : null;
  const text = file ? (buffers[file.path]?.editorText ?? "") : "";
  const markdown = Boolean(file && isMarkdownFile(file.mimeType, file.path));
  const json = Boolean(file && isJsonFile(file.mimeType, file.path));
  const title = currentItem
    ? isFileWorkspaceItem(currentItem)
      ? currentItem.file.filename
      : isFileHistoryWorkspaceItem(currentItem)
        ? `Git · ${currentItem.file.filename}`
        : isGitConflictWorkspaceItem(currentItem)
          ? `Resolve · ${currentItem.relativePath}`
          : currentItem.title
    : "No file selected";

  const empty = !currentItem ? (
    <EmptyInspector title="No file selected" />
  ) : !file ? (
    <EmptyInspector title={title} detail="No file metadata" />
  ) : isLargeTextFile(file) ? (
    <EmptyInspector
      title="Large-file preview"
      detail="Outline and statistics are unavailable."
      filePath={file.relativePath}
    />
  ) : (
    <EmptyInspector
      title="No markdown outline"
      detail={file.mimeType || "Unsupported file type"}
      filePath={file.relativePath}
    />
  );
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col text-sidebar-foreground">
      {currentItem?.kind === WORKSPACE_ITEM_KINDS.taskboard ? (
        <TaskBoardInspector>{calendarWidget}</TaskBoardInspector>
      ) : isDailyNoteDayWorkspaceItem(currentItem) ? (
        <RightSidebarWidgetStack autoSaveId="daily-note-day-right-sidebar-widget-stack">
          <RightSidebarWidget
            id="daily-notes"
            title="Calendar"
            icon={IconCalendar}
            contentClassName="px-1 pb-2 pt-0 [scrollbar-gutter:stable]"
          >
            <DailyNotesCalendar context="inspector" selectedDate={new Date(`${currentItem.date}T12:00:00`)} />
          </RightSidebarWidget>
        </RightSidebarWidgetStack>
      ) : markdown && file && !isLargeTextFile(file) ? (
        <MarkdownInspector text={text} sourcePath={file.path} />
      ) : json && file && !isLargeTextFile(file) ? (
        <JsonInspector text={text} sourcePath={file.path} />
      ) : (
        <RightSidebarWidgetStack autoSaveId="default-right-sidebar-widget-stack">
          <RightSidebarWidget id="info" title="File information" icon={IconInfo}>
            {empty}
          </RightSidebarWidget>
          {calendarWidget}
        </RightSidebarWidgetStack>
      )}
    </div>
  );
}
