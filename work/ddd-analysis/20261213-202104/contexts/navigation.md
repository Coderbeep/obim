# Navigation and session

**Current** · [Map](../README.md) · [Review](../review.md)

Which resource occupies a tab, and what is restored?

**Read first**  [`createWorkspaceItemKey`](../../../../src/shared/workspace.ts#L24) → [`openWorkspaceResource`](../../../../src/renderer/src/store/workspaceTransitions.ts#L81) → [`restoreWorkspaceSession`](../../../../src/renderer/src/app/useWorkspaceSession.ts#L98)

## Rules and authoritative data

A resource key describes a kind and identity. A pane holds ordered tab IDs. Each tab has a current key, back and forward history and its own positions. Multiple views may use one path. A board, a day, a history view and an ordinary file are different resources. [`createWorkspaceItemViews`](../../../../src/renderer/src/app/workspaceItemViews.tsx#L138) chooses the presentation.

[`splitWorkspaceTab`](../../../../src/renderer/src/store/workspaceTransitions.ts#L308) distinguishes moving the only tab's pane from transferring one of several tabs. [`commitWorkspaceHistoryNavigation`](../../../../src/renderer/src/store/workspaceTransitions.ts#L378) checks the pending target. Closing via [`useCloseTabAction`](../../../../src/renderer/src/features/workspace/usePaneWorkspace.tsx#L52) first saves paths referenced by the tab, including history, and rechecks the resource.

The live store determines current navigation. [`createWorkspaceSessionSnapshot`](../../../../src/renderer/src/app/useWorkspaceSession.ts#L60) captures positions, recents, explorer and board preferences and conflicted drafts. Main serializes validated snapshots in root-hashed app storage via [`saveWorkspaceSession`](../../../../src/main/workspace-session.ts#L33). Restoration filters duplicate and missing references, can retain a missing current text file for recovery and yields to newer navigation.

## Callers and limits

Explorer, search, [daily notes](days.md), commands and history views request changes. Focus mode changes visibility. Bookmarks persist separately as relative paths through [`saveBookmarks`](../../../../src/renderer/src/features/files/bookmarkPersistence.ts#L33). [File moves](files.md) remap references. [Drafts](drafts.md) may require recovery without an open tab. Session snapshots omit ordinary unsaved keystrokes and confer no [workspace access](root.md).

**Tests**  [workspace-navigation.vitest.tsx](../../../../tests/workspace-navigation.vitest.tsx) · [workspace-file-split.vitest.tsx](../../../../tests/workspace-file-split.vitest.tsx) · [workspace-session-lifecycle.vitest.tsx](../../../../tests/workspace-session-lifecycle.vitest.tsx) · [workspace-session.test.ts](../../../../tests/workspace-session.test.ts) · [workspace-view-state.vitest.ts](../../../../tests/workspace-view-state.vitest.ts) · [bookmark-store.vitest.ts](../../../../tests/bookmark-store.vitest.ts) · [focus-mode.vitest.tsx](../../../../tests/focus-mode.vitest.tsx)

**Evidence**  [L01](../evidence/language.md#l01) [C01](../evidence/capabilities.md#c01) [A15](../evidence/authority.md#a15) [S03](../evidence/structure.md#s03) [B17](../evidence/behavior.md#b17)
