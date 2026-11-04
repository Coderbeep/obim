import { emptyRemindersSyncState, validateRemindersSyncState, type RemindersSyncState } from "./reminders-sync";
import { parseSectionCalendarId } from "./reminders-sections";

export interface RemindersSectionConnection {
  sourceId: string;
  calendarId: string;
}

/** Kept outside the legacy namespace so older builds cannot interpret section IDs as lists. */
export interface RemindersSectionSyncState {
  version: 3;
  connection?: RemindersSectionConnection;
  engine: RemindersSyncState;
}

export const emptyRemindersSectionSyncState = (): RemindersSectionSyncState => ({
  version: 3,
  engine: emptyRemindersSyncState(),
});

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const identifier = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 1024 && !/\p{Cc}/u.test(value);

export const remindersSectionEngineIsEmpty = (state: RemindersSyncState): boolean =>
  !state.mappings.length &&
  !Object.keys(state.links).length &&
  !state.pendingCreate &&
  !state.pendingContainerDeletion &&
  !state.taskDeletionIntents?.length;

export const validateRemindersSectionSyncState = (value: unknown): value is RemindersSectionSyncState => {
  if (!record(value) || value.version !== 3 || !validateRemindersSyncState(value.engine)) return false;
  if (value.connection === undefined)
    return !value.engine.enabled && !value.engine.sourceId && remindersSectionEngineIsEmpty(value.engine);
  if (
    !record(value.connection) ||
    !identifier(value.connection.sourceId) ||
    !identifier(value.connection.calendarId) ||
    value.engine.sourceId !== value.connection.sourceId
  )
    return false;
  const rootList = value.connection.calendarId;
  const owned = (id: string) => parseSectionCalendarId(id)?.calendarId === rootList;
  return (
    value.engine.mappings.every((mapping) => owned(mapping.calendarId)) &&
    Object.values(value.engine.links).every((link) => owned(link.base.calendarId)) &&
    (!value.engine.pendingCreate || owned(value.engine.pendingCreate.fields.calendarId)) &&
    (!value.engine.pendingContainerDeletion ||
      (owned(value.engine.pendingContainerDeletion.calendarId) &&
        value.engine.pendingContainerDeletion.sourceId === value.connection.sourceId &&
        value.engine.pendingContainerDeletion.expectedReminders.every((reminder) => owned(reminder.calendarId))))
  );
};
