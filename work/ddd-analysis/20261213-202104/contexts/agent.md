# Agent access

**Speculative** · [Map](../README.md) · [Review](../review.md)

Does workspace access and retry policy form a distinct domain beyond MCP?

**Read first**  [`registerAgentTaskAccessIpc`](../../../../src/main/agent-task-access.ts#L8) → [`useAgentTaskAccess`](../../../../src/renderer/src/features/task-board/useAgentTaskAccess.ts#L19) → [`createAgentTaskHandler`](../../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66)

## Rules and authoritative data

The contract is observed. Its independent domain status is uncertain. Main owns opt-in access for a specific root, the token, live renderer registration and pending calls. [`startAgentTaskServer`](../../../../src/main/agent-task-server.ts#L24) exposes list_projects, list_tasks, get_task, create_task and update_task locally. IPC envelope identity correlates a reply. The creation request ID serves a different purpose.

- Read returns relative path, facts, body, SHA-256 source digest and dirty state. Update checks the digest and exact text again inside mutation. Current tests authorize saving a stable dirty draft. The root README says otherwise. Newer typing is protected during settlement. Invalid metadata, an unresolved conflict or stale source can block progress. Obsolete agent metadata may be deliberately removed. A pin cleanup failure can warn after success.
- Creation validates project selection, saves input-hash intent in local storage by workspace and request ID, creates with numbering on collision, then records the path. Same-input retry can reuse the current task at that path. Changed input, corrupt or incomplete receipt and a missing recorded task block replay. A different task reusing the path is not distinguished by an immutable task ID in that receipt.

## Callers and limits

A local client depends on an open workspace handler, [task](task.md) interpretation, [projects](planning.md) and [drafts](drafts.md). Root change fails pending calls and reconciles the endpoint. Timeout or disconnect cannot undo a write. Grant and receipt lifetimes justify tracking this boundary, but only MCP currently needs them. Independent client identities or use of the same access decisions outside this endpoint would support a separate context. Endpoint-only semantics favor an adapter.

**Tests**  [agent-task-access.test.ts](../../../../tests/agent-task-access.test.ts) · [agent-task-server.test.ts](../../../../tests/agent-task-server.test.ts) · [agent-task-commands.test.ts](../../../../tests/agent-task-commands.test.ts) · [agent-task-handler.vitest.tsx](../../../../tests/agent-task-handler.vitest.tsx) · [agent-task-settings.vitest.tsx](../../../../tests/agent-task-settings.vitest.tsx)

**Evidence**  [L07](../evidence/language.md#l07) [L08](../evidence/language.md#l08) [C12](../evidence/capabilities.md#c12) [A05](../evidence/authority.md#a05) [A19](../evidence/authority.md#a19) [S10](../evidence/structure.md#s10) [B06](../evidence/behavior.md#b06)
