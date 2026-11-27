import { IconCheck, IconRefresh, IconWarningOctogonFill } from "@pierre/icons";
import { useAtomValue, useSetAtom } from "jotai";
import { appleRemindersSyncAtom } from "@renderer/store/appleRemindersStore";
import { integrationsSettingsOpenRequestAtom } from "@renderer/store/appSessionStore";
import { getWorkspacePath } from "@renderer/config";

export const RemindersSyncStatus = () => {
  const sync = useAtomValue(appleRemindersSyncAtom);
  const openSettings = useSetAtom(integrationsSettingsOpenRequestAtom);
  if (
    !sync.loaded ||
    (sync.workspacePath &&
      typeof window.config?.getMainDirectoryPathSync === "function" &&
      sync.workspacePath !== getWorkspacePath()) ||
    window.config?.isMacOS === false ||
    !(
      sync.enabled ||
      sync.busy ||
      sync.sourceId ||
      sync.lists.length ||
      sync.mappings.length ||
      sync.error ||
      sync.pendingCreate ||
      sync.pendingContainerDeletion
    )
  )
    return null;

  const attention = Boolean(sync.error || sync.pendingCreate || sync.pendingContainerDeletion);
  const label = attention
    ? "Reminders need attention"
    : sync.busy
      ? "Syncing reminders…"
      : !sync.enabled
        ? "Reminders paused"
        : sync.lastSyncedAt
          ? "Reminders synced"
          : "Reminders waiting";
  const detail =
    sync.error ??
    (sync.pendingContainerDeletion
      ? "A project/list deletion needs review or recovery."
      : sync.pendingCreate
        ? "An interrupted reminder creation needs review."
        : sync.lastSyncedAt
          ? `Last synced ${new Date(sync.lastSyncedAt).toLocaleString()}.`
          : "Waiting for the next sync.");
  const Icon = attention
    ? IconWarningOctogonFill
    : sync.enabled && sync.lastSyncedAt && !sync.busy
      ? IconCheck
      : IconRefresh;
  return (
    <span>
      <button
        type="button"
        className="app-status-reminders"
        data-attention={attention || undefined}
        data-syncing={(!attention && sync.busy) || undefined}
        aria-label={`${label} Open Reminders settings`}
        title={`${label} · ${detail} Open Settings → Integrations → Apple Reminders.`}
        onClick={() => openSettings((request) => request + 1)}
      >
        <Icon size={12} aria-hidden="true" />
        <span className="app-status-reminders-label">Reminders</span>
      </button>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {label}
      </span>
    </span>
  );
};
