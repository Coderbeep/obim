import { z } from "zod";
import { TASK_NOTE_PRIORITIES, TASK_NOTE_STAGES, TASK_NOTE_STATUSES } from "./note-type-templates";
import { isMarkdownFile } from "./mime-types";

export const AGENT_TASK_PORT = 47823;

const taskPath = z
  .string()
  .max(8192)
  .refine(
    (value) =>
      !/[\\:]/u.test(value) &&
      value.split("/").every((part) => part && part !== "." && part !== ".." && !part.startsWith(".")) &&
      isMarkdownFile(null, value),
    "Use a workspace-relative Markdown task path.",
  );
const fields = z
  .object({
    title: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine(
        (value) => Array.from(value).every((character) => character.charCodeAt(0) >= 32),
        "Use a single-line task title.",
      ),
    body: z
      .string()
      .max(512 * 1024)
      .optional(),
    project: z.string().trim().min(1).max(256).optional(),
    stage: z.enum(TASK_NOTE_STAGES).optional(),
    status: z.enum(TASK_NOTE_STATUSES).optional(),
    dueDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/u)
      .nullable()
      .optional(),
    priority: z.enum(TASK_NOTE_PRIORITIES).nullable().optional(),
    tags: z.array(z.string().max(256)).max(100).optional(),
  })
  .strict();

export const agentTaskSchemas = {
  list_projects: z.object({}).strict(),
  list_tasks: z.object({ project: z.string().max(256).optional(), query: z.string().max(1000).optional() }).strict(),
  get_task: z.object({ path: taskPath }).strict(),
  create_task: fields.extend({ requestId: z.string().min(1).max(256) }),
  update_task: z
    .object({
      path: taskPath,
      expectedVersion: z.string().regex(/^[a-f0-9]{64}$/u),
      changes: fields.partial().refine((value) => Object.keys(value).length > 0, "Specify at least one change."),
    })
    .strict(),
};

export type AgentTaskTool = keyof typeof agentTaskSchemas;
export type AgentTaskRequest = {
  [K in AgentTaskTool]: { tool: K; arguments: z.infer<(typeof agentTaskSchemas)[K]> };
}[AgentTaskTool];
export type AgentTaskFields = z.infer<typeof fields>;
export type AgentTaskResult =
  { success: true; data: Record<string, unknown> } | { success: false; error: string; errorCode?: "stale_version" };
export interface AgentTaskEnvelope {
  id: string;
  workspace: string;
  request: AgentTaskRequest;
}
export interface AgentTaskAccess {
  workspace: string;
  token: string;
}
export interface AgentTaskAccessStatus {
  enabled: boolean;
  workspace?: string;
  url?: string;
  token?: string;
  error?: string;
}

export const parseAgentTaskRequest = (value: unknown): AgentTaskRequest => {
  if (!value || typeof value !== "object" || !("tool" in value) || !("arguments" in value))
    throw new Error("Invalid task command.");
  const tool = value.tool;
  if (typeof tool !== "string" || !Object.hasOwn(agentTaskSchemas, tool)) throw new Error("Unknown task tool.");
  return { tool, arguments: agentTaskSchemas[tool as AgentTaskTool].parse(value.arguments) } as AgentTaskRequest;
};
