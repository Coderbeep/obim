# Where to change obim

Obim opens a local folder in Electron. The renderer composes editors, tabs and feature views. A typed preload bridge connects it to privileged main-process operations. Markdown and PDFs carry user content. Unsaved text can differ from disk, and the index can lag both. Board placement and provider mappings have their own persistence and recovery rules.

Start with the decision below. Read the implementation brief for entry points and tests, then the domain brief if the change crosses owners. The [flow guide](flows.md) follows the handoffs. The [domain map](../ddd-analysis/20261213-202104/README.md) records the December 13 analysis, including open product questions. Its line references describe that snapshot.

| Change | Implementation | Decision or constraint |
|---|---|---|
| Switch folders, restore tabs, split a pane | [Workspace](parts/workspace.md) | [Permission to leave](../ddd-analysis/20261213-202104/contexts/root.md) differs from [what to restore](../ddd-analysis/20261213-202104/contexts/navigation.md). |
| Move, create or trash files | [Files](parts/files.md) | [Path identity](../ddd-analysis/20261213-202104/contexts/files.md) and [link repair](../ddd-analysis/20261213-202104/contexts/links.md) must agree after moves. |
| Save or reconcile an external edit | [Buffers](parts/buffers.md) | [Draft integrity](../ddd-analysis/20261213-202104/contexts/drafts.md) decides whether to merge. Main checks the disk version. |
| Navigate to a date or create a note | [Daily](parts/daily.md) | [Daily notes](../ddd-analysis/20261213-202104/contexts/days.md) can show an empty day without writing a file. |
| Edit YAML, convert a note, resolve a link | [Notes](parts/notes.md) | [Structured notes](../ddd-analysis/20261213-202104/contexts/notes.md) preserve unedited source. A link’s meaning depends on its location. |
| Change task fields, project names or board order | [Tasks](parts/tasks.md) | [Task meaning](../ddd-analysis/20261213-202104/contexts/task.md) lives in notes. [Project placement](../ddd-analysis/20261213-202104/contexts/planning.md) also uses the workspace manifest. |
| Sync Apple lists, sections or tasks | [Reminders](parts/reminders.md) | [Pairing and conflict rules](../ddd-analysis/20261213-202104/contexts/reminders.md) compare independent copies. |
| Edit a calendar event | [Calendar](parts/calendar.md) | [Native occurrence identity](../ddd-analysis/20261213-202104/contexts/events.md) differs from a due date on a task. |
| Permit a local agent to update a task | [Agent](parts/agent.md) | [Grants, expected versions and retries](../ddd-analysis/20261213-202104/contexts/agent.md) are specific to this caller. |
| Highlight or cite a PDF | [PDF](parts/pdf.md) | [Embedded marks](../ddd-analysis/20261213-202104/contexts/marks.md) survive removal of the last citation. |
| Restore or synchronize a revision | [Git](parts/git.md) | [Repository scope and history](../ddd-analysis/20261213-202104/contexts/git.md) govern the operation. Check draft ownership before reload. |
| Change CodeMirror or its embedding | [Editor](parts/editor.md) · [Host](parts/editor-host.md) | The pinned package owns editing mechanics. The host supplies identity, resources and persistence. |
| Restyle menus or change shortcuts | [Design](parts/design.md) · [Commands](parts/commands.md) | Keep focus, keyboard behavior and functional geometry intact. The feature decides action eligibility. |
| Change indexing or search visibility | [Search](parts/search.md) | Indexed text, draft status and document find have different freshness guarantees. |
| Import, display or export media | [Media](parts/media.md) | Trace resource lifetime and destination through [import and export](flows.md#export-import). |
| Add a setting, bridge operation or build target | [Settings](parts/settings.md) · [Runtime](parts/runtime.md) · [Delivery](parts/delivery.md) | Check scope, IPC validation, persistent formats and platform packaging. |

For refactoring, start with the [complexity audit](complexity.md). It records which surfaces shrank, which distinctions matter and what to test before the next change.

## Working across parts

The arrows below follow a typical edit at runtime. The [domain diagram](../ddd-analysis/20261213-202104/README.md#interactions) shows which product decisions cross these boundaries.

```mermaid
flowchart LR
  Editor["Editor host"] -->|typing| Draft["Open draft"]
  Task["Board or calendar"] -->|field edit| Mutation["Task mutation"]
  MCP["Local task agent"] -->|versioned edit| Mutation
  Sync["Reminders"] -->|paired update| Mutation
  Mutation -->|stage expected text| Draft
  Draft -->|conditional save| Bridge["Preload bridge"]
  Bridge -->|validated IPC| Main["Main process"]
  Main -->|version check and write| Disk["Workspace files"]
  Disk -->|watcher| Index["Index and file events"]
  Index -->|external edit| Draft
  Index -->|saved content| Search["Search"]
  Draft -->|status overlay| Search
```

Use the [principles](principles.md) and [dependency directions](dependencies.md) to decide where a rule belongs. Check the [file index](inventory.md) for mixed ownership and the [improvement register](simplification.md) for evidence and outstanding work. When a contract changes, update the affected brief and flow alongside its behavior test. Keep historical reports as evidence of what was known at the time.
