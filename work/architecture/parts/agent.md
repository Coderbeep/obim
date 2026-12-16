# Agent access · `agent`

[Map](../README.md) · [File index](../inventory.md) · [task update](../flows.md#task-update) · [create retry](../flows.md#create-retry) · [switch](../flows.md#switch) · [Decisions](../simplification.md#creation)

Own the opt-in local MCP endpoint and retry/version contract for five task tools. [tasks](tasks.md) owns Markdown semantics. The endpoint depends on a live workspace renderer even when no board pane is visible.

## Start here

1. [`src/shared/agent-tasks.ts`](../../../src/shared/agent-tasks.ts) `agentTaskSchemas` and `parseAgentTaskRequest` bound list_projects, list_tasks, get_task, create_task and update_task.
2. [`src/main/agent-task-access.ts`](../../../src/main/agent-task-access.ts) `registerAgentTaskAccessIpc` binds config to a live handler and pending request IDs. `agent-task-server.ts` owns `startAgentTaskServer`.
3. [`src/renderer/src/features/task-board/useAgentTaskAccess.ts`](../../../src/renderer/src/features/task-board/useAgentTaskAccess.ts) `WorkspaceContainer` mounts this adapter. Look here for read, create, mutation, receipts and disposal.
4. [`src/renderer/src/features/task-board/agentTaskCommands.ts`](../../../src/renderer/src/features/task-board/agentTaskCommands.ts) `createAgentTaskHandler` serializes requests, validates intent and returns details, errors or warnings.

`app/AgentTaskSettings.tsx` controls access. `src/preload/index.ts` handles `onAgentTaskCommand`, `setAgentTaskHandler` and replies. The shared `useTaskFileMutation` and task workspace service are the write and read dependencies.

## State and contracts

Access defaults off. Main stores workspace and generated token through config, listens on loopback port 47823 at `/mcp`, checks host, optional origin and bearer, correlates responses to the registered WebContents. Handler replacement, destruction or access changes fail pending work. Timeout is ambiguous about completion. Unmount unregisters the listener and readiness. Workspace switch cannot transfer credentials to another root.

`taskSourceVersion` hashes UTF-8 source with SHA-256, including a stable dirty draft. `expectedVersion` and a second latest-source check protect intent. On `stale_version`, reread and reconsider. [`agent-task-handler.vitest.tsx`](../../../tests/agent-task-handler.vitest.tsx) covers saving a matching unsaved draft while preserving later typing in memory. Pin cleanup can warn after successful persistence.

[Creation receipts](../../../src/renderer/src/features/task-board/agentTaskReceipts.ts) use two workspace-scoped localStorage keys. Reserve the request ID with an input hash before creating. Bind the path to the request ID and file version before completing the request with its relative path. A later agent creation at that path replaces the binding. Failed completion warns and leaves the intent reserved.

On retry, read disk even with an open draft. Check the owning request and native file ID, or the full version when there is no native ID. Use a draft only if its base version matches disk. [Files](files.md) publishes successful conditional save transitions so an atomic save can change the ID. A missing binding, including a legacy path-only receipt, requires checking `list_tasks`. Clearing local storage loses deduplication. See [identity limits](../simplification.md#creation).

## Change guide

To return another existing read-only field, update `summary` or the detail builder and server descriptions. Verify redaction and result shape. Leave mutation, receipt format and token handling untouched. New writable input also changes validation, input hashes, task transforms and compatibility for old retries.

## Verification

Check wrong workspace, caller and token, remount, interrupted creation, stale intent and stable draft with concurrent typing. Server tests can bind a local test socket. No real client, credentials or user folders required.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/agent-task-access.test.ts tests/agent-task-server.test.ts tests/agent-task-commands.test.ts tests/agent-task-handler.vitest.tsx tests/agent-task-settings.vitest.tsx tests/external-edits-flow.vitest.tsx
```
