# Apple Reminders

New connections on macOS synchronize **one selected Apple Reminders list** with an Obim workspace. Each Obim project pairs with a section in that list. Section names, project names, task moves and native reminder tags synchronize both ways. Other lists are outside the connection.

## Connect

1. Enable updated iCloud Reminders on your Mac and iPhone using the same Apple Account.
2. In Obim, open **Settings → Task Board → Apple Reminders** and choose **Connect Reminders**. Allow access when macOS asks.
3. Choose one writable **Reminders list**, or explicitly create a new list. Development suggests **Obim Development**; the installed app suggests **Obim**. Choosing or creating a list checks its section/tag metadata without starting sync.
4. Enable **Two-way sync**. The chosen list belongs to this Obim workspace, and projects pair automatically with its sections. Names must be unambiguous. Sync follows saved task/project changes and Apple's change notifications, with catch-up when the workspace opens, Obim regains focus or the Mac wakes. There is no periodic polling. Closing all Obim windows or putting the Mac to sleep pauses exchange.

Each selected list belongs to **one chosen Obim workspace on this Mac**. Switching workspaces never transfers ownership, renames sections or treats the original workspace’s projects as deleted. Development and personal workspaces can use different selected lists in the same account. Apple Reminders continues its own iCloud delivery independently.

To release ownership, return to the owning workspace, pause sync, finish any interrupted operation, expand **Connection settings**, and choose **Disconnect workspace**. Lists and tasks stay in place. Populated sync checkpoints remain tied to their original list; they cannot silently be rebound to another list.

The connected panel shows the selected list, account, owning workspace, sync switch and quiet status. Normal project/section pairing needs no per-project controls. Only broken connections or interrupted operations reveal repair controls. Unknown or unreadable section/tag metadata stops sync; it is never interpreted as empty tags or a deleted project. A missing or inaccessible root list cannot authorize removing every project.

Obim’s permanent **Inbox** represents Apple’s unsectioned **Others** area, even when it is empty. It is not an actual Apple section and cannot be renamed or deleted; move its tasks to another project or delete individual tasks instead. **Inbox** is reserved: rename any actual Apple section with that name before syncing. Give each actual section a distinct name.

## Existing project-list connections

Previously configured connections continue using their original project/list mapping and local version-2 records. They are **not automatically migrated**. Their normal description still says that projects and lists pair automatically, and tags remain local in that mode.

To set up a separate section connection, first pause the old connection and resolve its pending recovery operations. Expand **Project-list connection**, choose **Use one list with sections…**, then explicitly connect, choose a list and enable it. This creates a separate version-3 connection; it does not move, copy or delete existing Apple reminders as a migration step. Enabling the new connection subsequently synchronizes the current workspace’s tasks with its selected list. The old records remain intact for the existing installed build.

Development builds pause legacy project-list connections in memory, even when the personal connection is enabled on disk. They cannot enable or run that account-wide sync, and do not rewrite the installed app’s enabled setting. Use a separate development workspace as well as **Use one list with sections…** to explicitly choose or create a separate development list; using the same workspace still shares its Markdown files. Saved legacy recovery operations must be resolved in the installed app first. Scoped section-mode connections continue to work in development.

For temporary live tests, close an older installed build first: its older account-wide discovery could otherwise import newly created test lists into the personal workspace. A new section-mode connection reads and writes only its explicitly selected list.

## Sync status

The bottom bar shows a small, muted **Reminders** indicator when Task Board or a task note is active. Other views hide it, including when another pane contains a task; sync continues in the background. Its icon shows syncing, synced, waiting or paused; the label stays the same so nearby items do not move. An attention state marks a real error or interrupted operation, while normal creation checkpoints do not flash a warning. A retry keeps its current warning visible until it finishes; a successful check clears it. Hover for the current state and latest detail or sync time; click to open **Settings → Task Board** and review the Reminders section. This clears any previous settings search and keeps an already open Settings dialog open. Errors also remain available in Settings. Screen readers receive the current state through a polite announcement. The indicator is hidden until the integration is configured and does not show an old workspace's success while another workspace is loading.

While sync is enabled, the existing native helper keeps a passive EventKit listener open. It does not scan reminders while idle and requests no additional permission. Bursts of notifications share a one-second debounce; a change arriving during sync or an unrelated workspace operation gets a follow-up after that operation finishes. Draft typing, task ordering, project colors and unchanged workspace publications do not trigger scans. Apple notifications are store-wide, so even an unrelated Apple change can require checking the connected list. A failed listener remains visible as an error and retries on focus, wake or an explicit sync action; there is no repeating retry timer. Pausing, disconnecting, changing workspaces or closing the last connected window stops it.

## What is shared

Task names, workflow stages and completion/reopening sync both ways. The shared extra metadata is **priority, due day and native tags** in section mode. With **Sync notes** on, task bodies synchronize with Apple’s **Notes** field in both connection modes as plain text containing the original Markdown. Obim keeps YAML frontmatter and task identifiers local. Apple keeps URLs, notification settings and recurrence rules.

After connecting, **Settings → Task Board → Apple Reminders → Sync notes** lets you keep the two note copies separate. Turn it off before enabling task sync if you want Apple notes to stay in Apple Reminders and Obim task bodies to stay in Obim. Other task fields continue syncing. Existing text stays in both apps, including anything copied during earlier syncs. Imported tasks start with an empty Obim body, and new outgoing reminders leave Apple notes empty. This does not change Apple’s own iCloud sync between your Mac and iPhone.

The choice is saved per workspace connection and survives pausing, reloads and reconnects. Existing connections keep notes syncing until you turn it off. Interrupted creation/deletion must finish before the choice can change. Turning it back on establishes a fresh notes baseline: different nonempty notes require review instead of overwriting either copy. Equal notes or an empty side can resume sharing. Run only one Obim instance against the same workspace; older installed builds do not understand this switch.

Stages appear only in Apple reminder titles:

| Obim stage | Apple reminder                                         |
| ---------- | ------------------------------------------------------ |
| Backlog    | `Write report`                                         |
| Doing      | `[Doing] Write report`                                 |
| Review     | `[Review] Write report`                                |
| Done       | Mark the reminder completed; keep its existing prefix. |

Obim's title and imported filename stay clean. Adding, changing or removing a recognized leading prefix in Apple Reminders changes the Obim stage; moving the task between Obim columns updates the Apple prefix. New unprefixed reminders enter Backlog. Completing a task retains its last active stage and prefix, so reopening returns to that stage. Completed prefixed reminders imported into Obim retain the same behavior.

Only the exact capitalized leading markers are reserved. Unknown prefixes and markers inside a title remain ordinary text. An empty title after a marker, repeated markers, or an existing Obim title that literally starts with a reserved marker stops the affected sync for review; it is not silently stripped or renamed. Rename an ambiguous title before syncing it. Existing Doing/Review tasks gain their Apple prefix during normal sync. Independent title and stage edits merge; conflicting stage edits preserve both sides for review. Priorities and project assignments keep their existing meaning, with no extra stage lists or Shortcuts.

Moving a task between linked projects moves its reminder to the corresponding section; moving a reminder between sections changes its project. One-sided project/section renames propagate; conflicting simultaneous renames preserve both names for review. Legacy connections retain their original list-based behavior.

Section-mode tags are real Apple Reminders tags. Additions and removals merge against the last shared tag set; initial pairing preserves tags present on either side. Tags must be distinct single words without a leading #. Unsupported or unavailable tag data stops the affected sync instead of being silently discarded. Legacy project-list connections leave both apps’ tags unchanged.

Obim includes its own narrow native section/tag adapter. It does not install or bundle RemCTL, a Python runtime, a background service or a companion Shortcut. Ordinary fields use EventKit; section/tag operations use Apple’s private ReminderKit interfaces. The direct native read path does not require Full Disk Access on the tested Mac. Missing native capabilities stop the operation safely rather than fall back to direct database writes. The adapted source retains RemCTL’s MIT license and copyright notice.

The complete text after a task’s YAML frontmatter is its shared note, including headings, Markdown checklist text, blank lines and formatting characters. Editing or clearing notes in either app updates the other after a successful sync. These are text notes; Apple rich-text formatting, attachments and native subtasks are not converted into Obim fields.

When an existing pairing has no notes baseline, equal notes or an empty side can establish it safely. Different populated notes stop for review; neither copy is replaced. Once paired, independent task-field edits still merge, while simultaneous different note edits remain a conflict. Save an open task before syncing its body. Older checkpoints with no notes field mean unknown, never an instruction to clear notes.

## Identity and interrupted operations

Obim keeps local task UUIDs and Apple's native/server identifiers in its own files and local application data. It never adds its task UUID to Apple notes, URLs, tags or any other reminder property. Recognized ID markers from an explicitly recorded version-1 migration are removed only after their native pairing is saved locally; surrounding text is preserved. Literal marker examples authored in current task bodies remain ordinary text.

Without remote bookkeeping, creating an Apple reminder and saving its local pairing cannot be atomic. Obim saves a creation journal first. If an outgoing creation is interrupted at an uncertain point, sync stops and Settings lets you select the reminder that was created or explicitly confirm a retry. It does not guess from matching titles. A reminder already owned by another task cannot be selected. Incoming note creation recovers its exact planned local path instead of duplicating the note.

Workspace ownership and destructive synchronization records require a valid primary copy. Obim does not automatically replay an older recovery copy that might contain a canceled deletion or outdated ownership. Invalid or missing committed records stop sync for recovery instead of granting another workspace control.

## Deletion and conflicts

Deleting an individual reminder cancels its Obim task and keeps the Markdown note. Moving a linked task to Trash **inside Obim** records a durable deletion receipt before the file is removed. The file's actual local task UUID must match its saved pairing; reusing an old filename for another note cannot authorize deleting the old task's reminder. Trashing a folder records receipts only for its matching paired tasks.

An individual Apple reminder is removed only with that receipt, an absent local file, and an unchanged Apple modification revision. Unsynced notes, URLs, alarms or other Apple edits also stop deletion. A missing file, Finder removal, temporary filesystem disappearance or workspace switch alone never authorizes deleting an Apple reminder. Restore the note or explicitly review the reminder in Apple Reminders to resolve a conflict.

Deleting a linked **whole project in Obim removes its Apple section and its confirmed reminder set, and moves the matching task notes to OS Trash**. The selected root list and sibling sections stay in place. If a section disappears in Apple, Obim asks you to confirm its deletion before removing the matching Obim project and task notes. A read-only or missing root list, unavailable account, changed identity or uncertain disappearance stops the operation for review. Legacy project-list connections apply the same confirmed deletion rules to their corresponding list.

If you moved reminders into another synced section before deleting the old section, confirmation first imports those moves. Their notes stay in the destination projects; only unchanged notes belonging to reminders removed with the deleted section enter its Trash plan. Unsaved edits, conflicting moves, uncertain identities or unsupported destinations keep deletion blocked for review. A failed confirmation keeps its dialog open and shows the reason.

Whole-project/section removal first saves the exact deletion plan. Native reminder IDs and precise modification revisions must still match the plan, and every local note's full content hash is checked again inside the mutation queue before Trash. New or changed content stops the affected operation. After an interruption, retry resumes only that recorded plan; it cannot silently expand to newly added reminders or notes. Completed deletion is remembered so automatic discovery does not recreate the pair. A parent reminder cannot be deleted if that could also remove subtasks outside the confirmed set; delete or move those subtasks in Apple Reminders first.

Unlinking a pair or disconnecting a workspace is different from deleting its project/section: unlinking or disconnecting leaves both copies intact. Unaffected pairs keep syncing while another pair needs review.

Independent field edits merge. Conflicting edits to the same ordinary field preserve both values; set that field to the same value in both apps and sync again. Unsaved notes wait until saved, and inaccessible files or unavailable lists cannot be mistaken for task deletion.

## Development and validation

The development/build commands compile the bundled native helper on macOS; Xcode Command Line Tools are required to build it. `build:mac` and the macOS release workflow build both Apple Silicon and Intel versions. Installed users receive the compiled helper.

`node scripts/build-apple-reminders.mjs --universal --test` compiles the helper and runs pure checks without requesting reminder access.

Automated tests cover reconciliation, migration, local-only identity, interrupted creation/deletion, task deletion receipts, exact revisions and content hashes, ownership isolation, queued workspace changes, native boundaries, settings and workspace lifecycle. These checks reduce known risks; they cannot prove that information loss is impossible across operating systems, storage failures and concurrent device changes.

The earlier legacy-mode live Mac tests used temporary lists and notes with the production sync/native/ownership/deletion routines. Creation, renaming, shared task fields and deletion passed both ways; test note bytes were readable in macOS Trash. Switching the isolated workspace configuration A → B → A left the complete Apple list catalog unchanged, and the second workspace could not claim the account. The test runner restricted writes to its own temporary data.

Section/tag acceptance passed on macOS 26.6.2 using disposable Apple lists and Markdown workspaces: section names and moves, two-way native tags, stage completion/reopening, stale metadata rejection, interruption recovery, and deletion both ways with sibling and note-body preservation. Additional native subtask checks reject incomplete deletion sets before commit. The disposable list was removed and the original list catalog matched its baseline. Workspace A → B → A fixture tests preserve ownership, checkpoints and root snapshots, and reject stale queued writes even after returning to A.

The installed sections/tags build passed an isolated Reminders access check, and its permission grant matches its signature. Actual iPhone delivery remains unverified. Private interfaces can change with a macOS update; runtime compatibility checks remain required. No automatic migration of personal reminders is performed. Detailed validation evidence is maintained in the feature record.
