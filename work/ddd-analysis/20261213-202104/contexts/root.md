# Workspace transitions

**Latent** · [Map](../README.md) · [Review](../review.md)

Which root is active and when may it change?

**Read first**  [`switchWorkspaceSafely`](../../../../src/renderer/src/features/files/workspaceTransition.ts#L15) → [`beginWorkspaceTransition`](../../../../src/renderer/src/store/workspaceTransitionStore.ts#L78) → [`selectWorkspace`](../../../../src/main/app-config.ts#L331)

## Rules and authoritative data

The renderer decides when it is safe to ask for a different root. Main validates the selected directory, commits the configured path and recents, and advances the [workspace generation](../../../../src/main/app-config.ts) when the selected root changes. A remembered path is insufficient if the directory becomes unavailable. Generic renderer settings updates pass [`validateRendererConfigUpdate`](../../../../src/main/renderer-config.ts#L32). The device config writer [`mutateConfiguration`](../../../../src/main/config-persistence.ts#L49) transports these decisions.

1. Attempt a [session](navigation.md) flush, then enter an exclusive transition. Even cancelled preparation advances renderer generation. Other callers of [`runWorkspaceMutation`](../../../../src/renderer/src/store/workspaceTransitionStore.ts#L162) cannot write under that lease.
2. Request Git cancellation. Wait for tracked activity and file operations, save dirty drafts using the lease, drain again and check for remaining differences. A position failure is logged. A failed save blocks departure.
3. Commit the lease before invoking the selector. Preparation can be cancelled. Selector failure or cancellation releases the lease. A settings switch holds it through reload. [`InitializationCard`](../../../../src/renderer/src/app/InitializationCard.tsx#L13) initializes in place and releases it.

## Callers and limits

Settings and the initial chooser initiate selection. [`useAppCloseGuard`](../../../../src/renderer/src/features/workspace/usePaneWorkspace.tsx#L91) handles close separately by request ID and a save check. [Drafts](drafts.md) decide savability.

The root owner cannot promise universal cancellation. [Agent](agent.md) pending requests fail, [Reminders](reminders.md) clears watches, [Git](git.md) aborts active sync and resets status. [Events](events.md) filter late results and count subscribers. [`openWorkspaceIndex`](../../../../src/main/workspace-index-runtime.ts#L24) replaces the watcher on different-root access. [`importPdfArticle`](../../../../src/main/pdf-article-import.ts#L207) can complete in its captured root. No end-to-end ordering guarantee across all these paths was found.

**Tests**  [workspace-transition.vitest.ts](../../../../tests/workspace-transition.vitest.ts) · [workspace-close.vitest.tsx](../../../../tests/workspace-close.vitest.tsx) · [initialization-card.vitest.tsx](../../../../tests/initialization-card.vitest.tsx) · [agent-task-access.test.ts](../../../../tests/agent-task-access.test.ts) · [reminders-workspace-scope.test.ts](../../../../tests/reminders-workspace-scope.test.ts) · [pdf-article-import.test.ts](../../../../tests/pdf-article-import.test.ts)

**Evidence**  [L17](../evidence/language.md#l17) [C02](../evidence/capabilities.md#c02) [C03](../evidence/capabilities.md#c03) [A15](../evidence/authority.md#a15) [A16](../evidence/authority.md#a16) [S17](../evidence/structure.md#s17) [B15](../evidence/behavior.md#b15) [B16](../evidence/behavior.md#b16)
