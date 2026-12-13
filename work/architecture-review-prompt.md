# Map obim’s responsibilities for future agents

Analyze the current obim codebase and write a navigable map of how the application works. A future agent
should be able to start with a change request, find the part that owns the decision, read a small set of
files, understand what must stay true for other parts, and choose the right checks. Use the map to identify
where future work could safely reduce the amount of code an agent needs to understand or change.

This is an analysis and documentation task. Write only under `work/architecture/`. Preserve existing work.
Do not refactor, move files, install dependencies, change configuration, commit, or interact with real user
workspaces or services. Finish the analysis in this run. A proposed list of parts alone is incomplete.

## Establish what exists

1. Read applicable repository instructions, `README.md`, `packages/editor/README.md`, package manifests,
   build entries, TypeScript aliases, lint restrictions, and test configuration. Record the revision and
   whether the working tree differs. Include current source changes. Treat previous audits and feature
   documents as leads and check their claims against implementation, callers, and tests.
2. Inventory first-party code across `src/`, `packages/`, `native/`, `integrations/`, scripts, build and CI
   configuration, styles, assets, and tests. Exclude personal data, dependencies, and generated output.
   Identify vendored code and local patches separately. Distinguish files inventoried from paths traced
   in depth. Keep a coverage checklist and return to gaps before finishing.
3. Follow startup from Electron main through preload to React. Locate other entry points, workers, native
   helpers, and package consumers. Determine which code works in a browser and which requires Electron.
   Verify whether a standalone web app exists before describing one.
4. Trace dependencies both ways. Include dynamic imports, IPC requests and events, injected callbacks,
   store reads and writes, subscriptions, CSS variables and selectors, and persisted formats. Distinguish
   runtime edges from type-only imports. Verify suspected cycles or unused exports against real entry points.

## Decide where responsibilities belong

Define a part by the behavior, decisions, or data it owns. Give each rule one primary owner where the
evidence supports it. If two implementations currently decide the same thing, document both and flag
the ambiguity. Separate current ownership from proposed ownership throughout.

Use these as starting questions. Give the named areas distinct, linkable sections. Split, combine, or add
subsections as evidence warrants. Explain meaningful changes to this breakdown.

| Area | Boundaries to investigate |
| --- | --- |
| Design and styling | Theme, tokens, typography, icons, shared controls, feature CSS, editor styles, design catalog. Which layout rules affect hit testing, scrolling, focus, or accessibility? |
| CodeMirror and editor | Reusable `@obim/editor` syntax, extensions, commands, history, IME, and preview versus host adapters, overlays, resource access, and document identity. |
| Daily notes | Local dates, paths, navigation, empty days, explicit creation, and calendar display. Which rules belong to tasks or event providers? |
| Files and document lifecycle | Explorer, imports, path identity, file operations, buffers, saves, conflicts, external edits, moves, backup, and recovery. Separate UI decisions from disk authority. |
| Web UI and Electron | React composition, preload API, shared contracts, IPC validation, windows, OS capabilities, and privileged main-process work. |
| Third-party integrations | Give Apple Calendar and Apple Reminders separate coverage. Trace native bridges, permissions, watches, synchronization, retries, and cleanup. Locate other external providers. |
| Workspace and navigation | Session restoration, switching workspaces, panes, tabs, view state, bookmarks, focus mode, and resource lifetimes. |
| Note data and links | Markdown, frontmatter, fields, templates, internal and external references, link resolution, and rewrites. |
| Tasks and agent access | Task rules and projections, board and list, project settings, alternate editors, MCP access, stale writes, and retry semantics. |
| Indexing and search | Watchers, index publication, unsaved overlays, ranking, workspace search, and in-document find. |
| PDFs and media | Viewing, geometry, passage references, embedded annotations, linked notes, article import, image handling, and note export. |
| Git | Repository scope, file status, history, sync, and failure recovery. |
| Commands and feedback | Menus, keyboard shortcuts, command dispatch, notifications, and error presentation. |
| Settings and persistence | Device, workspace, and feature preferences, defaults, migrations, and change propagation. |
| Delivery and verification | Package boundaries, build, native packaging, CI, test infrastructure, and existing architecture checks. |

Do not assign everything in a directory to one owner by default. For example, inspect
`src/renderer/src/features/daily-notes/DailyNotesCalendar.tsx`. Compare the call to `useDailyNoteOpen`
with task actions and event editing. Identify who decides whether a file is created, who performs the
write, and who displays the result. Apply the same reasoning to mixed files, stores, and shared helpers.

## Write the map

Create these linked Markdown documents. Use stable, descriptive IDs for parts and reuse them across
documents. Keep the index short. Link to details instead of repeating them. On reruns, update the map
in place and retain useful IDs and links.

### `README.md` — application overview and routing

Explain the product, runtime processes, startup, sources of truth, and recoverable or derived state.
Draw a compact dependency diagram with a legend for arrow direction and edge types. Include a lookup
table mapping common change requests to the primary part, first file or symbol, and other parts to consult.
Summarize inventory coverage, exclusions, evidence gaps, and unresolved ownership questions.

### `parts/<id>.md` — one independently usable brief per part

- **Purpose and limits.** What behavior belongs here? Which nearby decisions belong elsewhere?
- **Start here.** Give the shortest useful reading order with repository paths, symbols, and why each
  matters. Map remaining related files by path or glob, with exceptions for mixed ownership.
- **State and contracts.** Name authoritative data, derived copies, readers, writers, lifetime, cleanup,
  public operations, callers, dependencies, and failure behavior. Identify contracts other agents rely on.
- **Change guide.** Walk through one representative local change. Name likely edit locations, what can
  stay untouched, and exactly when to involve another part. Identify shared files that require coordination.
- **Verification.** List observable invariants, relevant tests and commands, prerequisites, and gaps.
  Link to cross-part flows and any supported simplification opportunities.

### `flows.md` — behavior across boundaries

Trace opening an empty day versus creating its note, editing and saving during an external file change,
moving a linked file, switching workspaces with pending work, updating a task from multiple entry points,
syncing a native integration, and citing a PDF passage versus writing an annotation. Add flows for other
high-risk dependencies you discover.

For each, follow the trigger through named functions, state transitions, process boundaries, durable effects,
and visible result. Mark the owner at each handoff. Trace at least one relevant failure, cancellation, retry,
or late result and cite the test that protects it or record the gap. Show where alternate paths converge
or differ and whether the difference is intentional, uncertain, or a supported defect.

### `simplification.md` — priorities for later work

Rank opportunities by risk to user data or behavior, repeated change cost, and strength of evidence.
For each, cite concrete callers and the rule or dependency causing extra work. Show what a representative
change touches today and what it could touch afterward. Distinguish measured facts from estimates.

Prefer deleting redundant paths, deriving state, reusing an existing operation, or narrowing an interface.
Explain what would disappear, which behavior must remain stable, and the cost of the proposal. Avoid
size-driven splits, speculative abstractions, and moving complexity into a generic shared module.
Include well-separated areas worth leaving alone and explain why.

Turn the strongest candidates into small, independently assignable tasks. Give each an owner, scope,
non-goals, prerequisites, overlapping files, safe sequence, regression checks, and observable completion
criteria. Indicate which tasks can proceed in parallel and which require agreement on a contract first.
Do not implement them.

## Validate the result

Check paths, symbols, links, and commands against the working tree. Account for every inventoried source
group, including exceptions and unresolved items. Support consequential claims with file and symbol
references. Label inferences and conflicts between code, docs, and tests. Distinguish checks run from
checks recommended.

Use only the index and linked briefs to route three sample requests — adjust shared menu styling, change
daily-note creation behavior, and handle a late Reminders update after switching workspaces. Check the
predicted owners, files, and tests against the code. Fix any gaps the exercise reveals.

Finish with a link to the index, a concise account of how the app fits together, the most consequential
couplings, the first recommended task and why, and any limits on coverage or confidence.
