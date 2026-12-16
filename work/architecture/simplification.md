# Architecture improvements

[Change routing](README.md) · [Evidence and disagreements](../ddd-analysis/20261213-202104/review.md) · [Dependency policy](dependencies.md)

The [complexity audit](complexity.md) covers the next pass across all 20 parts. It separates completed work from the remaining experiments.

## Completed changes

The first pass prioritizes unintended writes and stale responses, then duplicated policy. Each entry names a decision that callers no longer have to repeat.

## Project assignments

An incoming list rename reaches project assignment before paired-item sync checks unsaved text. [Project assignments](../../src/renderer/src/features/task-board/useTaskBoardProjects.ts) now distinguish the caller. A known dirty member blocks the incoming batch and leaves the board layout unchanged. The per-file mutation checks again after waiting. Retry after a preflight block processes the original batch. After partial progress it processes only failures. Explicit board edits keep their prior behavior. [Regression tests](../../tests/reminders-projects.vitest.tsx) exercise both timings with the real assignment and file hooks.

## Drain

Closing and switching shared an ordering requirement implemented twice. [Workspace departure](../../src/renderer/src/features/files/workspaceTransition.ts) now owns waiting for activity, draining file operations, saving and rechecking drafts. [Switching](../../tests/workspace-transition.vitest.ts) retains an exclusive, cancellable preparation phase. [Closing](../../tests/workspace-close.vitest.tsx) stays editable and can still veto after the session flush. Moves retain their own snapshot policy.

## Link parity

Moving a file and repairing a reference both use [`planPdfWikiLinkEdit`](../../src/shared/pdf-reference.ts) to keep a wiki target or escape a literal alias in a Markdown fallback. [Moves](../../tests/note-link-updates.test.ts) own relocation history. [Repair](../../tests/pdf-reference-actions.vitest.ts) owns the user’s selected target and ambiguity checks.

## Structured notes

[Task discovery](../../src/shared/task-candidate.ts) owns the rule for recovering a task from malformed frontmatter. [The index](../../tests/workspace-index.vitest.ts) reuses the parsed document for field projection. [The board](../../tests/task-board-files.test.ts) uses the same predicate. Body text, nested fields and an unclosed envelope do not count as recovery markers. Header display and permission to edit remain separate.

## Checkpoint

The Reminders state writers imported each other. [Raw checkpoint reads](../../src/main/reminders-state-files.ts) now supply both writers and request validation. Effective ownership, preference ordering and recovery remain with their existing owners. See [native queue](../../tests/reminders-native-queue.test.ts), [ownership](../../tests/reminders-ownership.test.ts) and [sections](../../tests/reminders-section-main.test.ts).

## Git refresh

[Revert and remote refresh](../../src/renderer/src/features/git/reloadGitChangedFiles.ts) share a conditional reload. A skipped deletion retains save state. [Explicit discard](../../tests/action-runner.vitest.tsx) and [history restore](../../tests/file-history-view.vitest.tsx) capture the buffer and save state together. Deferred responses cannot overwrite intervening edits or clear a newly arrived conflict. A read failure after a successful revert needs review, even though Git changed disk successfully.

## Boundaries

The [dependency check](dependencies.md#current-enforcement) covers process imports and cycles. Existing ESLint rules protect atom construction and store dependencies. Keep concrete behavioral tests for lifetime and IPC because static imports cannot capture callbacks. Shared controls and commands already keep rendering separate from feature eligibility.

## Decisions to preserve or revisit

### Where to keep separate owners

| Parts reviewed | Why keep this boundary | Verify by changing one thing |
|---|---|---|
| Design and commands | Shared menus manage focus and dismissal. A command determines availability and executes against a captured target. | A keyboard-navigation change should leave file eligibility and IPC untouched. |
| Editor and host | The host knows which document is live. CodeMirror controls syntax and selection. | Changing a paste destination should leave extension precedence and undo mapping intact. |
| Daily notes, settings and Calendar | A date can open without a note. A directory preference changes note lookup. A native occurrence has its own identity. | Change the creation directory and check both calendars without writing a native event. |
| Tasks, agent access and Reminders | All three use note fields. A versioned agent request and background sync have different permission to save drafts. | Change field parsing once and exercise both writers against stale data. |
| Files, notes and PDF | Disk relocation, authored destinations and embedded annotations have independent recovery mechanisms. | Move a cited PDF and check the link resolves without changing PDF bytes. |
| Workspace, buffers and Git | A workspace can control departure. Only the buffer owner knows if an asynchronous reply still applies. | Delay a restore, type in the note and verify both draft and save status survive. |
| Search and media | Workspace search uses a saved index. Article import and document find have separate lifetimes and results. | Import a PDF and check task indexing and in-document search independently. |
| Runtime and delivery | A successful build establishes artifact availability. Runtime still owns IPC admission and resource disposal. | Change a native helper location and check build output and startup resolution together. |

### Follow-up experiments

| Reproduction | Decision and verification |
|---|---|
| A retry found the replacement at the original path, or returned a stale open buffer. | [Agent access](parts/agent.md) verifies disk identity and the request that owns that path. [A temporary workspace test](../../tests/agent-task-handler.vitest.tsx) covers a checked atomic save, restart, move and replacement. |
| A PDF link with two possible targets lost its draft or its choices on restart. | [Buffers](parts/buffers.md) retain the draft and both candidates in the [session](parts/workspace.md). [Recovery tests](../../tests/workspace-session-lifecycle.vitest.tsx) show that reconciling disk alone cannot authorize a save. |
| Reopening an unsaved task restored a filename hit while its saved content stayed hidden. | [Search](parts/search.md) applies draft completion to both result sets before limiting. [Search tests](../../tests/search-task-statuses.vitest.tsx) keep draft-only text outside the saved index. |
| A delayed import could close a new dialog or publish a stale notification. | [Media](parts/media.md) checks the mounted dialog, workspace and transition generation. [Import tests](../../tests/import-article-action.vitest.tsx) cover late success, failure and cancellation. An already dispatched write can finish under the original root. |

### Creation

Daily navigation, explicit file creation and MCP retries have distinct intent. Keep them separate. A receipt follows an in-place edit with a stable file ID or a checked save through Obim. An external atomic replacement may require manual verification. A file ID cannot distinguish an in-place rewrite from an edit, and a filesystem can recycle an ID. Stronger identification would require a durable identity policy for ordinary Markdown files.

### Directory

Settings publication and daily calendar observation have different lifetimes. Keep the existing directory atom’s stale-read and unmount checks. Revisit only if another subscriber duplicates its invalidation policy.

### Adapters

The editor package and host already separate reusable input behavior from file identity and provider access. Maintain the injection boundary. A change to package internals requires the separate editor repository and consumer verification.

### Native build

Build and release own native packaging. Check helper architectures, launch and platform permissions on a packaged product before changing delivery. Unit tests alone cannot establish install-time permissions or provider behavior.
