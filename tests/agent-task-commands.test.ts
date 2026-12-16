import { expect, test, vi } from "vitest";
import {
  createAgentTaskHandler,
  taskSourceVersion,
  type AgentTaskPorts,
} from "../src/renderer/src/features/task-board/agentTaskCommands";
import {
  createTaskMarkdown,
  parseTaskMarkdown,
  replaceTaskBody,
} from "../src/renderer/src/features/task-board/taskBoardFiles";
import { parseAgentTaskRequest, type AgentTaskRequest, type AgentTaskResult } from "../src/shared/agent-tasks";

const taskFile = (relativePath: string) => ({
  id: relativePath,
  path: `/notes/${relativePath}`,
  relativePath,
  filename: relativePath.split("/").at(-1)!,
  isDirectory: false as const,
  mimeType: "text/markdown",
});
const data = (result: AgentTaskResult) => {
  expect(result.success).toBe(true);
  if (!result.success) throw new Error(result.error);
  return result.data;
};
const savedTask = (result: AgentTaskResult) =>
  data(result).task as {
    path: string;
    version: string;
    body: string;
    status: string;
    dueDate: string | null;
    priority: string | null;
  };

const setup = (initial: Record<string, string> = {}) => {
  const files = new Map(Object.entries(initial));
  const receipts = new Map<string, string>();
  let current = true;
  let generation = 0;
  const dirty = new Set<string>();
  const ports: AgentTaskPorts = {
    current: () => current,
    generation: () => generation,
    refresh: vi.fn(async () => {}),
    tasks: () =>
      [...files].flatMap(([path, source]) => {
        const task = parseTaskMarkdown(source, taskFile(path));
        return task ? [task] : [];
      }),
    projects: () => [{ name: "Research", colorId: "blue" }],
    dirty: (path) => dirty.has(path),
    read: async (task) => files.get(task.relativePath)!,
    creationStorage: {
      getItem: (requestId) => receipts.get(requestId) ?? null,
      setItem: (requestId, value) => {
        receipts.set(requestId, value);
      },
    },
    create: vi.fn(async (title, source) => {
      const path = `Tasks/${title}.md`;
      files.set(path, source);
      return parseTaskMarkdown(source, taskFile(path))!;
    }),
    mutate: vi.fn(async (task, transform) => {
      try {
        files.set(task.relativePath, transform(files.get(task.relativePath)!));
        return { success: true };
      } catch (error) {
        return { success: false, error: String(error) };
      }
    }),
    removePin: vi.fn(async () => true),
  };
  return {
    files,
    receipts,
    dirty,
    ports,
    call: createAgentTaskHandler(ports),
    stop: () => {
      current = false;
    },
    transition: () => {
      generation++;
    },
  };
};
const create: AgentTaskRequest = {
  tool: "create_task",
  arguments: {
    requestId: "issue-123-action-1",
    title: "Review proposal",
    project: "Research",
    body: "Context: [comment](https://example.com/comment)\n- [ ] Verify the design\n",
  },
};

test("creates documented Markdown tasks and exposes projects, summaries, and versioned full content", async () => {
  const h = setup();
  expect(data(await h.call({ tool: "list_projects", arguments: {} })).projects).toEqual([
    { name: "Research", hidden: false },
  ]);
  const task = savedTask(await h.call(create));
  expect(task.body).toBe(create.arguments.body);
  expect(task.version).toMatch(/^[a-f0-9]{64}$/);
  expect(
    data(await h.call({ tool: "list_tasks", arguments: { project: "research", query: "proposal" } })).tasks,
  ).toHaveLength(1);
  expect(data(await h.call({ tool: "list_tasks", arguments: { project: "Elsewhere" } })).tasks).toEqual([]);
  expect(savedTask(await h.call({ tool: "get_task", arguments: { path: task.path } }))).toEqual(task);
  expect(h.files.get(task.path)).toContain("type: task");
  expect(h.files.get(task.path)).not.toContain("obim-agent-");
});

test("persists creation idempotency across handler restarts and serializes concurrent retries", async () => {
  const h = setup();
  const results = await Promise.all([h.call(create), h.call(create)]);
  expect(results.map((result) => data(result).reused)).toEqual([false, true]);
  const restarted = createAgentTaskHandler(h.ports);
  expect(data(await restarted(create)).reused).toBe(true);
  expect(h.ports.create).toHaveBeenCalledTimes(1);
  const conflict = await restarted({ ...create, arguments: { ...create.arguments, title: "Different" } });
  expect(conflict).toMatchObject({ success: false, error: expect.stringContaining("different task input") });
});

test("treats a body starting with YAML as Markdown content during creation and update", async () => {
  const h = setup();
  const body = "---\ntype: other\nprivate: value\n---\nText\n";
  const task = savedTask(await h.call({ ...create, arguments: { ...create.arguments, body } }));
  expect(task.body).toBe(body);
  expect(h.ports.tasks()[0]?.metadataIssues).toEqual([]);
  expect(h.ports.tasks()[0]?.project).toBe("Research");
});

test("retains authored changes on retry and does not recreate moved or removed tasks", async () => {
  const h = setup();
  const task = savedTask(await h.call(create));
  h.files.set(task.path, replaceTaskBody(h.files.get(task.path)!, "Authored changes\n"));
  expect(savedTask(await createAgentTaskHandler(h.ports)(create)).body).toBe("Authored changes\n");
  h.files.delete(task.path);
  expect(await h.call(create)).toMatchObject({ success: false, error: expect.stringContaining("moved or removed") });
  expect(h.ports.create).toHaveBeenCalledTimes(1);
});

test("rejects a stale task index entry when the receipt now points at plain text", async () => {
  const h = setup();
  const task = savedTask(await h.call(create));
  const stale = h.ports.tasks();
  h.ports.tasks = () => stale;
  h.files.set(task.path, "A different note");
  expect(await h.call(create)).toMatchObject({ success: false });
  expect(h.ports.create).toHaveBeenCalledTimes(1);
});

test("rejects corrupt receipts and stops before creation when storage fails", async () => {
  const h = setup();
  h.receipts.set(create.arguments.requestId, "broken JSON");
  expect(await h.call(create)).toMatchObject({ success: false, error: expect.stringContaining("receipt is invalid") });
  h.receipts.clear();
  h.ports.creationStorage.setItem = () => {
    throw new Error("Storage is full");
  };
  expect(await h.call(create)).toEqual({ success: false, error: "Storage is full" });
  expect(h.ports.create).not.toHaveBeenCalled();
});

test("does not duplicate an interrupted creation after a handler restart", async () => {
  const h = setup();
  h.ports.create = vi.fn(async () => {
    throw new Error("Creation interrupted");
  });
  expect(await h.call(create)).toMatchObject({ success: false });
  expect(await createAgentTaskHandler(h.ports)(create)).toMatchObject({
    success: false,
    error: expect.stringContaining("may have completed"),
  });
  expect(h.ports.create).toHaveBeenCalledTimes(1);
});

test("returns the committed task when receipt completion fails and blocks unsafe retries", async () => {
  const h = setup();
  const save = h.ports.creationStorage.setItem;
  h.ports.creationStorage.setItem = (key, value) => {
    if (JSON.parse(value).path) throw new Error("Storage is full");
    save(key, value);
  };
  const result = await h.call(create);
  expect(savedTask(result).path).toBe("Tasks/Review proposal.md");
  expect(data(result).warning).toContain("Task created");
  expect(await createAgentTaskHandler(h.ports)(create)).toMatchObject({ success: false });
  expect(h.ports.create).toHaveBeenCalledTimes(1);
});

test("removes legacy agent fields on update without altering authored frontmatter or the body", async () => {
  const original = createTaskMarkdown({ taskName: "Original", project: "Research" });
  const legacy = original.replace(
    "---\n",
    "---\nobim-agent-request-id: old-request\nobim-agent-input-hash: old-hash\ncustom: keep # authored\n",
  );
  const h = setup({ "Task.md": legacy });
  const result = savedTask(
    await h.call({
      tool: "update_task",
      arguments: { path: "Task.md", expectedVersion: await taskSourceVersion(legacy), changes: { title: "Original" } },
    }),
  );
  expect(h.files.get("Task.md")).toBe(original.replace("---\n", "---\ncustom: keep # authored\n"));
  expect(result.body).toBe(savedTask(await h.call({ tool: "get_task", arguments: { path: "Task.md" } })).body);
});

test("updates metadata and full body in one mutation, preserving authored YAML and clearing optional fields", async () => {
  const source = createTaskMarkdown({
    taskName: "Original",
    project: "Research",
    dueDate: "2026-11-20",
    priority: "high",
    tags: ["source"],
  }).replace("---\n", "---\ncustom: keep # authored comment\n");
  const h = setup({ "Task.md": source });
  const read = savedTask(await h.call({ tool: "get_task", arguments: { path: "Task.md" } }));
  const result = savedTask(
    await h.call({
      tool: "update_task",
      arguments: {
        path: "Task.md",
        expectedVersion: read.version,
        changes: {
          title: "Revised",
          body: "New context\n- [x] Done\n",
          status: "done",
          stage: "review",
          dueDate: null,
          priority: null,
        },
      },
    }),
  );
  expect(result).toMatchObject({ body: "New context\n- [x] Done\n", status: "done", dueDate: null, priority: null });
  expect(h.files.get("Task.md")).toContain("custom: keep # authored comment");
  expect(h.files.get("Task.md")).toContain("task-closed:");
  expect(h.ports.tasks()[0]?.tags).toEqual(["source"]);
  expect(h.ports.mutate).toHaveBeenCalledTimes(1);
  expect(h.ports.removePin).toHaveBeenCalled();
});

test("accepts a stable draft but rejects stale and read-to-write racing updates", async () => {
  const source = createTaskMarkdown({ taskName: "Original" });
  const h = setup({ "Task.md": source });
  const update: AgentTaskRequest = {
    tool: "update_task",
    arguments: { path: "Task.md", expectedVersion: await taskSourceVersion(source), changes: { title: "Revised" } },
  };
  h.dirty.add("/notes/Task.md");
  expect(await h.call(update)).toMatchObject({ success: true });
  h.dirty.clear();
  h.files.set("Task.md", replaceTaskBody(source, "Newer authored content"));
  expect(await h.call(update)).toMatchObject({ success: false, error: expect.stringContaining("changed") });
  h.files.set("Task.md", source);
  h.ports.mutate = async (_task, transform) => {
    h.files.set("Task.md", replaceTaskBody(source, "Racing edit"));
    try {
      transform(h.files.get("Task.md")!);
      return { success: true };
    } catch (error) {
      return { success: false, error: String(error) };
    }
  };
  expect(await h.call(update)).toMatchObject({ success: false, error: expect.stringContaining("changed") });
  expect(h.files.get("Task.md")).toContain("Racing edit");
});

test("preserves saved task success when board pin cleanup fails", async () => {
  const source = createTaskMarkdown({ taskName: "Original" });
  const h = setup({ "Task.md": source });
  h.ports.removePin = async () => false;
  const result = await h.call({
    tool: "update_task",
    arguments: { path: "Task.md", expectedVersion: await taskSourceVersion(source), changes: { status: "cancelled" } },
  });
  expect(data(result).warning).toContain("Task saved");
  expect(savedTask(result).status).toBe("cancelled");
});

test("does not clear pins in another workspace if a transition follows the committed save", async () => {
  const source = createTaskMarkdown({ taskName: "Original" });
  const h = setup({ "Task.md": source });
  const mutate = h.ports.mutate;
  h.ports.mutate = async (...args) => {
    const result = await mutate(...args);
    h.transition();
    return result;
  };
  const result = await h.call({
    tool: "update_task",
    arguments: {
      path: "Task.md",
      expectedVersion: await taskSourceVersion(source),
      changes: { status: "done" },
    },
  });
  expect(savedTask(result).status).toBe("done");
  expect(data(result).warning).toContain("Task saved");
  expect(h.ports.removePin).not.toHaveBeenCalled();
});

test("rejects unavailable workspaces and transitions during reads, and propagates save failures", async () => {
  const source = createTaskMarkdown({ taskName: "Original" });
  const h = setup({ "Task.md": source });
  h.ports.refresh = async () => {
    h.transition();
  };
  expect(await h.call(create)).toMatchObject({ success: false, error: expect.stringContaining("changing") });
  h.ports.refresh = async () => {};
  h.ports.mutate = async () => ({ success: false, error: "Disk conflict" });
  expect(
    await h.call({
      tool: "update_task",
      arguments: { path: "Task.md", expectedVersion: await taskSourceVersion(source), changes: { body: "Updated" } },
    }),
  ).toEqual({ success: false, error: "Disk conflict" });
  h.stop();
  expect(await h.call(create)).toMatchObject({ success: false });
  expect(h.files.get("Task.md")).toBe(source);
});

test("validates command boundaries, project membership, and task identity", async () => {
  for (const path of [
    "../secret.md",
    "/absolute.md",
    "nested/../../secret.md",
    "C:\\secret.md",
    ".git/config.md",
    "Task.pdf",
  ]) {
    expect(() => parseAgentTaskRequest({ tool: "get_task", arguments: { path } })).toThrow();
  }
  expect(() => parseAgentTaskRequest({ tool: "get_task", arguments: { path: "Task.md", extra: true } })).toThrow();
  expect(() =>
    parseAgentTaskRequest({
      tool: "update_task",
      arguments: { path: "Task.md", expectedVersion: "a".repeat(64), changes: {} },
    }),
  ).toThrow();
  const h = setup({ "Ordinary.md": "# Ordinary note" });
  expect(await h.call({ ...create, arguments: { ...create.arguments, project: "Unknown" } })).toMatchObject({
    success: false,
  });
  expect(await h.call({ tool: "get_task", arguments: { path: "Ordinary.md" } })).toMatchObject({ success: false });
  expect(await h.call({ ...create, arguments: { ...create.arguments, dueDate: "2026-02-31" } })).toMatchObject({
    success: false,
  });
});
