# Apple Reminders

Obim on macOS synchronizes task projects with Apple Reminders lists in the iCloud account you select. New projects create lists, new lists create projects, and name changes propagate both ways. Each project has its own list.

## Connect

1. Enable updated iCloud Reminders on your Mac and iPhone using the same Apple Account.
2. In Obim, open **Settings → Task Board → Apple Reminders** and choose **Connect Reminders**. Allow access when macOS asks.
3. Check the account and workspace shown in the connection panel. If you have multiple accounts, expand **Connection settings** to select your **Reminders account**. All writable lists in that account participate. Existing same-name projects and lists are paired only when their names are unambiguous; unmatched projects and lists are created on the other side.
4. Enable **Two-way sync**. This connects the account to this chosen Obim workspace and starts automatic pairing. Sync runs after task changes, on app focus and about every 30 seconds while that workspace is open on an awake Mac. Closing every Obim window or putting the Mac to sleep pauses exchange.

Each Reminders account belongs to **one chosen Obim workspace on this Mac**. Switching to another workspace does not transfer control, rename lists, or treat the original workspace's projects as deleted. The other workspace cannot enable sync for that account while it is owned elsewhere. Apple Reminders continues its own iCloud syncing independently.

To intentionally connect the account to a different workspace, return to its owning workspace, pause sync, finish any interrupted operations, expand **Connection settings**, and choose **Disconnect workspace**. Then open the intended workspace and explicitly connect and enable the account there. Disconnecting leaves lists and tasks unchanged. Existing enabled settings without a workspace owner start paused until explicitly enabled.

Before connecting, settings show only a connection prompt. Once connected, a compact panel shows the account, workspace, sync switch and a quiet status line; the full sync date is available on hover. Account changes and workspace disconnection appear under **Connection settings** while paused, only when applicable. A remembered connection with no account details offers **Reconnect**; an unavailable saved account asks you to select an available replacement before enabling sync. Connecting grants access without automatically enabling sync or claiming the workspace.

Projects and lists pair automatically; there are no per-project setup selectors or list-creation buttons. If an existing connection needs repair, only that connection gets an existing-list selector. Read-only lists and lists already owned by another active project cannot be selected. Explicitly reconnecting a pair cancels its matching unconfirmed deletion prompt; a confirmed deletion must finish before pairing can change. Pause sync before changing accounts; existing mappings are retained so account changes cannot silently move or duplicate tasks. Interrupted operation details remain visible while paused, but project deletion review and resumption require sync to be enabled.

## Sync status

The bottom bar shows a small, muted **Reminders** indicator. Its icon shows syncing, synced, waiting or paused; the label stays the same so nearby items do not move. An attention state marks a real error or interrupted operation, while normal creation checkpoints do not flash a warning. A retry keeps its current warning visible until it finishes; a successful check clears it. Hover for the current state and latest detail or sync time; click to open settings and review the Reminders section. Screen readers receive the current state through a polite announcement. The indicator is hidden until the integration is configured and does not show an old workspace's success while another workspace is loading.

## What is shared

Task names, workflow stages and completion/reopening sync both ways. The shared extra metadata is **priority and due day**. No Obim task ID, Markdown body or other frontmatter is written into Apple reminder fields. Apple keeps reminder notes, URLs, tags, notification settings and recurrence rules; Obim keeps its Markdown bodies, tags and subtasks.

Stages appear only in Apple reminder titles:

| Obim stage | Apple reminder                                         |
| ---------- | ------------------------------------------------------ |
| Backlog    | `Write report`                                         |
| Doing      | `[Doing] Write report`                                 |
| Review     | `[Review] Write report`                                |
| Done       | Mark the reminder completed; keep its existing prefix. |

Obim's title and imported filename stay clean. Adding, changing or removing a recognized leading prefix in Apple Reminders changes the Obim stage; moving the task between Obim columns updates the Apple prefix. New unprefixed reminders enter Backlog. Completing a task retains its last active stage and prefix, so reopening returns to that stage. Completed prefixed reminders imported into Obim retain the same behavior.

Only the exact capitalized leading markers are reserved. Unknown prefixes and markers inside a title remain ordinary text. An empty title after a marker, repeated markers, or an existing Obim title that literally starts with a reserved marker stops the affected sync for review; it is not silently stripped or renamed. Rename an ambiguous title before syncing it. Existing Doing/Review tasks gain their Apple prefix during normal sync. Independent title and stage edits merge; conflicting stage edits preserve both sides for review. Priorities and project/list assignments keep their existing meaning, with no extra lists or Shortcuts.

Moving a task between linked projects moves its reminder to the corresponding list; moving a reminder between linked lists changes its project. Changing a project's selected list moves its linked reminders. One-sided project/list renames propagate; conflicting simultaneous renames preserve both names for review. Migrated pairs that originally had different names retain those initial names until a subsequent rename.

Tags are not synchronized. Existing Obim tags remain local, and sync does not read or write Apple tags. No companion Shortcut is needed. Apple's supported EventKit API exposes the shared task fields but has no tag field; the separate Shortcuts approach was removed at the user's request after live compatibility problems.

## Identity and interrupted operations

Obim keeps local task UUIDs and Apple's native/server identifiers in its own files and local application data. It never writes its task UUID into Apple notes, URLs, tags or any other reminder property. Recognized ID markers from the earlier integration are removed only after their native Apple pairing has been saved locally; surrounding note text is preserved.

Without remote bookkeeping, creating an Apple reminder and saving its local pairing cannot be atomic. Obim saves a creation journal first. If an outgoing creation is interrupted at an uncertain point, sync stops and Settings lets you select the reminder that was created or explicitly confirm a retry. It does not guess from matching titles. A reminder already owned by another task cannot be selected. Incoming note creation recovers its exact planned local path instead of duplicating the note.

Workspace ownership and destructive synchronization records require a valid primary copy. Obim does not automatically replay an older recovery copy that might contain a canceled deletion or outdated ownership. Invalid or missing committed records stop sync for recovery instead of granting another workspace control.

## Deletion and conflicts

Deleting an individual reminder cancels its Obim task and keeps the Markdown note. Moving a linked task to Trash **inside Obim** records a durable deletion receipt before the file is removed. The file's actual local task UUID must match its saved pairing; reusing an old filename for another note cannot authorize deleting the old task's reminder. Trashing a folder records receipts only for its matching paired tasks.

An individual Apple reminder is removed only with that receipt, an absent local file, and an unchanged Apple modification revision. Unsynced notes, URLs, alarms or other Apple edits also stop deletion. A missing file, Finder removal, temporary filesystem disappearance or workspace switch alone never authorizes deleting an Apple reminder. Restore the note or explicitly review the reminder in Apple Reminders to resolve a conflict.

Deleting a linked **whole project in Obim removes its Apple list and moves its task notes to OS Trash**; they are not reassigned to Inbox. If a linked Apple list disappears, Obim asks you to confirm that you deleted it before removing the matching Obim project and moving its task notes to Trash. A read-only list, unavailable account, changed list identifier or uncertain disappearance stops the operation for review.

Whole-project/list removal first saves the exact deletion plan. Native reminder IDs and precise modification revisions must still match the plan, and every local note's full content hash is checked again inside the mutation queue before Trash. New or changed content stops the affected operation. After an interruption, retry resumes only that recorded plan; it cannot silently expand to newly added reminders or notes. Completed deletion is remembered so automatic discovery does not recreate the pair.

Unlinking a pair or disconnecting a workspace is different from deleting its project/list: unlinking or disconnecting leaves both copies intact. Unaffected pairs keep syncing while another pair needs review.

Independent field edits merge. Conflicting edits to the same ordinary field preserve both values; set that field to the same value in both apps and sync again. Unsaved notes wait until saved, and inaccessible files or unavailable lists cannot be mistaken for task deletion.

## Development and validation

The development/build commands compile a bundled Swift EventKit helper on macOS; Xcode Command Line Tools are required to build it. `build:mac` and the macOS release workflow build both Apple Silicon and Intel versions. Installed users receive the compiled helper.

`node scripts/build-apple-reminders.mjs --universal --test` compiles the helper and runs pure checks without requesting reminder access.

Automated tests cover reconciliation, migration, local-only identity, interrupted creation/deletion, task deletion receipts, exact revisions and content hashes, ownership isolation, queued workspace changes, native boundaries, settings and workspace lifecycle. These checks reduce known risks; they cannot prove that information loss is impossible across operating systems, storage failures and concurrent device changes.

Live Mac tests used temporary lists and notes with the production sync/native/ownership/deletion routines. Creation, renaming, shared task fields and deletion passed both ways; test note bytes were readable in macOS Trash. Switching the isolated workspace configuration A → B → A left the complete Apple list catalog unchanged, and the second workspace could not claim the account. The test runner restricted writes to its own temporary data.

The rendered workspace-switch UI, packaged-app permission attribution, recurring occurrence behavior, actual alert firing and iPhone/iCloud delivery remain unverified.
