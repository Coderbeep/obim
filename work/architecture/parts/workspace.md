# Workspace and navigation · `workspace`

[Map](../README.md) · [File index](../inventory.md) · [switch](../flows.md#switch) · [move](../flows.md#move) · [daily note](../flows.md#daily-note) · [Decisions](../simplification.md#drain)

Own resource identity in panes, tab history, presentation lifetime, session recovery and permission to switch or close. [buffers](buffers.md) owns text safety and [settings](settings.md) commits the selected root.

## Start here

1. [`src/shared/workspace.ts`](../../../src/shared/workspace.ts) Compare file, static and virtual keys with `workspace-session.ts` versioned parsing.
2. [`src/renderer/src/store/workspaceActionStore.ts`](../../../src/renderer/src/store/workspaceActionStore.ts) `readWorkspaceState` and `writeWorkspaceState` adapt Jotai to pure `workspaceTransitions.ts` layout/history operations.
3. [`src/renderer/src/app/WorkspaceContainer.tsx`](../../../src/renderer/src/app/WorkspaceContainer.tsx) Follow `workspaceItemViews.tsx`, `WorkspacePaneGrid` and `usePaneWorkspace` to view selection and close guards.
4. [`src/renderer/src/app/useWorkspaceSession.ts`](../../../src/renderer/src/app/useWorkspaceSession.ts) `createWorkspaceSessionSnapshot`, `restoreWorkspaceSession` and `loadRestoredTextFileBuffers` bound recovery. For switching jump to `features/files/workspaceTransition.ts`.

See `store/{editorPane,editorTab,workspaceResource,workspaceViewState,workspaceTransition,focusMode,bookmark}Store.ts`, `workspaceBufferOwnership.ts`, `features/workspace/{PaneTabs,WorkspacePaneHeader,Widget*,paneLayout,useWorkspace*,workspaceItem*}` and `app/{FocusMode*,useFocusMode*,AppSidebars*,SidebarResizer*}`. `workspaceItemOperations.ts` supplies types. `workspaceIndexOverlay` and `taskBoardConfig` belong to [search](search.md) and [tasks](tasks.md).

## State and contracts

Pane IDs own ordered tab IDs. `usePaneWorkspace` and `useCloseTabAction` use the resource resolver and tab ownership to decide what to save. The pane grid alone needs view renderers for display. [`useFileOpen.ts`](../../../src/renderer/src/features/files/useFileOpen.ts) coordinates navigation and commits history through `openWorkspaceResource`. Its pending requests are shared per store across hook instances. Late reads must not hydrate or replace a target superseded by another hook. Existing-reader PDF selection stays here, while [`linkedFileNavigation.ts`](../../../src/renderer/src/features/files/linkedFileNavigation.ts) resolves standalone link requests and dispatches headings/deep links. Tabs hold resource keys and back/forward stacks. Views share resources and path buffers but keep per-tab positions. `getWorkspaceTabBufferPaths` matters before closing. `useWorkspaceViewPosition` captures editor/PDF positions. Focus mode changes visibility and overlays independently of stored sidebar choices. `bookmarkPersistence.ts` translates bookmarks to workspace-relative paths and owns best-effort persistence after completed mutations. Navigation has no runtime dependency on bookmark persistence, move projection or Task Board configuration.

Session v1 stores panes, tabs, view positions, recent/access data, explorer and board preferences and **conflicted drafts**. It includes a draft with unresolved PDF targets even when its save state is an error. Optional `pdfLinkConflicts` records validated workspace-relative candidates. When disk still matches the saved base, the editor can repair the link directly. When disk differs or cannot be read, the draft also requires disk review. Ordinary dirty edits have no session journal.

Main `workspaceSessionPath` hashes the root into `userData/workspace-<16 hex>.session.json` and queues temporary replacement. Restore filters duplicate IDs and invalid history against the tree, can retain a missing current text file and rejects stale navigation. Saving is delayed 350 ms with explicit flush and subscription cleanup.

`beginWorkspaceTransition` changes renderer generation, issues a lease and tracks activity separately from main config generation. `switchWorkspaceSafely` best-effort flushes positions before freezing writes, waits, saves and commits before selection. Failed/cancelled transitions release. Success normally holds through reload. `useAppCloseGuard` delegates to `prepareWorkspaceClose`. Both exits use `drainWorkspaceWrites`. Close stays editable and rechecks drafts after flushing positions.

## Change guide

For a tab reorder rule, edit the pure move operation and check action payload and pane drag target. Leave file paths and session version alone unless the stored shape changes. For new resource kinds coordinate parsing, restore, ownership, resolver, menus, focus and view-position capture. Shared mutation gates also affect [git](git.md), [agent](agent.md) and [reminders](reminders.md).

## Verification

Check one owner per tab, Back after replacement, no stale hydration over a new navigation, dirty save refusal, retained conflict drafts and focus restoration. Real reload and OS quit timing are integration gaps.

From the repository root with [dependencies installed](delivery.md#checks), run

```sh
pnpm exec vitest run tests/workspace-navigation.vitest.tsx tests/workspace-session.test.ts tests/workspace-session-lifecycle.vitest.tsx tests/workspace-transition.vitest.ts tests/workspace-close.vitest.tsx tests/workspace-view-state.vitest.ts tests/focus-mode-chrome.vitest.tsx tests/bookmark-store.vitest.ts
```
