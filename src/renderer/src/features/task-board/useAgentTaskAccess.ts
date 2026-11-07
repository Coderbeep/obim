import { useEffect, useRef } from "react";
import { useStore } from "jotai";
import { getTaskCreationDirectory, getWorkspacePath } from "@renderer/config";
import { fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
} from "@renderer/store/workspaceTransitionStore";
import { createFile, readTextFile } from "@renderer/features/files/workspaceFileService";
import { joinFsPath } from "@shared/pathUtils";
import { deriveTaskBoardProjects } from "./taskBoardModel";
import { parseTaskMarkdown, taskFilenameForTitle } from "./taskBoardFiles";
import { useTaskBoardWorkspace } from "./taskBoardWorkspace";
import { useTaskFileMutation } from "./useTaskActions";
import { createAgentTaskHandler } from "./agentTaskCommands";

/** One handler per loaded workspace, independent of which pane is visible. */
export const useAgentTaskAccess = () => {
  const store = useStore();
  const workspacePath = getWorkspacePath();
  const workspace = useTaskBoardWorkspace();
  const latest = useRef(workspace);
  latest.current = workspace;
  const { mutateTaskFile } = useTaskFileMutation({
    publishTaskSource: workspace.publishTaskSource,
    refresh: workspace.refresh,
  });
  useEffect(() => {
    if (typeof window.api?.onAgentTaskCommand !== "function") return;
    let active = true;
    const current = () => active && getWorkspacePath() === workspacePath && !isWorkspaceTransitionActive();
    const creationKey = (requestId: string) => `obim:agent-task-creation:${JSON.stringify([workspacePath, requestId])}`;
    const handler = createAgentTaskHandler({
      current,
      generation: getWorkspaceTransitionGeneration,
      refresh: async () => {
        await latest.current.refresh();
        const snapshot = latest.current.getSnapshot();
        if (!snapshot.hasLoaded || snapshot.error) throw new Error(snapshot.error ?? "The workspace is still loading.");
      },
      tasks: () => latest.current.getSnapshot().discoveredTasks,
      projects: () => {
        const snapshot = latest.current.getSnapshot();
        return deriveTaskBoardProjects(snapshot.discoveredTasks, snapshot.configuredProjects);
      },
      dirty: (path) => {
        const buffer = store.get(fileBuffersByPathAtom)[path];
        return Boolean(buffer && buffer.editorText !== buffer.savedText);
      },
      read: async (task) => {
        const buffer = store.get(fileBuffersByPathAtom)[task.path];
        if (buffer) return buffer.editorText;
        const result = await readTextFile(task.path);
        if (!result.success) throw new Error(result.error ?? "Could not read the task.");
        return store.get(fileBuffersByPathAtom)[task.path]?.editorText ?? result.content;
      },
      creationStorage: {
        getItem: (requestId) => window.localStorage.getItem(creationKey(requestId)),
        setItem: (requestId, value) => window.localStorage.setItem(creationKey(requestId), value),
      },
      create: async (title, source) => {
        const generation = getWorkspaceTransitionGeneration();
        const directory = await getTaskCreationDirectory();
        const filename = taskFilenameForTitle(title);
        const stem = filename.slice(0, -3);
        for (let number = 1; ; number++) {
          if (!current() || generation !== getWorkspaceTransitionGeneration())
            throw new Error("The workspace changed before creation.");
          const result = await createFile(
            joinFsPath(workspacePath, directory),
            number === 1 ? filename : `${stem} ${number}.md`,
            source,
          );
          if (!result.success) {
            if (result.error === "Destination file already exists") continue;
            throw new Error(result.error ?? "Could not create the task.");
          }
          const task = !result.file.isDirectory && parseTaskMarkdown(source, result.file);
          if (!task) throw new Error("The created task could not be read.");
          // shortcut: new agent tasks use default board ordering, add placement when callers need manual insertion.
          latest.current.publishTaskSource(task, source, Date.now());
          store.set(reloadRevisionAtom, (value) => value + 1);
          return task;
        }
      },
      mutate: mutateTaskFile,
      removePin: (task) =>
        latest.current.getSnapshot().pinnedTasks.includes(task.relativePath)
          ? latest.current.persistConfig((config) => {
              if (!current()) throw new Error("The workspace changed before updating task pins.");
              return {
                ...config,
                pinnedTasks: (config.pinnedTasks ?? []).filter((path) => path !== task.relativePath),
              };
            })
          : Promise.resolve(true),
    });
    const unsubscribe = window.api.onAgentTaskCommand(async (envelope) => {
      if (envelope.workspace !== workspacePath) {
        window.api.respondToAgentTaskCommand(envelope.id, { success: false, error: "The workspace changed." });
        return;
      }
      window.api.respondToAgentTaskCommand(envelope.id, await handler(envelope.request));
    });
    void window.api
      .setAgentTaskHandler(workspacePath, true)
      .catch((error) => console.warn("Task agent handler unavailable:", error));
    return () => {
      active = false;
      unsubscribe();
      void window.api.setAgentTaskHandler(workspacePath, false).catch(() => undefined);
    };
  }, [store, workspacePath, mutateTaskFile]);
};
