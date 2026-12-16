# Who decides what in obim?

Obim is a local-first Electron workspace. Users edit Markdown, arrange tasks, read and annotate PDFs and keep Git history in a folder. The same note can appear in several panes, a board, a calendar and a local agent response. Apple Reminders can hold a second writable copy of selected fields. Apple Calendar supplies independent events.

**Start with the decision.** For a task edit, [task interpretation](contexts/task.md) determines what the fields mean, [the caller](#writers) determines whether the edit is admissible, [draft integrity](contexts/drafts.md) decides whether competing text can merge, and [file publication](support.md) checks whether the expected disk version still holds. A successful note save can leave board placement or provider mapping unfinished.

[Five cases](#lookup) · [Contexts](#contexts) · [Diagram](#interactions) · [Glossary](#glossary) · [Open questions](#questions) · [Challenge and comparison](review.md) · [Scope](scope.md)

## Lookup

| Case and decision | Owner today | Collaborators | First symbol | Test or gap |
|---|---|---|---|---|
| Browse an empty day or create its note | [Daily notes](contexts/days.md) chooses a virtual key or explicit creation. Browsing can save the departing tab. | Navigation, files, drafts | [`useDailyNoteOpen`](../../../src/renderer/src/features/daily-notes/useDailyNoteOpen.ts#L33) | [daily-note-day-view.vitest.tsx](../../../tests/daily-note-day-view.vitest.tsx) · [B01](evidence/behavior.md#b01) [B02](evidence/behavior.md#b02) |
| Identify a task across board, calendar, MCP and Reminders, then admit an edit | [Task interpretation](contexts/task.md) owns note facts. [Each writer](#writers) supplies distinct preconditions. | Projects, YAML, drafts, native pairing | [`useTaskFileMutation`](../../../src/renderer/src/features/task-board/useTaskActions.ts#L56) | [agent-task-handler.vitest.tsx](../../../tests/agent-task-handler.vitest.tsx) · [calendar-task-actions.vitest.tsx](../../../tests/calendar-task-actions.vitest.tsx) · [A18](evidence/authority.md#a18) [A19](evidence/authority.md#a19) |
| Disk changes while editing | [Draft integrity](contexts/drafts.md) chooses replacement, merge or review. CodeMirror maps changes. Main checks the stat version. | Watcher, composition, task parser, link conflicts | [`reconcileFileBuffer`](../../../src/renderer/src/features/files/fileReconciliation.ts#L67) | [external-edits-flow.vitest.tsx](../../../tests/external-edits-flow.vitest.tsx) · [workspace-mutations.test.ts](../../../tests/workspace-mutations.test.ts) · [B10](evidence/behavior.md#b10) [B11](evidence/behavior.md#b11) |
| Remove a passage citation or persist a highlight | [References](contexts/links.md) follow note occurrences. [Annotations](contexts/marks.md) live in PDF objects. | Index, buffers, resolver, viewer geometry, conditional save | [`usePdfReferences`](../../../src/renderer/src/features/files/usePdfReferences.ts#L29) and [`savePdfAnnotation`](../../../src/main/pdf-annotations.ts#L233) | [pdf-viewer.vitest.tsx](../../../tests/pdf-viewer.vitest.tsx) · [pdf-annotations.test.ts](../../../tests/pdf-annotations.test.ts) · [B12](evidence/behavior.md#b12) [B13](evidence/behavior.md#b13) |
| Switch workspaces with outstanding work | [Workspace transitions](contexts/root.md) gates departure. Each runtime owns teardown, rejection or completion. | Config, session, Git, MCP, watches, import | [`switchWorkspaceSafely`](../../../src/renderer/src/features/files/workspaceTransition.ts#L15) | [workspace-transition.vitest.ts](../../../tests/workspace-transition.vitest.ts) · [reminders-sync-runtime.vitest.tsx](../../../tests/reminders-sync-runtime.vitest.tsx) · no full live switch trace · [A16](evidence/authority.md#a16) |

## Writers

The following distinctions apply to existing task notes. Board and calendar share discovery. A calendar row uses a valid due day on an open task, with no daily note required. The MCP path addresses that same note. A paired Apple reminder has a different identity and can change independently. [L04](evidence/language.md#l04) [L07](evidence/language.md#l07) [L10](evidence/language.md#l10) [S06](evidence/structure.md#s06)

| Entry | What the writer compares | What can persist |
|---|---|---|
| Board or calendar form | [`updateTaskMetadata`](../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L384) compares original, requested and latest values when originals are supplied. A divergent edit to the requested field fails. | Only changed managed fields are targeted. Unrelated YAML and later typing survive the shared mutation path. A column move uses [`changeTaskWorkflow`](../../../src/renderer/src/features/task-board/taskBoardFiles.ts#L526) instead. [C09](evidence/capabilities.md#c09) [C10](evidence/capabilities.md#c10) |
| Local agent | [`createAgentTaskHandler`](../../../src/renderer/src/features/task-board/agentTaskCommands.ts#L66) checks the whole source digest, then exact text again under mutation. A matching dirty draft is accepted, contrary to the project README. | The update can save existing unsaved prose. Explicit body replacement and removal of obsolete agent keys are intentional exceptions to preservation. A stale digest requires rereading. [A05](evidence/authority.md#a05) [B06](evidence/behavior.md#b06) |
| Paired Reminders item | [`mergeReminderFields`](../../../src/renderer/src/features/reminders/remindersSync.ts#L135) compares checkpoint, local and remote values. The runtime defers dirty notes and checks again inside mutation. | Independent fields merge, competing values require review. Optional notes exchange can replace the whole post-YAML body. [A07](evidence/authority.md#a07) [B07](evidence/behavior.md#b07) |
| Incoming project rename | [`changeAssignments`](../../../src/renderer/src/features/task-board/useTaskBoardProjects.ts#L72) rechecks membership. The earlier project reconciliation path lacks the paired-item dirty check. | Unrelated draft text could be saved with the assignment. This is a static inference. File, manifest and provider success are distinct. [A04](evidence/authority.md#a04) [A18](evidence/authority.md#a18) |
| Raw Markdown or property editor | The editor accepts source changes. Managed controls use [`planFrontmatterEdit`](../../../src/renderer/src/features/editor/extensions/NoteHeaderExtension.tsx#L174). Discovery reparses the result. | Invalid metadata can exist and require repair. A body checkbox changes a marker independently of task lifecycle. [L03](evidence/language.md#l03) [C06](evidence/capabilities.md#c06) |

There is no global “latest wins” rule. File version, source digest, original field, shared baseline and native revision guard different intervals. See [draft integrity](contexts/drafts.md) for what happens after a transform passes and [agent access](contexts/agent.md) for retries.

## Contexts

**Current** means a consistent model and decision owner are visible today. **Latent** means the capability is coherent but authority is distributed or contested. **Speculative** marks a disputed domain boundary. Each brief lists callers, exclusions, a short source path and tests. Status describes how closely vocabulary, rules and ownership align.

| Brief | Status | Decision |
|---|---|---|
| [Navigation and session](contexts/navigation.md) | Current | Which resource occupies a tab, and what is restored? |
| [File collection](contexts/files.md) | Current | Which paths exist, move together or enter Trash? |
| [Draft integrity](contexts/drafts.md) | Current | Which text can replace the draft or be saved? |
| [Daily notes](contexts/days.md) | Current | When does a browsed date become a file? |
| [Task interpretation](contexts/task.md) | Current | What does the note say about a task, and which supplied fields change? |
| [Reminders exchange](contexts/reminders.md) | Current | Which paired records may merge or be deleted? |
| [Event scheduling](contexts/events.md) | Current | Which native occurrence or creation attempt may change? |
| [PDF annotations](contexts/marks.md) | Current | Which marks actually live in PDF bytes? |
| [Git history and exchange](contexts/git.md) | Current | Which changes become a revision, restore or upload? |
| [Workspace transitions](contexts/root.md) | Latent | Which root is active and when may it change? |
| [Structured notes](contexts/notes.md) | Latent | How are authored properties and note types edited safely? |
| [Projects and board arrangement](contexts/planning.md) | Latent | Who assigns projects and remembers manual order and pins? |
| [Reference integrity](contexts/links.md) | Latent | Which target does a note mention, particularly after moves? |
| [Agent access](contexts/agent.md) | Speculative | Does workspace access and retry policy form a distinct domain beyond MCP? |

[Shared mechanisms and external contracts](support.md) covers search, index freshness, editor infrastructure, controls, styling, commands, Electron, native helpers, import, export and backup. [Review](review.md) explains why the first model changed and compares it with the earlier architecture guides.

## Interactions

Read each solid arrow from the sender of the labeled data or request to its recipient. These are selected observed interactions, including calls back into a policy owner. An arrow does not transfer ownership. The dashed edge shows the unverified draft-saving consequence of a rename. Agent access has observed calls even though its status as a separate domain is speculative.

```mermaid
flowchart TB
  ROOT["Workspace transitions"]
  NAVIGATION["Navigation and session"]
  FILES["File collection"]
  DRAFTS["Draft integrity"]
  NOTES["Structured notes"]
  DAYS["Daily notes"]
  TASK["Task interpretation"]
  PLANNING["Projects and board arrangement"]
  AGENT["Agent access"]
  REMINDERS["Reminders exchange"]
  EVENTS["Event scheduling"]
  LINKS["Reference integrity"]
  MARKS["PDF annotations"]
  GIT["Git history and exchange"]
  GRID["Calendar surface"]
  VIEW["PDF viewer"]
  IO["File publication"]
  ROOT -->|flush positions| NAVIGATION
  ROOT -->|drain and save| DRAFTS
  ROOT -->|cancel sync| GIT
  GRID -->|open date| DAYS
  DAYS -->|day key| NAVIGATION
  DAYS -->|explicit creation| FILES
  GRID -->|due date edits| TASK
  GRID -->|occurrence edits| EVENTS
  AGENT -->|version checked command| TASK
  REMINDERS -->|paired field patch| TASK
  REMINDERS -->|incoming rename| PLANNING
  PLANNING -->|assignment change| TASK
  PLANNING -.->|possible save of unrelated typing| DRAFTS
  TASK -->|managed YAML edit| NOTES
  TASK -->|staged text| DRAFTS
  DRAFTS -->|validate merged task| TASK
  GIT -->|changed paths| DRAFTS
  FILES -->|before and after paths| LINKS
  LINKS -->|source repair| DRAFTS
  LINKS -->|resolved mentions| VIEW
  VIEW -->|save geometry and color| MARKS
  MARKS -->|versioned PDF bytes| IO
  DRAFTS -->|versioned text| IO
  FILES -->|create or relocate| IO
```

The two task/draft arrows are deliberate. Task writers use the host to save, and the host consults the task parser before accepting a combined edit. [S14](evidence/structure.md#s14). The calendar surface, PDF viewer and file publication are collaborators, outside the status register.

## Glossary

| Term | Distinction that changes where to look |
|---|---|
| Workspace, item, tab | Root directory, addressable resource, individual presentation with history. A day can have a tab without a file. [L01](evidence/language.md#l01) [L02](evidence/language.md#l02) |
| Task, checkbox, Done | A typed note, a marker within text, and a displayed column backed by closure status. Active stage can survive completion. [L03](evidence/language.md#l03) [L04](evidence/language.md#l04) |
| Project, Inbox, list | Membership is in YAML. Layout also has configured projects. Inbox is the default and can mean unsectioned Apple items. A Reminders calendar identifier may represent a list or virtual section. [L05](evidence/language.md#l05) [L10](evidence/language.md#l10) |
| Title, path, ID | Authored title may fall back to filename. Relative path addresses an MCP task. Pair UUID, native ID and creation receipt have separate jobs. [L06](evidence/language.md#l06) [L08](evidence/language.md#l08) [L10](evidence/language.md#l10) |
| Calendar, notes | A date surface combines daily files, due tasks and event occurrences. Reminders notes mean the Markdown body after frontmatter. [L09](evidence/language.md#l09) [L11](evidence/language.md#l11) |
| Version, conflict | Disk stat, source digest, native revision and Git commit are distinct. Text overlap, same-field divergence and repository conflict have separate reviewers. [L08](evidence/language.md#l08) [L12](evidence/language.md#l12) [L13](evidence/language.md#l13) [L18](evidence/language.md#l18) |
| Highlight, PDF note | A transient search hit, a derived range or an embedded mark can look similar. A companion note has a sibling path and need not cite the paper. [L14](evidence/language.md#l14) [L15](evidence/language.md#l15) |
| Index, current | SQLite reflects disk. Draft substitution varies by consumer. Git's index instead records staging. [L16](evidence/language.md#l16) [S19](evidence/structure.md#s19) [A17](evidence/authority.md#a17) |
| Cancel, unsubscribe | Preventing a future commit, dropping a callback and rejecting a reply do not establish that work already dispatched was undone. [L17](evidence/language.md#l17) [B15](evidence/behavior.md#b15) [B16](evidence/behavior.md#b16) |

## Questions

1. **Should an incoming project rename be able to save unrelated unsaved prose?** A direct test with a dirty body and unchanged project would distinguish a general save rule from a paired-item-only rule. This changes the line between projects, Reminders and drafts. [A18](evidence/authority.md#a18)
2. **Should all clients obey board closure transitions and dirty-state policy?** The agent test accepts stable drafts and the setter permits paths the board does not offer. A product ruling on these cases would locate admission with task interpretation or keep it with each writer. [A05](evidence/authority.md#a05) [A19](evidence/authority.md#a19)
3. **What identifies a retried creation after path reuse?** Current receipts look up a relative path. A test replacing the original with a different task at that path would clarify whether agent retry identity belongs to the endpoint or to the task itself. [B06](evidence/behavior.md#b06)
4. **Should every search reflect unsaved reclassification?** Saved status can suppress a content match before the draft overlay runs. A shared visibility contract would strengthen the case for a discovery context. [S19](evidence/structure.md#s19)
5. **How should a link typed during relocation be interpreted after recovery?** The host keeps transient candidate identities. A recovery test across restart would clarify whether reference integrity or draft/session recovery owns unresolved intent. [B19](evidence/behavior.md#b19)
6. **Which work must stop when the root changes?** An in-flight import can finish in its original folder, while watches and commands retire differently. A requirement covering already-dispatched work would change the scope of workspace transition authority. [A16](evidence/authority.md#a16)

## Scope and evidence

Working tree at `a9674bdef6c5f8318ec78480a198da28d56eb256`, initially clean on 2026-12-13. During verification, concurrent edits replaced the local editor package with a pinned Git dependency. Links now follow the current host call sites. The external package internals were outside scope. [Inventory and limits](scope.md) describes the first-party code, tests, builds and native boundary. Five independent read-only passes produced [language](evidence/language.md), [capabilities](evidence/capabilities.md), [authority](evidence/authority.md), [structure](evidence/structure.md) and [behavior](evidence/behavior.md) evidence. Four additional findings record challenges raised in review.

This is static analysis. I read test assertions without running the app or test suites. I did not access personal workspaces or live integrations. Real OS timing, provider delivery, crash recovery across stores and races with outside processes remain unverified.
