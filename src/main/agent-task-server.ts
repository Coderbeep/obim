import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  AGENT_TASK_PORT,
  agentTaskSchemas,
  parseAgentTaskRequest,
  type AgentTaskRequest,
  type AgentTaskResult,
  type AgentTaskTool,
} from "@shared/agent-tasks";

const descriptions: Record<AgentTaskTool, string> = {
  list_projects: "List projects in the connected Obim workspace.",
  list_tasks: "List task summaries, optionally filtered by project or text. Read a task before updating it.",
  get_task: "Read the current task, including its open draft, hasUnsavedEdits, and source version for updating.",
  create_task:
    "Create a task. Reuse requestId with identical arguments when retrying. Include context and source links in body.",
  update_task:
    "Update specified task fields/body using the version from get_task. Omitted fields are preserved; null clears dueDate or priority. An accepted update saves the existing stable draft too. Stale versions return stale_version; read again before deciding to retry. Overlapping disk edits are preserved for review.",
};

export const startAgentTaskServer = async ({
  token,
  execute,
  port = AGENT_TASK_PORT,
}: {
  token: string;
  execute: (request: AgentTaskRequest) => Promise<AgentTaskResult>;
  port?: number;
}) => {
  const active = new Set<McpServer>();
  const server = createServer(async (request, response) => {
    const address = server.address();
    const host = `127.0.0.1:${typeof address === "object" && address ? address.port : port}`;
    if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== `http://${host}`)) {
      response.writeHead(403).end();
      return;
    }
    const supplied = Buffer.from(request.headers.authorization ?? "");
    const expected = Buffer.from(`Bearer ${token}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      response.writeHead(401).end();
      return;
    }
    if (request.url !== "/mcp") {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    const mcp = new McpServer(
      { name: "obim", version: "1.0.0" },
      {
        instructions:
          "Manage tasks only in the connected workspace. List projects/tasks first. Preserve authored context and include source links. Read before updating; use the returned version. Retry creation with the same requestId and input. Report conflicts instead of forcing changes.",
      },
    );
    active.add(mcp);
    for (const tool of Object.keys(agentTaskSchemas) as AgentTaskTool[]) {
      mcp.registerTool(
        tool,
        {
          description: descriptions[tool],
          inputSchema: agentTaskSchemas[tool],
          annotations: {
            readOnlyHint: tool.startsWith("list_") || tool === "get_task",
            destructiveHint: tool === "update_task",
          },
        },
        async (args) => {
          try {
            const result = await execute(parseAgentTaskRequest({ tool, arguments: args }));
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(
                    result.success
                      ? result.data
                      : { error: result.error, ...(result.errorCode ? { errorCode: result.errorCode } : {}) },
                  ),
                },
              ],
              isError: !result.success,
            };
          } catch (error) {
            return {
              content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }],
              isError: true,
            };
          }
        },
      );
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    response.on("close", () => {
      active.delete(mcp);
      void mcp.close();
    });
    try {
      // Bound the body before passing parsed JSON to the protocol implementation.
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 1024 * 1024) {
          response.writeHead(413).end();
          return;
        }
        chunks.push(Buffer.from(chunk));
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      await mcp.connect(transport);
      await transport.handleRequest(request, response, body);
    } catch {
      if (!response.headersSent) response.writeHead(400).end();
      else response.end();
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("MCP endpoint did not start.");
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close: async () => {
      await Promise.all([...active].map((mcp) => mcp.close()));
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    },
  };
};
