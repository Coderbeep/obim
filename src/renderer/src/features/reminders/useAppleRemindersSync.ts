import { useStore } from "jotai";
import { useEffect, useRef } from "react";
import { emptyRemindersSyncState, validateRemindersSyncState, type RemindersSyncState } from "@shared/reminders-sync";
import { getTaskCreationDirectory, getWorkspacePath } from "@renderer/config";
import { taskBoardProjectNameKey } from "@renderer/shared/taskBoard";
import { joinFsPath } from "@shared/pathUtils";
import { fileBuffersByPathAtom } from "@renderer/store/fileBufferStore";
import { taskBoardProjectMutationCountAtom } from "@renderer/store/taskBoardProjectMutationStore";
import {
  getWorkspaceTransitionGeneration,
  isWorkspaceTransitionActive,
  runWorkspaceMutation,
  beginWorkspaceTransition,
  waitForWorkspaceActivity,
} from "@renderer/store/workspaceTransitionStore";
import { createFile, readTextFile } from "@renderer/features/files/workspaceFileService";
import { useTaskBoardWorkspace } from "@renderer/features/task-board/taskBoardWorkspace";
import { useTaskFileMutation } from "@renderer/features/task-board/useTaskActions";
import { useTaskBoardProjects } from "@renderer/features/task-board/useTaskBoardProjects";
import type { AppleReminderList, AppleRemindersRequest } from "@shared/apple-reminders";
import { deriveTaskBoardProjects } from "@renderer/features/task-board/taskBoardModel";
import {
  createTaskMarkdown,
  parseTaskMarkdown,
  setTaskLifecycle,
  taskFilenameForTitle,
} from "@renderer/features/task-board/taskBoardFiles";
import {
  parseReminderTitle,
  readRemindersSyncId,
  reminderFields,
  setRemindersSyncId,
  syncReminders,
} from "./remindersSync";
import {
  prepareRemindersContainerDeletion,
  finishRemindersContainerDeletion,
  type RemindersDeletionPorts,
} from "./remindersDeletion";
import { removeFileReferencesAtom } from "@renderer/store/fileLifecycleStore";
import { reloadRevisionAtom } from "@renderer/store/fileExplorerStore";
import { reconcileRemindersProjects } from "./remindersProjects";
import {
  appleRemindersActionsAtom,
  appleRemindersSyncAtom,
  initialAppleRemindersSnapshot,
  type AppleRemindersActions,
  type AppleRemindersSyncSnapshot,
} from "@renderer/store/appleRemindersStore";
export { appleRemindersActionsAtom, appleRemindersSyncAtom } from "@renderer/store/appleRemindersStore";
export type { AppleRemindersActions, AppleRemindersSyncSnapshot } from "@renderer/store/appleRemindersStore";

/** One running Mac workspace owns both settings changes and sync checkpoints. */
export const useAppleRemindersSync = () => {
  const store = useStore();
  const workspacePath = getWorkspacePath();
  const workspace = useTaskBoardWorkspace();
  const latest = useRef(workspace);
  latest.current = workspace;
  const { mutateTaskFile } = useTaskFileMutation({
    publishTaskSource: workspace.publishTaskSource,
    refresh: workspace.refresh,
  });
  const projectActions = useTaskBoardProjects({
    workspace,
    mutateTaskFile,
    syncReminders: false,
    notifyError: (...args) => store.set(appleRemindersSyncAtom, (value) => ({ ...value, error: args[1] })),
  });
  const latestProjects = useRef(projectActions);
  latestProjects.current = projectActions;
  useEffect(() => {
    if (!window.config?.isMacOS || typeof window.api?.appleReminders !== "function") return;
    let active = true;
    let busy = false;
    let loaded = false;
    let projectRevision = 0;
    let busyCompletion = Promise.resolve();
    let loadCompletion = Promise.resolve();
    let state = emptyRemindersSyncState();
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const current = () => active && getWorkspacePath() === workspacePath;
    const publish = (patch: Partial<AppleRemindersSyncSnapshot>) => {
      if (current()) store.set(appleRemindersSyncAtom, (previous) => ({ ...previous, ...patch }));
    };
    store.set(appleRemindersSyncAtom, { ...initialAppleRemindersSnapshot(), workspacePath });
    const callApple = (request: AppleRemindersRequest) => {
      if (!current()) throw new Error("The workspace changed before Reminders could be accessed.");
      const operation = () => window.api.appleReminders(request, workspacePath);
      return request.type === "snapshot" ? operation() : runWorkspaceMutation(operation);
    };
    const save = async (next: RemindersSyncState) => {
      if (!current()) throw new Error("Workspace changed before Reminders settings could be saved.");
      if (!validateRemindersSyncState(next))
        throw new Error("Reminders settings contain an invalid project, task or list.");
      await runWorkspaceMutation(() =>
        window.api.writeRemindersSyncState(workspacePath, next, state.taskDeletionIntents ?? []),
      );
      if (!current()) throw new Error("Workspace changed while saving Reminders settings.");
      state = structuredClone(next);
      publish({
        enabled: state.enabled,
        mappings: state.mappings,
        sourceId: state.sourceId,
      });
    };
    const reloadState = async () => {
      const saved = await window.api.readRemindersSyncState(workspacePath);
      if (!current()) throw new Error("The workspace changed while Reminders settings were loading.");
      if (!validateRemindersSyncState(saved))
        throw new Error("Saved Reminders settings are invalid and have been preserved.");
      state = structuredClone(saved);
      publish({
        enabled: state.enabled,
        sourceId: state.sourceId,
        mappings: state.mappings,
        pendingCreate: state.pendingCreate,
        pendingContainerDeletion: state.pendingContainerDeletion,
      });
    };
    const deletionPorts = (): RemindersDeletionPorts => {
      let generation = getWorkspaceTransitionGeneration();
      const projectsAtStart = projectRevision;
      return {
        current: () =>
          current() &&
          !isWorkspaceTransitionActive() &&
          getWorkspaceTransitionGeneration() === generation &&
          projectRevision === projectsAtStart &&
          store.get(taskBoardProjectMutationCountAtom) === 0,
        tasks: () => latest.current.getSnapshot().discoveredTasks,
        dirty: (path) => {
          const buffer = store.get(fileBuffersByPathAtom)[path];
          return Boolean(buffer && buffer.editorText !== buffer.savedText);
        },
        read: async (task) => {
          const buffer = store.get(fileBuffersByPathAtom)[task.path];
          if (buffer && buffer.editorText !== buffer.savedText)
            throw new Error(`Save “${task.title}” before deleting its project.`);
          const loaded = await readTextFile(task.path);
          if (!current()) throw new Error("The workspace changed while reading the task.");
          if (!loaded.success) throw new Error(loaded.error ?? "The project task could not be read.");
          return loaded.content;
        },
        exists: (path) => window.api.remindersTaskFileExists(workspacePath, path),
        trash: async (path, contentHash) => {
          const task = latest.current.getSnapshot().discoveredTasks.find((item) => item.relativePath === path);
          const lease = beginWorkspaceTransition(store, "Moving deleted project notes to Trash");
          if (!lease) throw new Error("Finish the current workspace operation before deleting project notes.");
          try {
            await waitForWorkspaceActivity();
            if (!current() || !lease.gateEdits())
              throw new Error("Finish editing the note before deleting its project.");
            const buffer = task ? store.get(fileBuffersByPathAtom)[task.path] : undefined;
            if (buffer && buffer.editorText !== buffer.savedText) throw new Error(`Save “${path}” before deleting it.`);
            if (!lease.commit()) throw new Error("Project deletion was cancelled.");
            const result = await runWorkspaceMutation(
              () => window.api.trashRemindersTaskFile(workspacePath, path, contentHash),
              lease,
            );
            if (!current()) throw new Error("The workspace changed during project deletion.");
            if (!result.success) throw new Error(result.error);
            if (task) store.set(removeFileReferencesAtom, { removedItems: [task], notesDirectoryPath: workspacePath });
            store.set(reloadRevisionAtom, (revision) => revision + 1);
          } finally {
            lease.release();
            generation = getWorkspaceTransitionGeneration();
          }
        },
        removeProject: async (project) => {
          const paths = new Set(state.pendingContainerDeletion?.tasks.map((task) => task.path) ?? []);
          const success = await latest.current.persistConfig((config) => ({
            ...config,
            projects: config.projects.filter(
              (item) => taskBoardProjectNameKey(item.name) !== taskBoardProjectNameKey(project),
            ),
            taskOrder: config.taskOrder.filter((path) => !paths.has(path)),
            ...(config.pinnedTasks ? { pinnedTasks: config.pinnedTasks.filter((path) => !paths.has(path)) } : {}),
          }));
          if (!success)
            throw new Error(
              "Task notes were moved to Trash, but the project settings still need to be removed. Retry deletion.",
            );
          await latest.current.refresh();
        },
        apple: callApple,
        save,
      };
    };
    const assertAccountOwner = async () => {
      if (!state.sourceId) throw new Error("Choose a Reminders account before syncing.");
      const ownership = await window.api.getRemindersAccountOwnership(workspacePath, state.sourceId);
      if (!current()) throw new Error("The workspace changed before Reminders sync started.");
      publish({ ownerWorkspacePath: ownership.ownerWorkspacePath });
      if (ownership.ownerWorkspacePath !== workspacePath)
        throw new Error(
          "This Reminders account is not bound to this workspace. Enable it here or open its owning workspace.",
        );
    };
    const run = async (operation: () => Promise<void | string>, throwErrors = false) => {
      if (!current() || busy || !loaded) return;
      busy = true;
      let finish!: () => void;
      busyCompletion = new Promise<void>((resolve) => {
        finish = resolve;
      });
      publish({ busy: true });
      let operationError: string | null = null;
      try {
        const warning = await operation();
        operationError = typeof warning === "string" ? warning : null;
      } catch (cause) {
        operationError = cause instanceof Error ? cause.message : String(cause);
        if (throwErrors) throw cause;
      } finally {
        busy = false;
        finish();
        // A journal written during an active operation is not interrupted recovery.
        publish({
          busy: false,
          error: operationError,
          pendingCreate: state.pendingCreate,
          pendingContainerDeletion: state.pendingContainerDeletion,
        });
      }
    };
    const syncNow = () =>
      run(async () => {
        await reloadState();
        let snapshot = latest.current.getSnapshot();
        if (
          !state.enabled ||
          !snapshot.hasLoaded ||
          snapshot.isLoading ||
          snapshot.error ||
          snapshot.configStatus === "invalid"
        )
          return store.get(appleRemindersSyncAtom).error ?? undefined;
        if (snapshot.projectRecovery) throw new Error("Finish the pending project operation before syncing Reminders.");
        await assertAccountOwner();
        if (state.pendingContainerDeletion?.confirmed) {
          state = await finishRemindersContainerDeletion(state, deletionPorts());
          publish({ pendingContainerDeletion: state.pendingContainerDeletion, lastSyncedAt: Date.now() });
          return;
        }
        const generation = getWorkspaceTransitionGeneration();
        let ownedProjectMutation = false;
        const scopeCurrent = () =>
          current() &&
          !isWorkspaceTransitionActive() &&
          getWorkspaceTransitionGeneration() === generation &&
          (ownedProjectMutation || store.get(taskBoardProjectMutationCountAtom) === 0);
        if (!scopeCurrent()) return store.get(appleRemindersSyncAtom).error ?? undefined;
        const listingResponse = await callApple({ type: "snapshot", calendarIds: [], includeReadOnlyLists: true });
        if (!scopeCurrent()) return store.get(appleRemindersSyncAtom).error ?? undefined;
        if (!listingResponse.success) throw new Error(listingResponse.error);
        const listing = listingResponse.snapshot;
        if (!listing) throw new Error("Apple Reminders did not return its accounts and lists.");
        publish({ lists: listing.lists, defaultSourceId: listing.defaultSourceId });
        const projectResult = await reconcileRemindersProjects(
          state,
          deriveTaskBoardProjects(snapshot.discoveredTasks, snapshot.configuredProjects),
          listing,
          {
            current: scopeCurrent,
            apple: async (request) => {
              if (!scopeCurrent()) throw new Error("Workspace changed.");
              return callApple(request);
            },
            save,
            createProject: async (name) => {
              if (!scopeCurrent()) throw new Error("Workspace changed.");
              ownedProjectMutation = true;
              try {
                if (!(await latestProjects.current.createProject({ name })))
                  throw new Error(`Could not import the “${name}” Reminders list as a project.`);
              } finally {
                ownedProjectMutation = false;
              }
            },
            renameProject: async (from, to) => {
              if (!scopeCurrent()) throw new Error("Workspace changed.");
              ownedProjectMutation = true;
              try {
                if (!(await latestProjects.current.updateProject(from, { name: to })))
                  throw new Error(`Could not rename project “${from}”. Finish its recovery before syncing.`);
              } finally {
                ownedProjectMutation = false;
              }
            },
          },
        );
        state = projectResult.state;
        if (!scopeCurrent()) return store.get(appleRemindersSyncAtom).error ?? undefined;
        let runtimeLists: AppleReminderList[] = projectResult.lists;
        publish({
          lists: runtimeLists,
          projects: projectResult.projects,
          sourceId: state.sourceId,
          mappings: state.mappings,
        });
        snapshot = latest.current.getSnapshot();
        const projectsAtStart = projectRevision;
        const canContinue = () => scopeCurrent() && projectRevision === projectsAtStart;
        const assertCurrent = () => {
          if (!canContinue()) throw new Error("Reminders sync stopped because a workspace operation started.");
        };
        const dirty = (path: string) => {
          const buffer = store.get(fileBuffersByPathAtom)[path];
          return Boolean(buffer && buffer.editorText !== buffer.savedText);
        };
        const result = await syncReminders(state, snapshot.discoveredTasks, {
          current: canContinue,
          dirty,
          read: async (task) => {
            assertCurrent();
            const buffer = store.get(fileBuffersByPathAtom)[task.path];
            if (buffer) return buffer.editorText;
            const result = await readTextFile(task.path);
            assertCurrent();
            if (!result.success) throw new Error(result.error ?? `Could not read ${task.relativePath}.`);
            return store.get(fileBuffersByPathAtom)[task.path]?.editorText ?? result.content;
          },
          mutate: async (task, transform) => {
            assertCurrent();
            if (dirty(task.path)) throw new Error(`Save “${task.title}” before syncing its reminder.`);
            const result = await mutateTaskFile(
              task,
              (source) => {
                assertCurrent();
                if (dirty(task.path)) throw new Error(`Save “${task.title}” before syncing its reminder.`);
                return transform(source);
              },
              { refreshAfter: false },
            );
            assertCurrent();
            if (!result.success) throw new Error(result.error ?? `Could not update ${task.relativePath}.`);
          },
          planPath: async (fields, taskId) => {
            assertCurrent();
            const directory = await getTaskCreationDirectory();
            assertCurrent();
            const filename = taskFilenameForTitle(parseReminderTitle(fields.title).title);
            const path = [directory, filename].filter(Boolean).join("/");
            if (!(await window.api.remindersTaskFileExists(workspacePath, path))) {
              assertCurrent();
              return path;
            }
            assertCurrent();
            return [directory, `${filename.slice(0, -3)} ${taskId}.md`].filter(Boolean).join("/");
          },
          recover: async (path, taskId) => {
            assertCurrent();
            if (!(await window.api.remindersTaskFileExists(workspacePath, path))) {
              assertCurrent();
              return undefined;
            }
            assertCurrent();
            const loaded = await readTextFile(joinFsPath(workspacePath, path));
            assertCurrent();
            if (!loaded.success)
              throw new Error(loaded.error ?? "The interrupted task creation could not be inspected.");
            if (readRemindersSyncId(loaded.content) !== taskId)
              throw new Error(
                "The planned import filename now belongs to another note. Resolve the interrupted creation in Settings.",
              );
            const known = latest.current.getSnapshot().discoveredTasks.find((task) => task.relativePath === path);
            if (known) return parseTaskMarkdown(loaded.content, known) ?? undefined;
            const task = parseTaskMarkdown(loaded.content, {
              id: path,
              path: joinFsPath(workspacePath, path),
              relativePath: path,
              filename: path.split("/").at(-1)!,
              isDirectory: false,
              mimeType: "text/markdown",
            });
            if (!task) throw new Error("The interrupted import is no longer a task.");
            latest.current.publishTaskSource(task, loaded.content, Date.now());
            return task;
          },
          create: async (fields, project, taskId, path) => {
            assertCurrent();
            const { title, stage } = parseReminderTitle(fields.title);
            let source = createTaskMarkdown({
              taskName: title,
              stage,
              project,
              dueDate: fields.dueDate,
              priority: fields.priority,
            });
            if (fields.completed) source = setTaskLifecycle(source, "done");
            source = setRemindersSyncId(source, taskId);
            const slash = path.lastIndexOf("/");
            const directory = slash < 0 ? "" : path.slice(0, slash);
            const result = await createFile(joinFsPath(workspacePath, directory), path.slice(slash + 1), source);
            assertCurrent();
            if (!result.success || result.file.isDirectory)
              throw new Error(
                result.success
                  ? "The imported task file was not returned."
                  : (result.error ?? "Could not import the reminder."),
              );
            const task = parseTaskMarkdown(source, result.file);
            if (!task) throw new Error("The imported reminder could not be read as a task.");
            latest.current.publishTaskSource(task, source, Date.now());
            return task;
          },
          exists: async (relativePath) => {
            assertCurrent();
            const exists = await window.api.remindersTaskFileExists(workspacePath, relativePath);
            assertCurrent();
            return exists;
          },
          apple: async (request) => {
            assertCurrent();
            return callApple(request);
          },
          onSnapshot: (fresh) => {
            runtimeLists = fresh.lists;
            publish({
              lists: fresh.lists,
              defaultSourceId: fresh.defaultSourceId,
              pendingReminders: state.pendingCreate
                ? fresh.reminders.filter(
                    (reminder) =>
                      reminder.calendarId === state.pendingCreate!.fields.calendarId &&
                      !Object.entries(state.links).some(
                        ([taskId, link]) =>
                          taskId !== state.pendingCreate!.taskId &&
                          !link.detached &&
                          (link.reminderId === reminder.id ||
                            (link.externalId && link.externalId === reminder.externalId)),
                      ),
                  )
                : undefined,
            });
          },
          save: async (next) => {
            assertCurrent();
            await save(next);
            assertCurrent();
          },
          uuid: () => crypto.randomUUID(),
        });
        assertCurrent();
        state = result.state;
        publish({
          lists: result.lists,
          lastSyncedAt: Date.now(),
        });
        return projectResult.warnings.length ? projectResult.warnings.slice(0, 5).join(" ") : undefined;
      });
    const schedule = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void syncNow(), 1000);
    };
    const actions: AppleRemindersActions = {
      connect: () =>
        run(async () => {
          const result = await callApple({ type: "snapshot", calendarIds: [], requestAccess: true });
          if (!current()) return;
          if (!result.success) throw new Error(result.error);
          publish({ lists: result.snapshot?.lists ?? [], defaultSourceId: result.snapshot?.defaultSourceId });
        }),
      setEnabled: async (enabled) => {
        await run(async () => {
          await reloadState();
          const sourceId = state.sourceId ?? store.get(appleRemindersSyncAtom).defaultSourceId;
          if (enabled && !sourceId) throw new Error("Choose a Reminders account before enabling sync.");
          await save({ ...state, enabled, ...(sourceId ? { sourceId } : {}) });
        });
        if (enabled) schedule();
      },
      setSource: (sourceId) =>
        run(async () => {
          if (sourceId === state.sourceId) return;
          await save({ ...state, sourceId, enabled: false });
        }),
      resolvePending: (reminderId) =>
        run(async () => {
          const pending = state.pendingCreate;
          if (!pending) return;
          const next = structuredClone(state);
          if (reminderId) {
            const list = await callApple({ type: "snapshot", calendarIds: [], includeReadOnlyLists: true });
            if (!current()) return;
            if (!list.success) throw new Error(list.error);
            const response = await callApple({
              type: "snapshot",
              calendarIds: list.snapshot?.lists.map((item) => item.id) ?? [],
            });
            if (!current()) return;
            if (!response.success) throw new Error(response.error);
            const reminder = response.snapshot?.reminders.find((item) => item.id === reminderId);
            if (!reminder || reminder.calendarId !== pending.fields.calendarId)
              throw new Error("Select an existing reminder from the interrupted task’s list.");
            if (
              Object.entries(state.links).some(
                ([taskId, link]) =>
                  taskId !== pending.taskId &&
                  !link.detached &&
                  (link.reminderId === reminder.id || (link.externalId && link.externalId === reminder.externalId)),
              )
            )
              throw new Error(
                "That Apple reminder is already paired with another Obim task. Choose an unpaired reminder.",
              );
            if (!(await window.api.remindersTaskFileExists(workspacePath, pending.path)))
              throw new Error("Restore the interrupted task note before linking its Apple reminder.");
            if (!current()) return;
            const local = await readTextFile(joinFsPath(workspacePath, pending.path));
            if (!current()) return;
            if (!local.success || readRemindersSyncId(local.content) !== pending.taskId)
              throw new Error(
                "The interrupted task note’s identity changed. Restore its original note before linking the reminder.",
              );
            next.links[pending.taskId] = {
              path: pending.path,
              reminderId: reminder.id,
              ...(reminder.externalId ? { externalId: reminder.externalId } : {}),
              base: reminderFields(reminder),
            };
          }
          delete next.pendingCreate;
          await save(next);
          publish({ pendingReminders: undefined });
          schedule();
        }),
      setMapping: (project, calendarId) =>
        run(async () => {
          await reloadState();
          if (state.pendingContainerDeletion?.confirmed)
            throw new Error("Finish the pending project deletion before changing list connections.");
          const key = taskBoardProjectNameKey(project);
          if (
            calendarId &&
            state.mappings.some(
              (mapping) =>
                !mapping.detached &&
                mapping.calendarId === calendarId &&
                taskBoardProjectNameKey(mapping.project) !== key,
            )
          )
            throw new Error("Choose a different Reminders list for each project.");
          const mappings = state.mappings.filter(
            (mapping) =>
              taskBoardProjectNameKey(mapping.project) !== key &&
              !(calendarId && mapping.detached && mapping.calendarId === calendarId),
          );
          const old = state.mappings.find((mapping) => taskBoardProjectNameKey(mapping.project) === key);
          if (calendarId) {
            const list = store.get(appleRemindersSyncAtom).lists.find((item) => item.id === calendarId);
            if (!list) throw new Error("Refresh Reminders lists before linking this project.");
            if (state.sourceId && list.sourceId !== state.sourceId)
              throw new Error("Choose a list in the selected Reminders account.");
            mappings.push({ project, calendarId, baseProject: project, baseTitle: list.title });
          } else if (old) mappings.push({ ...old, detached: true });
          const next = { ...state, mappings };
          const pending = next.pendingContainerDeletion;
          if (
            calendarId &&
            pending &&
            !pending.confirmed &&
            pending.calendarId === old?.calendarId &&
            taskBoardProjectNameKey(pending.project) === key
          )
            delete next.pendingContainerDeletion;
          await save(next);
          schedule();
        }),
      syncNow,
      deleteProject: async (project) => {
        await loadCompletion;
        while (busy && current()) await busyCompletion;
        let deleted = false;
        await run(async () => {
          if (!state.enabled) throw new Error("Enable Reminders sync before deleting a linked project.");
          await assertAccountOwner();
          const response = await callApple({
            type: "snapshot",
            calendarIds: state.mappings.map((mapping) => mapping.calendarId),
            includeReadOnlyLists: true,
          });
          if (!current()) return;
          if (!response.success) throw new Error(response.error);
          if (!response.snapshot) throw new Error("Apple did not return the list snapshot required for deletion.");
          const ports = deletionPorts();
          state = await prepareRemindersContainerDeletion(state, project, "to-apple", response.snapshot, ports);
          state = await finishRemindersContainerDeletion(state, ports);
          publish({ pendingContainerDeletion: undefined, mappings: state.mappings, lastSyncedAt: Date.now() });
          deleted = true;
        });
        return deleted;
      },
      confirmRemoteDeletion: (project) =>
        run(async () => {
          const pending = state.pendingContainerDeletion;
          if (!pending || taskBoardProjectNameKey(pending.project) !== taskBoardProjectNameKey(project)) return;
          if (!state.enabled) throw new Error("Enable Reminders sync before confirming a project deletion.");
          await assertAccountOwner();
          const catalog = await callApple({ type: "snapshot", calendarIds: [], includeReadOnlyLists: true });
          if (!current()) return;
          if (!catalog.success) throw new Error(catalog.error);
          const response = await callApple({
            type: "snapshot",
            calendarIds: catalog.snapshot?.lists.map((list) => list.id) ?? [],
            includeReadOnlyLists: true,
          });
          if (!current()) return;
          if (!response.success) throw new Error(response.error);
          if (!response.snapshot) throw new Error("Apple did not return the list snapshot required for deletion.");
          const ports = deletionPorts();
          state = await prepareRemindersContainerDeletion(state, project, pending.direction, response.snapshot, ports);
          state = await finishRemindersContainerDeletion(state, ports);
          publish({ pendingContainerDeletion: undefined, mappings: state.mappings, lastSyncedAt: Date.now() });
        }),
      renameProject: async (from, to) => {
        await loadCompletion;
        while (busy && current()) await busyCompletion;
        if (!current()) return;
        if (!loaded)
          throw new Error(
            "Reminders settings could not be loaded. Relink the project in Settings after repairing them.",
          );
        await run(async () => {
          const fromKey = taskBoardProjectNameKey(from);
          if (!state.mappings.some((mapping) => taskBoardProjectNameKey(mapping.project) === fromKey)) return;
          const mappings =
            to === null
              ? state.mappings.map((mapping) =>
                  taskBoardProjectNameKey(mapping.project) === fromKey ? { ...mapping, detached: true } : mapping,
                )
              : state.mappings.map((mapping) =>
                  taskBoardProjectNameKey(mapping.project) === fromKey ? { ...mapping, project: to } : mapping,
                );
          await save({ ...state, mappings });
          schedule();
        }, true);
      },
    };
    store.set(appleRemindersActionsAtom, actions);
    loadCompletion = window.api
      .readRemindersSyncState(workspacePath)
      .then(async (saved) => {
        if (!current()) return;
        if (!validateRemindersSyncState(saved))
          throw new Error("Saved Reminders settings are invalid and have been preserved.");
        state = saved;
        const ownership = state.sourceId
          ? await window.api.getRemindersAccountOwnership(workspacePath, state.sourceId)
          : undefined;
        if (!current()) return;
        loaded = true;
        publish({
          loaded: true,
          enabled: state.enabled,
          mappings: state.mappings,
          sourceId: state.sourceId,
          pendingCreate: state.pendingCreate,
          ownerWorkspacePath: ownership?.ownerWorkspacePath,
          pendingContainerDeletion: state.pendingContainerDeletion,
        });
        schedule();
      })
      .catch((error) => publish({ loaded: true, error: error instanceof Error ? error.message : String(error) }));
    const unsubscribe = workspace.subscribe(schedule);
    const unsubscribeProjects = store.sub(taskBoardProjectMutationCountAtom, () => {
      projectRevision += 1;
      schedule();
    });
    const interval = setInterval(() => void syncNow(), 30_000);
    window.addEventListener("focus", schedule);
    return () => {
      active = false;
      if (debounce) clearTimeout(debounce);
      clearInterval(interval);
      window.removeEventListener("focus", schedule);
      unsubscribe();
      unsubscribeProjects();
      if (store.get(appleRemindersActionsAtom) === actions) store.set(appleRemindersActionsAtom, null);
    };
  }, [store, workspacePath, workspace.subscribe, mutateTaskFile]);
  useEffect(() => {
    if (!window.config?.isMacOS) return;
    const projects = deriveTaskBoardProjects(workspace.discoveredTasks, workspace.configuredProjects).map(
      ({ name }) => ({ name }),
    );
    store.set(appleRemindersSyncAtom, (previous) => ({ ...previous, projects }));
  }, [store, workspace.configuredProjects, workspace.discoveredTasks]);
};
