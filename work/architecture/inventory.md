# Source and evidence index

[Map](README.md) · [Startup](flows.md#startup) · [Historical inventory](../ddd-analysis/20261213-202104/scope.md)

Paths are relative to the repository. Below, `renderer/` abbreviates `src/renderer/src/`. Follow the linked briefs in the map for named symbols, adjacent tests and exceptions.

| Source area | Responsibility and exceptions |
|---|---|
| `src/main/`, `src/preload/index.ts`, `src/shared/` | Main owns privileged operations, preload exposes narrow calls, shared holds wire formats and portable rules. Follow the family name for workspace, Git, agent, Apple and PDF handlers. |
| `renderer/main.tsx`, `App.tsx`, `app/`, `config.ts` | Composition, settings, session and global commands. Integration settings configure feature owners. |
| `renderer/store/` | Jotai state, transitions and updates grouped by resource. Look for file, workspace, calendar, task and editor owners before adding new atoms. |
| `renderer/features/files/` | Explorer, separate navigation (`useFileOpen`, `linkedFileNavigation`), move/rename (`fileMoveActions`), note creation (`useFileCreate`), remaining file commands (`fileActions`) and reconciliation, plus separate PDF, article, image and export paths. PDF geometry runs in a worker. |
| `renderer/features/editor/`, `@obim/editor` | App adapters and note-specific controls here. The package is pinned in the working manifest and maintained externally. |
| `renderer/features/daily-notes/`, `task-board/`, `reminders/` | Includes native event UI, calendar task actions and MCP task commands. Follow each writer to its own admission checks. |
| `renderer/features/workspace/`, `git/`, `search/` | Views, navigation, index overlays, history and retrieval. Board configuration persistence lives inside workspace. |
| `renderer/features/actions/`, `context-menu/`, `notifications/` | Command discovery, focus, dispatch and recovery actions. Actual mutations belong to feature owners. |
| `renderer/shared/`, `styles/`, `design-graph/` | Controls, icons, drag and drop, helpers, tokens and catalog. Feature CSS stays near its view. |
| `native/`, `integrations/`, `scripts/`, `build/`, `resources/`, `.github/`, root manifests and configs | Platform bridges, integration documentation, release assets, setup, toolchain and packaging. |
| `tests/` | Node and jsdom projects. Start with behavior and feature names in each brief. See [check prerequisites](parts/delivery.md#checks). |

This index covers first-party groups. Generated builds, dependency internals, private workspaces and live provider state are outside it. Code, tests and the current manifest take precedence over the historical snapshot.
