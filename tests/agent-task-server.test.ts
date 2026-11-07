import { afterEach, expect, test, vi } from "vitest";
import { request } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startAgentTaskServer } from "../src/main/agent-task-server";

const running: Array<Awaited<ReturnType<typeof startAgentTaskServer>>> = [];
const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
  await Promise.all(running.splice(0).map((server) => server.close()));
});
const setup = async () => {
  const execute = vi.fn(async () => ({ success: true as const, data: { tasks: [] } }));
  const server = await startAgentTaskServer({ token: "private-test-token", execute, port: 0 });
  running.push(server);
  return { ...server, execute };
};
const connect = async (url: string) => {
  const client = new Client({ name: "test-client", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: "Bearer private-test-token" } },
    }),
  );
  return client;
};

test("a real MCP client discovers all tools and dispatches validated commands", async () => {
  const h = await setup();
  const client = await connect(h.url);
  expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual([
    "create_task",
    "get_task",
    "list_projects",
    "list_tasks",
    "update_task",
  ]);
  const result = await client.callTool({ name: "list_tasks", arguments: { project: "Research" } });
  expect(result.isError).toBe(false);
  expect(h.execute).toHaveBeenCalledWith({ tool: "list_tasks", arguments: { project: "Research" } });
  const invalid = await client.callTool({ name: "get_task", arguments: { path: "../secret.md" } });
  expect(invalid.isError).toBe(true);
  expect(h.execute).toHaveBeenCalledTimes(1);
});

test("rejects missing/wrong credentials, browser origins, and forged host headers before dispatch", async () => {
  const h = await setup();
  expect((await fetch(h.url, { method: "POST" })).status).toBe(401);
  expect((await fetch(h.url, { method: "POST", headers: { Authorization: "Bearer wrong-token" } })).status).toBe(401);
  expect(
    (
      await fetch(h.url, {
        method: "POST",
        headers: { Authorization: "Bearer private-test-token", Origin: "https://attacker.example" },
      })
    ).status,
  ).toBe(403);
  const status = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(
      h.url,
      { headers: { Host: "attacker.example", Authorization: "Bearer private-test-token" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });
  expect(status).toBe(403);
  expect(h.execute).not.toHaveBeenCalled();
});

test("bounds request bodies and handles unsupported routes/methods and malformed JSON", async () => {
  const h = await setup();
  const headers = { Authorization: "Bearer private-test-token", "Content-Type": "application/json" };
  expect((await fetch(h.url, { headers })).status).toBe(405);
  expect((await fetch(h.url.replace("/mcp", "/other"), { headers })).status).toBe(404);
  expect((await fetch(h.url, { method: "POST", headers, body: "invalid" })).status).toBe(400);
  expect((await fetch(h.url, { method: "POST", headers, body: " ".repeat(1024 * 1024 + 1) })).status).toBe(413);
  expect(h.execute).not.toHaveBeenCalled();
});

test("reports application failures as MCP tool errors", async () => {
  const h = await setup();
  h.execute.mockRejectedValueOnce(new Error("Workspace changed"));
  const client = await connect(h.url);
  const result = await client.callTool({ name: "list_tasks", arguments: {} });
  expect(result.isError).toBe(true);
  expect(result.content).toEqual([{ type: "text", text: "Workspace changed" }]);
});
