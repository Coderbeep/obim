import { atom } from "jotai";
import type { AppleReminder, AppleReminderList } from "@shared/apple-reminders";
import type { RemindersSyncMapping, RemindersSyncState } from "@shared/reminders-sync";

export interface AppleRemindersSyncSnapshot {
  loaded: boolean;
  enabled: boolean;
  syncNotes?: boolean;
  busy: boolean;
  error: string | null;
  lastSyncedAt: number | null;
  lists: AppleReminderList[];
  mappings: RemindersSyncMapping[];
  projects: Array<{ name: string }>;
  sourceId?: string;
  defaultSourceId?: string;
  pendingCreate?: RemindersSyncState["pendingCreate"];
  pendingContainerDeletion?: RemindersSyncState["pendingContainerDeletion"];
  workspacePath?: string;
  ownerWorkspacePath?: string;
  pendingReminders?: AppleReminder[];
  mode?: "legacy" | "sections";
  availableLists?: AppleReminderList[];
  rootList?: AppleReminderList;
  listId?: string;
  legacyDevelopmentBlocked?: boolean;
}
export interface AppleRemindersActions {
  connect(): Promise<void>;
  setEnabled(enabled: boolean): Promise<void>;
  setSyncNotes(enabled: boolean): Promise<void>;
  setMapping(project: string, calendarId: string | null): Promise<void>;
  syncNow(): Promise<void>;
  setSource(sourceId: string): Promise<void>;
  resolvePending(reminderId: string | null): Promise<void>;
  renameProject?(from: string, to: string | null): Promise<void>;
  deleteProject?(project: string): Promise<boolean>;
  confirmRemoteDeletion?(project: string): Promise<void>;
  startSections?(): Promise<void>;
  selectList?(calendarId: string): Promise<void>;
  createList?(title: string): Promise<void>;
}
export const initialAppleRemindersSnapshot = (): AppleRemindersSyncSnapshot => ({
  loaded: false,
  enabled: false,
  syncNotes: true,
  busy: false,
  error: null,
  lastSyncedAt: null,
  lists: [],
  mappings: [],
  projects: [],
});
export const appleRemindersSyncAtom = atom<AppleRemindersSyncSnapshot>(initialAppleRemindersSnapshot());
export const appleRemindersActionsAtom = atom<AppleRemindersActions | null>(null);
