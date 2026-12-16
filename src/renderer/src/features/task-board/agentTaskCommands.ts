import { z } from "zod";
import {
  agentTaskSchemas,
  parseAgentTaskRequest,
  type AgentTaskFields,
  type AgentTaskRequest,
  type AgentTaskResult,
} from "@shared/agent-tasks";
import { getFrontmatterProperty, parseFrontmatter, editFrontmatterSource } from "@shared/frontmatter";
import { getTaskProject, taskBoardProjectNameKey, type TaskBoardProject } from "@renderer/shared/taskBoard";
import {
  createTaskMarkdown,
  parseTaskMarkdown,
  readTaskBody,
  replaceTaskBody,
  setTaskLifecycle,
  updateTaskMetadata,
} from "./taskBoardFiles";
import type { TaskBoardTask, TaskFileMutation } from "./taskBoardModel";

export const taskSourceVersion = async (source: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source))))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

export interface AgentTaskPorts {
  current(): boolean;
  generation(): number;
  refresh(): Promise<void>;
  tasks(): readonly TaskBoardTask[];
  projects(): readonly TaskBoardProject[];
  dirty(path: string): boolean;
  read(task: TaskBoardTask, creationRequestId?: string): Promise<string>;
  create(title: string, source: string): Promise<TaskBoardTask>;
  creationStorage: {
    getItem(requestId: string): string | null;
    setItem(requestId: string, value: string, created?: TaskBoardTask): void;
  };
  mutate: TaskFileMutation;
  removePin(task: TaskBoardTask): Promise<boolean>;
}

const creationReceiptSchema = z
  .object({
    inputHash: z.string().regex(/^[a-f0-9]{64}$/u),
    path: agentTaskSchemas.get_task.shape.path.optional(),
  })
  .strict();
const summary = (task: TaskBoardTask) => ({
  path: task.relativePath,
  title: task.title,
  project: getTaskProject(task.project),
  stage: task.stage ?? "backlog",
  status: task.status,
  dueDate: task.dueDate ?? null,
  priority: task.priority ?? null,
  tags: task.tags ?? [],
});
const taskInput = (fields: Partial<AgentTaskFields>) => ({
  ...(fields.title === undefined ? {} : { taskName: fields.title }),
  ...(fields.project === undefined ? {} : { project: fields.project }),
  ...(fields.stage === undefined ? {} : { stage: fields.stage }),
  ...(fields.dueDate === undefined ? {} : { dueDate: fields.dueDate ?? undefined }),
  ...(fields.priority === undefined ? {} : { priority: fields.priority ?? undefined }),
  ...(fields.tags === undefined ? {} : { tags: fields.tags }),
});

/** Serialize agent commands; the shared mutation layer still guards UI and filesystem races. */
export const createAgentTaskHandler = (ports: AgentTaskPorts) => {
  let queue = Promise.resolve();
  let generation = ports.generation();
  const assertCurrent = () => {
    if (!ports.current() || generation !== ports.generation())
      throw new Error("The connected workspace is unavailable or changing.");
  };
  const read = async (task: TaskBoardTask, creationRequestId?: string) => {
    assertCurrent();
    const source = await ports.read(task, creationRequestId);
    assertCurrent();
    return source;
  };
  const detail = async (task: TaskBoardTask, source: string) => ({
    ...summary(task),
    body: readTaskBody(source),
    version: await taskSourceVersion(source),
    hasUnsavedEdits: ports.dirty(task.path),
  });
  const projectName = (requested?: string) => {
    const name = getTaskProject(requested);
    if (taskBoardProjectNameKey(name) === taskBoardProjectNameKey(getTaskProject())) return getTaskProject();
    const found = ports
      .projects()
      .find((project) => taskBoardProjectNameKey(project.name) === taskBoardProjectNameKey(name));
    if (!found) throw new Error("Choose an existing project from list_projects.");
    return found.name;
  };
  const execute = async (request: AgentTaskRequest): Promise<Record<string, unknown>> => {
    assertCurrent();
    await ports.refresh();
    assertCurrent();
    if (request.tool === "list_projects")
      return { projects: ports.projects().map(({ name, hidden }) => ({ name, hidden: hidden ?? false })) };
    if (request.tool === "list_tasks") {
      const { project, query } = request.arguments;
      return {
        tasks: ports
          .tasks()
          .filter(
            (task) =>
              (project === undefined ||
                taskBoardProjectNameKey(getTaskProject(task.project)) === taskBoardProjectNameKey(project)) &&
              (!query ||
                `${task.title}\n${task.preview ?? ""}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())),
          )
          .map(summary),
      };
    }
    if (request.tool === "create_task") {
      const { requestId, ...fields } = request.arguments;
      const inputHash = await taskSourceVersion(JSON.stringify(fields));
      const storedReceipt = ports.creationStorage.getItem(requestId);
      if (storedReceipt !== null) {
        let receipt: z.infer<typeof creationReceiptSchema>;
        try {
          receipt = creationReceiptSchema.parse(JSON.parse(storedReceipt));
        } catch {
          throw new Error("The saved creation receipt is invalid. Check list_tasks before creating another task.");
        }
        if (receipt.inputHash !== inputHash)
          throw new Error("This requestId was already used with different task input.");
        if (!receipt.path)
          throw new Error("The previous creation may have completed. Check list_tasks before creating another task.");
        const task = ports.tasks().find((entry) => entry.relativePath === receipt.path);
        if (!task) throw new Error("The previously created task was moved or removed. Refresh list_tasks.");
        const source = await read(task, requestId);
        const currentTask = parseTaskMarkdown(source, task);
        if (!currentTask) throw new Error("The previously created file is no longer a task. Refresh list_tasks.");
        return { task: await detail(currentTask, source), reused: true };
      }
      let source = createTaskMarkdown({
        ...taskInput(fields),
        taskName: fields.title,
        project: projectName(fields.project),
      });
      if (fields.body !== undefined) source = replaceTaskBody(source, fields.body);
      if (fields.status && fields.status !== "open") source = setTaskLifecycle(source, fields.status);
      assertCurrent();
      // Save intent first so an interrupted creation cannot create a duplicate on retry.
      ports.creationStorage.setItem(requestId, JSON.stringify({ inputHash }));
      const task = await ports.create(fields.title, source);
      let warning: string | undefined;
      try {
        ports.creationStorage.setItem(requestId, JSON.stringify({ inputHash, path: task.relativePath }), task);
      } catch {
        warning = "Task created, but its receipt could not be completed. Check list_tasks before retrying.";
      }
      // Return the committed file even if the workspace changes after creation.
      return { task: await detail(task, source), reused: false, ...(warning ? { warning } : {}) };
    }
    const task = ports.tasks().find((entry) => entry.relativePath === request.arguments.path);
    if (!task) throw new Error("Task not found. Refresh list_tasks after a rename or move.");
    const source = await read(task);
    const currentTask = parseTaskMarkdown(source, task);
    if (!currentTask) throw new Error("This file is no longer a task.");
    if (request.tool === "get_task") return { task: await detail(currentTask, source) };
    const { changes, expectedVersion } = request.arguments;
    if ((await taskSourceVersion(source)) !== expectedVersion)
      throw Object.assign(new Error("Task changed. Read it again before updating."), { code: "stale_version" });
    if (currentTask.metadataIssues.length) throw new Error("Repair the task's metadata before updating it.");
    const fields = { ...changes };
    if (fields.project !== undefined) fields.project = projectName(fields.project);
    let next = source;
    const result = await ports.mutate(task, (latest) => {
      assertCurrent();
      if (latest !== source)
        throw Object.assign(new Error("Task changed. Read it again before updating."), { code: "stale_version" });
      next = updateTaskMetadata(latest, taskInput(fields), task.filename);
      for (const key of ["obim-agent-request-id", "obim-agent-input-hash"]) {
        if (!getFrontmatterProperty(parseFrontmatter(next), key)) continue;
        const edit = editFrontmatterSource(next, { type: "remove", key });
        if (!edit.success) throw new Error(edit.error);
        next = edit.source;
      }
      if (fields.status !== undefined) next = setTaskLifecycle(next, fields.status);
      if (fields.body !== undefined) next = replaceTaskBody(next, fields.body);
      return next;
    });
    if (!result.success)
      throw Object.assign(new Error(result.error ?? "The task could not be saved."), { code: result.errorCode });
    next = result.source ?? next;
    const savedTask = parseTaskMarkdown(next, task)!;
    let warning: string | undefined;
    if (savedTask.status !== "open") {
      try {
        assertCurrent();
        if (!(await ports.removePin(savedTask))) warning = "Task saved, but its board pin could not be cleared.";
      } catch {
        warning = "Task saved, but its board pin could not be cleared.";
      }
    }
    return { task: await detail(savedTask, next), ...(warning ? { warning } : {}) };
  };
  return (input: AgentTaskRequest): Promise<AgentTaskResult> => {
    const requestedGeneration = ports.generation();
    const operation = queue.then(async (): Promise<AgentTaskResult> => {
      generation = requestedGeneration;
      try {
        return { success: true, data: await execute(parseAgentTaskRequest(input)) };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
          ...(error instanceof Error && "code" in error && error.code === "stale_version"
            ? { errorCode: "stale_version" as const }
            : {}),
        };
      }
    });
    queue = operation.then(() => undefined);
    return operation;
  };
};
