import { useStore } from "jotai";
import { useEffect, useRef } from "react";
import { emptyRemindersSyncState, validateRemindersSyncState, type RemindersSyncState } from "@shared/reminders-sync";
import {
  emptyRemindersSectionSyncState,
  validateRemindersSectionSyncState,
  type RemindersSectionSyncState,
} from "@shared/reminders-section-sync";
import { createRemindersSectionsAdapter } from "./remindersSections";
import { setReminderNotes } from "./remindersNotes";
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
  workspaceTransitionAtom,
  pdfLinkEditGateAtom,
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
import { parseReminderTitle, readRemindersSyncId, setRemindersSyncId, syncReminders } from "./remindersSync";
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
    let mode: "legacy" | "sections" = "legacy";
    let sectionsState = emptyRemindersSectionSyncState();
    let sectionsAdapter: ReturnType<typeof createRemindersSectionsAdapter> | undefined;
    let adapterConnection: string | undefined;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let pendingSync = false;
    let waitingForWorkspace = false;
    let waitingForTransition = false;
    let watchRequested = false;
    let watchError: string | null = null;
    const waitingForSavedTasks = new Set<string>();
    const current = () => active && getWorkspacePath() === workspacePath;
    const legacyDevelopmentBlocked = () => mode === "legacy" && window.config.isDevelopment === true;
    const syncEnabled = () => state.enabled && !legacyDevelopmentBlocked();
    const assertLegacyAvailable = () => {
      if (legacyDevelopmentBlocked())
        throw new Error(
          "Project-list sync is paused in development. Set up a separate list with sections for testing.",
        );
    };
    const publish = (patch: Partial<AppleRemindersSyncSnapshot>) => {
      if (current()) store.set(appleRemindersSyncAtom, (previous) => ({ ...previous, ...patch }));
    };
    const updateWatcher = async (retry = false) => {
      const watching =
        current() && loaded && syncEnabled() && store.get(appleRemindersSyncAtom).ownerWorkspacePath === workspacePath;
      if (watching === watchRequested && !(watching && retry)) return;
      watchRequested = watching;
      if (!watching) {
        watchError = null;
        if (!syncEnabled()) {
          pendingSync = false;
          if (debounce) clearTimeout(debounce);
          debounce = undefined;
        }
      }
      try {
        await window.api.setAppleRemindersWatching(workspacePath, watching);
      } catch (cause) {
        if (!current() || !watchRequested) return;
        watchError = cause instanceof Error ? cause.message : String(cause);
        publish({ error: watchError });
      }
    };
    store.set(appleRemindersSyncAtom, { ...initialAppleRemindersSnapshot(), workspacePath });
    const callNative = async (request: AppleRemindersRequest) => {
      if (!current()) throw new Error("The workspace changed before Reminders could be accessed.");
      if (request.type !== "snapshot") assertLegacyAvailable();
      const writesNotes =
        ((request.type === "upsert" || request.type === "section-upsert") && request.reminder.notes !== undefined) ||
        request.type === "remove-legacy-marker";
      const scopedRequest =
        writesNotes && state.notesSyncRevision ? { ...request, notesSyncRevision: state.notesSyncRevision } : request;
      const operation = () => window.api.appleReminders(scopedRequest, workspacePath);
      const response = await (request.type === "snapshot" || request.type === "section-snapshot"
        ? operation()
        : runWorkspaceMutation(operation));
      if (response.success && response.sectionSnapshot && mode === "sections")
        publish({ rootList: response.sectionSnapshot.list });
      return response;
    };
    const callApple = (request: AppleRemindersRequest) => {
      if (mode !== "sections") return callNative(request);
      const connection = sectionsState.connection;
      if (!connection) throw new Error("Choose a Reminders list before syncing project sections.");
      const key = JSON.stringify(connection);
      if (!sectionsAdapter || adapterConnection !== key) {
        sectionsAdapter = createRemindersSectionsAdapter(connection, callNative);
        adapterConnection = key;
      }
      return sectionsAdapter.apple(request);
    };
    const publishState = () =>
      publish({
        mode,
        enabled: syncEnabled(),
        syncNotes: state.syncNotes !== false,
        legacyDevelopmentBlocked: legacyDevelopmentBlocked(),
        mappings: state.mappings,
        sourceId: state.sourceId,
        listId: mode === "sections" ? sectionsState.connection?.calendarId : undefined,
        ...(mode === "sections" && !sectionsState.connection
          ? { rootList: undefined, ownerWorkspacePath: undefined }
          : {}),
      });
    const save = async (next: RemindersSyncState, connection = sectionsState.connection) => {
      if (!current()) throw new Error("Workspace changed before Reminders settings could be saved.");
      assertLegacyAvailable();
      if (!validateRemindersSyncState(next))
        throw new Error("Reminders settings contain an invalid project, task or list.");
      if (mode === "sections") {
        const wrapper: RemindersSectionSyncState = { version: 3, ...(connection ? { connection } : {}), engine: next };
        if (!validateRemindersSectionSyncState(wrapper))
          throw new Error("The selected Reminders list connection is invalid.");
        await runWorkspaceMutation(() =>
          window.api.writeRemindersSectionSyncState(workspacePath, wrapper, state.taskDeletionIntents ?? []),
        );
        if (!current()) throw new Error("Workspace changed while saving Reminders settings.");
        sectionsState = structuredClone(wrapper);
      } else {
        await runWorkspaceMutation(() =>
          window.api.writeRemindersSyncState(workspacePath, next, state.taskDeletionIntents ?? []),
        );
      }
      if (!current()) throw new Error("Workspace changed while saving Reminders settings.");
      state = structuredClone(next);
      publishState();
      await updateWatcher();
    };
    const reloadState = async () => {
      const saved =
        mode === "sections"
          ? await window.api.readRemindersSectionSyncState(workspacePath)
          : await window.api.readRemindersSyncState(workspacePath);
      if (!current()) throw new Error("The workspace changed while Reminders settings were loading.");
      if (mode === "sections") {
        if (!validateRemindersSectionSyncState(saved))
          throw new Error("Saved section sync settings are invalid and have been preserved.");
        sectionsState = structuredClone(saved);
        state = structuredClone(saved.engine);
      } else {
        if (!validateRemindersSyncState(saved))
          throw new Error("Saved Reminders settings are invalid and have been preserved.");
        state = structuredClone(saved);
      }
      publishState();
      publish({ pendingCreate: state.pendingCreate, pendingContainerDeletion: state.pendingContainerDeletion });
      await updateWatcher();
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
              () =>
                mode === "sections"
                  ? window.api.trashRemindersSectionTaskFile(workspacePath, path, contentHash)
                  : window.api.trashRemindersTaskFile(workspacePath, path, contentHash),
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
      const ownership =
        mode === "sections" && sectionsState.connection
          ? await window.api.getRemindersListOwnership(
              workspacePath,
              state.sourceId,
              sectionsState.connection.calendarId,
            )
          : await window.api.getRemindersAccountOwnership(workspacePath, state.sourceId);
      if (!current()) throw new Error("The workspace changed before Reminders sync started.");
      publish({ ownerWorkspacePath: ownership.ownerWorkspacePath });
      if (ownership.ownerWorkspacePath !== workspacePath)
        throw new Error(
          "This Reminders account is not bound to this workspace. Enable it here or open its owning workspace.",
        );
      await updateWatcher();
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
        if (isWorkspaceTransitionActive() || store.get(workspaceTransitionAtom)) waitingForTransition = true;
        operationError = cause instanceof Error ? cause.message : String(cause);
        if (throwErrors) throw cause;
      } finally {
        busy = false;
        finish();
        // A journal written during an active operation is not interrupted recovery.
        publish({
          busy: false,
          error: operationError ?? watchError,
          pendingCreate: state.pendingCreate,
          pendingContainerDeletion: state.pendingContainerDeletion,
        });
        if (pendingSync) schedule();
      }
    };
    const synchronize = async () => {
      await reloadState();
      let snapshot = latest.current.getSnapshot();
      if (!syncEnabled()) return store.get(appleRemindersSyncAtom).error ?? undefined;
      if (!snapshot.hasLoaded || snapshot.isLoading || snapshot.error || snapshot.configStatus === "invalid") {
        waitingForWorkspace = true;
        return store.get(appleRemindersSyncAtom).error ?? undefined;
      }
      waitingForWorkspace = false;
      if (snapshot.projectRecovery) {
        waitingForWorkspace = true;
        throw new Error("Finish the pending project operation before syncing Reminders.");
      }
      await assertAccountOwner();
      if (state.pendingContainerDeletion?.confirmed) {
        state = await finishRemindersContainerDeletion(state, deletionPorts());
        publish({ pendingContainerDeletion: state.pendingContainerDeletion, lastSyncedAt: Date.now() });
        return;
      }
      const generation = getWorkspaceTransitionGeneration();
      let ownedProjectMutation = false;
      const scopeCurrent = () => {
        if (!current()) return false;
        if (isWorkspaceTransitionActive() || store.get(workspaceTransitionAtom)) {
          waitingForTransition = true;
          return false;
        }
        if (getWorkspaceTransitionGeneration() !== generation) {
          pendingSync = true;
          return false;
        }
        return ownedProjectMutation || store.get(taskBoardProjectMutationCountAtom) === 0;
      };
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
        const unsaved = Boolean(buffer && buffer.editorText !== buffer.savedText);
        if (unsaved) waitingForSavedTasks.add(path);
        return unsaved;
      };
      const result = await syncReminders(state, snapshot.discoveredTasks, {
        syncTags: mode === "sections",
        syncNotes: state.syncNotes !== false,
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
          if (!loaded.success) throw new Error(loaded.error ?? "The interrupted task creation could not be inspected.");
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
            ...(mode === "sections" ? { tags: fields.tags } : {}),
          });
          if (fields.completed) source = setTaskLifecycle(source, "done");
          source = setRemindersSyncId(source, taskId);
          if (fields.notes !== undefined) source = setReminderNotes(source, fields.notes);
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
    };
    const syncNow = () => {
      if (legacyDevelopmentBlocked() || !current() || !loaded) return Promise.resolve();
      if (busy) {
        pendingSync = true;
        return busyCompletion;
      }
      if (debounce) clearTimeout(debounce);
      debounce = undefined;
      pendingSync = false;
      return run(synchronize);
    };
    const schedule = () => {
      if (!current() || !loaded || !syncEnabled()) {
        pendingSync = false;
        return;
      }
      pendingSync = true;
      if (debounce) clearTimeout(debounce);
      debounce = undefined;
      if (!busy)
        debounce = setTimeout(() => {
          debounce = undefined;
          void syncNow();
        }, 1000);
    };
    const readSetupSnapshot = async (connection: NonNullable<RemindersSectionSyncState["connection"]>) => {
      const adapter = createRemindersSectionsAdapter(connection, callNative);
      const response = await adapter.apple({ type: "snapshot", calendarIds: [] });
      if (!response.success) throw new Error(response.error);
      const snapshot = adapter.snapshot();
      if (!snapshot) throw new Error("Apple did not return the section and tag metadata required for sync.");
      return snapshot;
    };
    const actions: AppleRemindersActions = {
      connect: () =>
        run(async () => {
          const result =
            mode === "sections" && sectionsState.connection
              ? await callApple({ type: "snapshot", calendarIds: [], requestAccess: true })
              : await callNative({ type: "snapshot", calendarIds: [], requestAccess: true });
          if (!current()) return;
          if (!result.success) throw new Error(result.error);
          if (!result.snapshot) throw new Error("Apple Reminders did not return its lists.");
          publish(
            mode === "sections" && !sectionsState.connection
              ? { availableLists: result.snapshot.lists, defaultSourceId: result.snapshot.defaultSourceId }
              : { lists: result.snapshot.lists, defaultSourceId: result.snapshot.defaultSourceId },
          );
        }),
      startSections: () =>
        run(async () => {
          await reloadState();
          if (syncEnabled()) throw new Error("Pause project-list sync before setting up a section list.");
          if (state.pendingCreate || state.pendingContainerDeletion || state.taskDeletionIntents?.length)
            throw new Error("Finish the pending Reminders operation before setting up another connection.");
          const saved = await window.api.readRemindersSectionSyncState(workspacePath);
          if (!validateRemindersSectionSyncState(saved))
            throw new Error("Saved section sync settings are invalid and have been preserved.");
          mode = "sections";
          sectionsState = structuredClone(saved);
          if (
            !saved.connection &&
            saved.engine.syncNotes === undefined &&
            (saved.engine.notesSyncRevision ?? 0) === 0 &&
            state.syncNotes === false
          )
            sectionsState.engine.syncNotes = false;
          state = structuredClone(sectionsState.engine);
          if (saved.engine.syncNotes !== state.syncNotes) {
            await save(state);
            await reloadState();
          }
          sectionsAdapter = undefined;
          publish({
            ...initialAppleRemindersSnapshot(),
            loaded: true,
            workspacePath,
            mode,
            listId: saved.connection?.calendarId,
            sourceId: undefined,
            defaultSourceId: undefined,
            ownerWorkspacePath: undefined,
            rootList: undefined,
            availableLists: undefined,
            pendingCreate: undefined,
            pendingContainerDeletion: undefined,
          });
          publishState();
        }),
      selectList: (calendarId) =>
        run(async () => {
          if (mode !== "sections") throw new Error("Set up project sections before selecting a list.");
          await reloadState();
          if (
            state.enabled ||
            state.mappings.length ||
            Object.keys(state.links).length ||
            state.pendingCreate ||
            state.pendingContainerDeletion
          )
            throw new Error("Disconnect an empty paused connection before changing its Reminders list.");
          const selected = store.get(appleRemindersSyncAtom).availableLists?.find((list) => list.id === calendarId);
          if (!selected || selected.writable === false) throw new Error("Choose an available writable Reminders list.");
          const snapshot = await readSetupSnapshot({ sourceId: selected.sourceId, calendarId });
          await save(
            {
              ...emptyRemindersSyncState(),
              sourceId: selected.sourceId,
              syncNotes: state.syncNotes,
              notesSyncRevision: state.notesSyncRevision,
            },
            { sourceId: selected.sourceId, calendarId },
          );
          publish({ rootList: snapshot.list, lists: [], ownerWorkspacePath: undefined });
        }),
      createList: (title) =>
        run(async () => {
          if (mode !== "sections") throw new Error("Set up project sections before creating a list.");
          await reloadState();
          if (
            sectionsState.connection ||
            state.enabled ||
            state.mappings.length ||
            Object.keys(state.links).length ||
            state.pendingCreate ||
            state.pendingContainerDeletion
          )
            throw new Error("A fresh Reminders list can only be created for an empty paused connection.");
          const sourceId = state.sourceId ?? store.get(appleRemindersSyncAtom).defaultSourceId;
          if (!sourceId) throw new Error("Choose a Reminders account before creating a list.");
          const response = await callNative({ type: "create-section-list", sourceId, title });
          if (!response.success) throw new Error(response.error);
          if (!response.list)
            throw new Error("Apple did not return the new list. Reconnect and choose it before trying again.");
          try {
            await readSetupSnapshot({ sourceId, calendarId: response.list.id });
          } catch (cause) {
            throw new Error(
              `${cause instanceof Error ? cause.message : String(cause)} The new list was kept; reconnect to select it after resolving the issue.`,
              { cause },
            );
          }
          await save(
            {
              ...emptyRemindersSyncState(),
              sourceId,
              syncNotes: state.syncNotes,
              notesSyncRevision: state.notesSyncRevision,
            },
            { sourceId, calendarId: response.list.id },
          );
          publish({
            rootList: response.list,
            availableLists: [...(store.get(appleRemindersSyncAtom).availableLists ?? []), response.list],
            lists: [],
          });
        }),
      setEnabled: async (enabled) => {
        await run(async () => {
          assertLegacyAvailable();
          await reloadState();
          const sourceId = state.sourceId ?? store.get(appleRemindersSyncAtom).defaultSourceId;
          if (enabled && !sourceId) throw new Error("Choose a Reminders account before enabling sync.");
          if (enabled && mode === "sections" && !sectionsState.connection)
            throw new Error("Choose a Reminders list before enabling project section sync.");
          await save({ ...state, enabled, ...(sourceId ? { sourceId } : {}) });
        });
        if (enabled) schedule();
      },
      setSyncNotes: async (enabled) => {
        await run(async () => {
          assertLegacyAvailable();
          await reloadState();
          if ((state.syncNotes !== false) === enabled) return;
          if (state.pendingCreate || state.pendingContainerDeletion || state.taskDeletionIntents?.length)
            throw new Error("Finish the pending Reminders operation before changing note syncing.");
          const previousError = store.get(appleRemindersSyncAtom).error;
          await save({ ...state, syncNotes: enabled });
          await reloadState();
          return previousError ?? undefined;
        });
        if (syncEnabled()) schedule();
      },
      setSource: (sourceId) =>
        run(async () => {
          assertLegacyAvailable();
          if (sourceId === state.sourceId) return;
          if (mode === "sections") {
            if (sectionsState.connection)
              throw new Error(
                "Choose the list’s existing account; changing accounts requires a fresh list connection.",
              );
            publish({ defaultSourceId: sourceId });
            return;
          }
          await save({ ...state, sourceId, enabled: false });
        }),
      resolvePending: (reminderId) =>
        run(async () => {
          assertLegacyAvailable();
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
              // Keep the journaled common version so edits made after creation still merge.
              base: structuredClone(pending.fields),
            };
          }
          delete next.pendingCreate;
          await save(next);
          publish({ pendingReminders: undefined });
          schedule();
        }),
      setMapping: (project, calendarId) =>
        run(async () => {
          assertLegacyAvailable();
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
      syncNow: async () => {
        await updateWatcher(true);
        await syncNow();
      },
      deleteProject: async (project) => {
        await loadCompletion;
        while (busy && current()) await busyCompletion;
        if (legacyDevelopmentBlocked()) return false;
        let deleted = false;
        await run(async () => {
          if (!syncEnabled()) throw new Error("Enable Reminders sync before deleting a linked project.");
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
      confirmRemoteDeletion: async (project) => {
        await loadCompletion;
        while (busy && current()) await busyCompletion;
        if (!current() || !loaded) throw new Error("The workspace changed or Reminders settings could not be loaded.");
        await run(async () => {
          await reloadState();
          const pending = state.pendingContainerDeletion;
          if (!pending || taskBoardProjectNameKey(pending.project) !== taskBoardProjectNameKey(project))
            throw new Error("The deletion request changed. Review it again in Reminders settings.");
          assertLegacyAvailable();
          if (!syncEnabled()) throw new Error("Enable Reminders sync before confirming a project deletion.");
          if (pending.direction === "to-obim" && !pending.confirmed) await synchronize();
          const refreshed = state.pendingContainerDeletion;
          if (
            !refreshed ||
            refreshed.calendarId !== pending.calendarId ||
            refreshed.direction !== pending.direction ||
            refreshed.sourceId !== pending.sourceId ||
            refreshed.sourceId !== state.sourceId ||
            taskBoardProjectNameKey(refreshed.project) !== taskBoardProjectNameKey(project)
          )
            throw new Error("The deletion request changed. Review it again in Reminders settings.");
          const snapshot = latest.current.getSnapshot();
          if (
            !snapshot.hasLoaded ||
            snapshot.isLoading ||
            snapshot.error ||
            snapshot.configStatus === "invalid" ||
            snapshot.projectRecovery
          )
            throw new Error(
              "Wait for the workspace to finish loading and resolve its pending operations before confirming deletion.",
            );
          await assertAccountOwner();
          const catalog = await callApple({ type: "snapshot", calendarIds: [], includeReadOnlyLists: true });
          if (!current()) throw new Error("The workspace changed before deletion could be confirmed.");
          if (!catalog.success) throw new Error(catalog.error);
          const response = await callApple({
            type: "snapshot",
            calendarIds: catalog.snapshot?.lists.map((list) => list.id) ?? [],
            includeReadOnlyLists: true,
          });
          if (!current()) throw new Error("The workspace changed before deletion could be confirmed.");
          if (!response.success) throw new Error(response.error);
          if (!response.snapshot) throw new Error("Apple did not return the list snapshot required for deletion.");
          const ports = deletionPorts();
          state = await prepareRemindersContainerDeletion(
            state,
            project,
            refreshed.direction,
            response.snapshot,
            ports,
          );
          state = await finishRemindersContainerDeletion(state, ports);
          publish({ pendingContainerDeletion: undefined, mappings: state.mappings, lastSyncedAt: Date.now() });
        }, true);
      },
      renameProject: async (from, to) => {
        await loadCompletion;
        if (legacyDevelopmentBlocked()) return;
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
    const savedBuffers = new Map<
      string,
      { source: string; task: ReturnType<typeof parseTaskMarkdown>; revision: number }
    >();
    let savedRevision = 0;
    const savedWorkspaceKey = () => {
      const snapshot = latest.current.getSnapshot();
      if (!snapshot.hasLoaded || snapshot.isLoading || snapshot.error || snapshot.configStatus === "invalid")
        return undefined;
      const buffers = store.get(fileBuffersByPathAtom);
      const tasks = new Map(snapshot.discoveredTasks.map((task) => [task.path, task]));
      for (const [path, buffer] of Object.entries(buffers)) {
        if (!path.startsWith(`${workspacePath}/`)) continue;
        let saved = savedBuffers.get(path);
        if (saved?.source !== buffer.savedText) {
          saved = {
            source: buffer.savedText,
            revision: ++savedRevision,
            task: parseTaskMarkdown(buffer.savedText, {
              id: path,
              path,
              relativePath: path.slice(workspacePath.length + 1),
              filename: path.split("/").at(-1)!,
              isDirectory: false,
              mimeType: "text/markdown",
            }),
          };
          savedBuffers.set(path, saved);
        }
        if (saved.task) tasks.set(path, saved.task);
        else tasks.delete(path);
      }
      for (const path of savedBuffers.keys()) if (!buffers[path]) savedBuffers.delete(path);
      return JSON.stringify({
        projects: snapshot.configuredProjects.map(({ name }) => name).sort(),
        tasks: [...tasks.values()]
          .sort((left, right) => left.path.localeCompare(right.path))
          .map((task) => [
            task.path,
            task.title,
            task.status,
            task.stage,
            task.project,
            task.dueDate,
            task.priority,
            mode === "sections" ? task.tags : undefined,
            task.metadataIssues,
            state.syncNotes !== false ? (savedBuffers.get(task.path)?.revision ?? task.modifiedAtMs) : undefined,
          ]),
      });
    };
    let workspaceKey = savedWorkspaceKey();
    const workspaceChanged = () => {
      const next = savedWorkspaceKey();
      if (next === undefined || (next === workspaceKey && !waitingForWorkspace)) return;
      workspaceKey = next;
      schedule();
    };
    const unsubscribeChanges = window.api.onAppleRemindersChanged((event) => {
      if (!current() || !syncEnabled() || event.workspacePath !== workspacePath) return;
      if (event.type === "error") {
        watchError = event.error;
        publish({ error: watchError });
        return;
      }
      if (event.type === "ready") watchError = null;
      schedule();
    });
    loadCompletion = (async () => {
      const legacy = await window.api.readRemindersSyncState(workspacePath);
      if (!current()) return;
      if (!validateRemindersSyncState(legacy))
        throw new Error("Saved Reminders settings are invalid and have been preserved.");
      const hasSections = typeof window.api.readRemindersSectionSyncState === "function";
      if (hasSections) {
        const saved = await window.api.readRemindersSectionSyncState(workspacePath);
        if (!current()) return;
        if (!validateRemindersSectionSyncState(saved))
          throw new Error("Saved section sync settings are invalid and have been preserved.");
        sectionsState = structuredClone(saved);
        const configuredLegacy =
          legacy.enabled ||
          legacy.sourceId ||
          legacy.mappings.length ||
          Object.keys(legacy.links).length ||
          legacy.pendingCreate ||
          legacy.pendingContainerDeletion;
        mode = saved.connection || !configuredLegacy ? "sections" : "legacy";
      }
      state = mode === "sections" ? structuredClone(sectionsState.engine) : legacy;
      const ownership = state.sourceId
        ? mode === "sections" && sectionsState.connection
          ? await window.api.getRemindersListOwnership(
              workspacePath,
              state.sourceId,
              sectionsState.connection.calendarId,
            )
          : await window.api.getRemindersAccountOwnership(workspacePath, state.sourceId)
        : undefined;
      if (!current()) return;
      loaded = true;
      publishState();
      publish({
        loaded: true,
        pendingCreate: state.pendingCreate,
        ownerWorkspacePath: ownership?.ownerWorkspacePath,
        pendingContainerDeletion: state.pendingContainerDeletion,
      });
      workspaceKey = savedWorkspaceKey();
      await updateWatcher();
      schedule();
    })().catch((error) => publish({ loaded: true, error: error instanceof Error ? error.message : String(error) }));
    const unsubscribe = workspace.subscribe(workspaceChanged);
    let previousBuffers = store.get(fileBuffersByPathAtom);
    const unsubscribeBuffers = store.sub(fileBuffersByPathAtom, () => {
      const next = store.get(fileBuffersByPathAtom);
      const paths = [...new Set([...Object.keys(previousBuffers), ...Object.keys(next)])];
      const changed = paths.some((path) => previousBuffers[path]?.savedText !== next[path]?.savedText);
      const saved = paths.filter(
        (path) =>
          waitingForSavedTasks.has(path) &&
          previousBuffers[path]?.editorText !== previousBuffers[path]?.savedText &&
          next[path]?.editorText === next[path]?.savedText,
      );
      previousBuffers = next;
      if (changed) workspaceChanged();
      for (const path of saved) waitingForSavedTasks.delete(path);
      if (saved.length) schedule();
    });
    const unsubscribeProjects = store.sub(taskBoardProjectMutationCountAtom, () => {
      projectRevision += 1;
      if (store.get(taskBoardProjectMutationCountAtom) === 0) schedule();
    });
    const workspaceOperationFinished = () => {
      if (waitingForTransition && !isWorkspaceTransitionActive() && !store.get(workspaceTransitionAtom)) {
        waitingForTransition = false;
        schedule();
      }
    };
    const unsubscribeTransition = store.sub(workspaceTransitionAtom, workspaceOperationFinished);
    const unsubscribeEditGate = store.sub(pdfLinkEditGateAtom, workspaceOperationFinished);
    const onFocus = () => {
      void updateWatcher(true);
      schedule();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      if (debounce) clearTimeout(debounce);
      void updateWatcher();
      window.removeEventListener("focus", onFocus);
      unsubscribeChanges();
      unsubscribe();
      unsubscribeBuffers();
      unsubscribeProjects();
      unsubscribeTransition();
      unsubscribeEditGate();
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
