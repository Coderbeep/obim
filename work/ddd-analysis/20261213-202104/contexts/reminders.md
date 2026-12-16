# Reminders exchange

**Current** · [Map](../README.md) · [Review](../review.md)

Which paired records may merge or be deleted?

**Read first**  [`useAppleRemindersSync`](../../../../src/renderer/src/features/reminders/useAppleRemindersSync.ts#L57) → [`syncReminders`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L260) → [`mergeReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L135) → [`assertRemindersRequestScope`](../../../../src/main/reminders-request-scope.ts#L185)

## Rules and authoritative data

Both Markdown and Apple are writable. A local `reminders-id` UUID joins a checkpoint with the native IDs, remembered path, revision and last common fields. New connections translate one selected list's sections into [projects](planning.md), with unsectioned items in Inbox. Legacy project-list mappings remain distinct. Names can establish project pairs. A matching title cannot resolve an uncertain reminder creation.

- Compare each side to the checkpoint. Independent changes combine. Competing scalar or body edits require review. Recognized leading `[Doing]` and `[Review]` markers carry stage separately from title. Done and cancelled both project to completed. Section tags merge as sets. Notes, when enabled, are the full body after YAML. An unknown baseline cannot authorize replacing two unequal populated bodies.
- Paired updates defer dirty paths and recheck inside mutation. [`applyReminderFields`](../../../../src/renderer/src/features/reminders/remindersSync.ts#L200) verifies expected task values and membership and calls targeted setters. Incoming project renames use a separate path with the unresolved exception in [A18](../evidence/authority.md#a18).
- Journal creation before dispatch. Interrupted inbound creation can check its planned path and UUID. An uncertain outbound creation needs explicit pairing or a deliberate retry. Native writes and local checkpoints are separate commits.
- Missing remote items in an otherwise valid pair can cancel and retain the note. For reverse deletion, app Trash must establish intent, local absence and unchanged remote data must be checked, and main protects receipt provenance. Whole-container removal uses a confirmed saved plan. [`trashRemindersFileWithIntent`](../../../../src/main/reminders-checkpoint.ts#L40) rechecks hash and scope in the queue. An unavailable parent list cannot authorize mass removal.

## Callers and limits

Workspace host, Settings, saved-note changes, focus and native notifications drive exchange. Main guards ownership and queued generation. Swift and the metadata adapter verify provider state. Watch subscriptions clear on root change. [Tasks](task.md) own interpretation, [files](files.md) own local membership and [events](events.md) have unrelated identities. No source-only check establishes delivery to another device.

**Tests**  [reminders-sync.test.ts](../../../../tests/reminders-sync.test.ts) · [reminders-sync-runtime.vitest.tsx](../../../../tests/reminders-sync-runtime.vitest.tsx) · [reminders-ownership.test.ts](../../../../tests/reminders-ownership.test.ts) · [reminders-sections.test.ts](../../../../tests/reminders-sections.test.ts) · [reminders-trash.test.ts](../../../../tests/reminders-trash.test.ts) · [reminders-deletion.test.ts](../../../../tests/reminders-deletion.test.ts) · [reminders-native-queue.test.ts](../../../../tests/reminders-native-queue.test.ts) · [apple-reminders-watch.test.ts](../../../../tests/apple-reminders-watch.test.ts)

**Evidence**  [L10](../evidence/language.md#l10) [L11](../evidence/language.md#l11) [C13](../evidence/capabilities.md#c13) [C14](../evidence/capabilities.md#c14) [A07](../evidence/authority.md#a07) [A08](../evidence/authority.md#a08) [A18](../evidence/authority.md#a18) [S11](../evidence/structure.md#s11) [S12](../evidence/structure.md#s12) [B07](../evidence/behavior.md#b07) [B08](../evidence/behavior.md#b08)
