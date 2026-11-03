import { IconChevron } from "@pierre/icons";
import { useAtomValue } from "jotai";
import { useEffect, useState } from "react";

import { appleRemindersActionsAtom, appleRemindersSyncAtom } from "@renderer/features/reminders/useAppleRemindersSync";
import { Button } from "@renderer/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { Switch } from "@renderer/shared/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@renderer/shared/ui/dialog";
import { taskBoardProjectNameKey } from "@renderer/shared/taskBoard";
import { getWorkspacePath } from "@renderer/config";
import { basename } from "@shared/pathUtils";
import type { RemindersAccountOwnership } from "@shared/reminders-ownership";

import "./AppleRemindersSettings.css";

export const AppleRemindersSettings = () => {
  const sync = useAtomValue(appleRemindersSyncAtom);
  const actions = useAtomValue(appleRemindersActionsAtom);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retryOpen, setRetryOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [ownership, setOwnership] = useState<RemindersAccountOwnership>();
  const [ownershipError, setOwnershipError] = useState<string | null>(null);
  const workspacePath =
    sync.workspacePath ?? (typeof window.config?.getMainDirectoryPathSync === "function" ? getWorkspacePath() : "");
  const busy = sync.busy || pending || !sync.loaded || !actions;
  const error = actionError ?? sync.error ?? ownershipError;
  const accounts = [...new Map(sync.lists.map((list) => [list.sourceId, list.sourceTitle])).entries()];
  const sourceId = sync.sourceId ?? sync.defaultSourceId ?? "";
  const selectedAccount = accounts.find(([id]) => id === sourceId);
  const sourceName = selectedAccount?.[1] ?? (accounts.length ? "Choose an account" : "Reminders account");
  const missingAccount = accounts.length > 0 && !selectedAccount;
  const canChooseAccount = accounts.length > 1 || missingAccount;
  const pendingCreate = sync.pendingCreate?.direction === "to-apple" ? sync.pendingCreate : undefined;
  const pendingDeletion = sync.pendingContainerDeletion;
  const ownerPath = ownership ? ownership.ownerWorkspacePath : sync.ownerWorkspacePath;
  const ownedElsewhere = Boolean(ownerPath && ownerPath !== workspacePath);
  const ownsAccount = Boolean(ownerPath && ownerPath === workspacePath);
  const connected = Boolean(
    accounts.length ||
    sync.sourceId ||
    ownerPath ||
    sync.enabled ||
    sync.mappings.length ||
    pendingCreate ||
    pendingDeletion,
  );
  const workspaceName = basename(ownerPath || workspacePath) || "Choose a workspace";
  const repairs = sync.mappings.filter((mapping) => {
    if (mapping.deleted || pendingDeletion?.confirmed || pendingCreate) return false;
    const list = sync.lists.find((item) => item.id === mapping.calendarId);
    return (
      mapping.detached ||
      !sync.projects.some(
        (project) => taskBoardProjectNameKey(project.name) === taskBoardProjectNameKey(mapping.project),
      ) ||
      (sync.lists.length > 0 && !list) ||
      list?.writable === false ||
      Boolean(list && sourceId && list.sourceId !== sourceId)
    );
  });
  const needsAttention = Boolean(error || pendingCreate || pendingDeletion || repairs.length || missingAccount);
  const lastSynced = sync.lastSyncedAt ? new Date(sync.lastSyncedAt) : null;
  const status =
    !sync.loaded || !actions
      ? "Checking connection…"
      : sync.busy || pending
        ? "Syncing…"
        : needsAttention
          ? "Needs attention"
          : ownedElsewhere
            ? "Sync belongs to another workspace"
            : !accounts.length
              ? "Reconnect to check this account"
              : !sync.enabled
                ? ownerPath
                  ? "Paused"
                  : "Ready to sync"
                : lastSynced
                  ? `Synced at ${lastSynced.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : "Waiting for changes";
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    setActionError(null);
    try {
      await action();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Could not update Reminders. Try again.");
    } finally {
      setPending(false);
    }
  };
  useEffect(() => {
    let active = true;
    setOwnership(undefined);
    setOwnershipError(null);
    if (sourceId && workspacePath && typeof window.api?.getRemindersAccountOwnership === "function") {
      void window.api
        .getRemindersAccountOwnership(workspacePath, sourceId)
        .then((result) => {
          if (active) setOwnership(result);
        })
        .catch((cause) => {
          if (active)
            setOwnershipError(cause instanceof Error ? cause.message : "Workspace ownership could not be checked.");
        });
    }
    return () => {
      active = false;
    };
  }, [sourceId, workspacePath, sync.enabled]);

  return (
    <section
      className="settings-group apple-reminders-settings"
      aria-labelledby="apple-reminders-heading"
      aria-busy={busy}
    >
      <h3 id="apple-reminders-heading">Apple Reminders</h3>
      <div className="apple-reminders-panel">
        {!connected ? (
          <div className="apple-reminders-connect">
            <p>Keep your projects and tasks in sync, both ways.</p>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => actions && void run(actions.connect)}
            >
              {pending ? "Connecting…" : !sync.loaded ? "Checking connection…" : "Connect Reminders"}
            </Button>
          </div>
        ) : (
          <>
            <div className="apple-reminders-summary">
              <div className="apple-reminders-summary-copy">
                <strong>Two-way sync</strong>
                <div className="apple-reminders-identity">
                  <span aria-label={`Reminders account: ${sourceName}`}>{sourceName}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    title={ownerPath || workspacePath}
                    aria-label={`${ownerPath ? "Owning workspace" : "Workspace to connect"}: ${workspaceName}`}
                  >
                    {workspaceName}
                  </span>
                </div>
              </div>
              <Switch
                aria-label="Apple Reminders sync"
                aria-describedby="apple-reminders-description"
                aria-checked={sync.enabled}
                disabled={busy || (!sync.enabled && (!selectedAccount || ownedElsewhere))}
                onClick={() => actions && void run(() => actions.setEnabled(!sync.enabled))}
              />
            </div>
            <p className="apple-reminders-description" id="apple-reminders-description">
              Projects and lists pair automatically while Obim is open on this Mac.
            </p>
            <div className="apple-reminders-status-row">
              <span
                className="apple-reminders-status"
                role="status"
                aria-live="polite"
                data-attention={needsAttention || undefined}
                data-active={
                  (sync.enabled &&
                    accounts.length > 0 &&
                    Boolean(lastSynced) &&
                    !busy &&
                    !needsAttention &&
                    !ownedElsewhere) ||
                  undefined
                }
                title={lastSynced ? `Last synced ${lastSynced.toLocaleString()}.` : undefined}
              >
                <span className="apple-reminders-status-dot" aria-hidden="true" />
                {status}
              </span>
              {!accounts.length ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => actions && void run(actions.connect)}
                >
                  Reconnect
                </Button>
              ) : null}
            </div>
            {ownedElsewhere ? (
              <p className="apple-reminders-description">
                Open {workspaceName} to manage sync. Its Apple lists stay unchanged here.
              </p>
            ) : null}
            {!sync.enabled && (canChooseAccount || ownsAccount) ? (
              <details className="apple-reminders-connection-settings" open={missingAccount || undefined}>
                <summary>Connection settings</summary>
                {missingAccount ? <p>Choose an available account to resume sync.</p> : null}
                {canChooseAccount ? (
                  <div className="apple-reminders-account-setting">
                    <span>Reminders account</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild disabled={busy}>
                        <Button type="button" variant="outline" aria-label="Reminders account" disabled={busy}>
                          {sourceName}
                          <IconChevron size={12} aria-hidden="true" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuRadioGroup
                          value={sourceId}
                          onValueChange={(value) => actions && void run(() => actions.setSource(value))}
                        >
                          {accounts.map(([id, name]) => (
                            <DropdownMenuRadioItem key={id} value={id}>
                              {name}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                ) : null}
                <p>Switching workspaces leaves this account and its Apple lists unchanged.</p>
                {ownsAccount ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || Boolean(sync.pendingCreate || pendingDeletion)}
                    title="Lists and tasks remain unchanged."
                    onClick={() =>
                      void run(async () => {
                        await window.api.releaseRemindersAccount(workspacePath, sourceId);
                        setOwnership({});
                      })
                    }
                  >
                    Disconnect workspace
                  </Button>
                ) : null}
              </details>
            ) : null}
          </>
        )}
        {error ? (
          <div className="settings-message">
            <p className="settings-message-error" role="alert">
              {error}
            </p>
            {connected && accounts.length > 0 && !pendingCreate && !pendingDeletion && !ownedElsewhere ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => actions && void run(sync.enabled ? actions.syncNow : actions.connect)}
              >
                {sync.enabled ? "Try again" : "Refresh connection"}
              </Button>
            ) : null}
          </div>
        ) : null}
        {repairs.length ? (
          <div className="settings-message" role="group" aria-label="Project connection recovery">
            <p>These connections need review. Other projects continue pairing automatically.</p>
            {repairs.map((mapping) => {
              const name = mapping.project;
              const selected = sync.lists.find((list) => list.id === mapping.calendarId);
              const projectExists = sync.projects.some(
                (project) => taskBoardProjectNameKey(project.name) === taskBoardProjectNameKey(name),
              );
              const repairDisabled = busy || ownedElsewhere || !sourceId;
              return (
                <div className="settings-row" key={name}>
                  <div className="settings-row-copy">
                    <strong>{name}</strong>
                    <span>
                      {!projectExists
                        ? "Restore this project in Obim before reconnecting."
                        : "Choose its existing list to reconnect."}
                    </span>
                  </div>
                  {projectExists ? (
                    <div className="settings-row-control apple-reminders-project-control">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild disabled={repairDisabled}>
                          <Button
                            type="button"
                            variant="outline"
                            className="apple-reminders-list-picker"
                            aria-label={`Reconnect ${name}`}
                            disabled={repairDisabled}
                          >
                            <span>
                              {selected ? `${selected.title} · ${selected.sourceTitle}` : "Choose existing list"}
                            </span>
                            <IconChevron size={12} aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuRadioGroup
                            value=""
                            onValueChange={(value) => actions && void run(() => actions.setMapping(name, value))}
                          >
                            {sync.lists
                              .filter((list) => list.sourceId === sourceId)
                              .map((list) => {
                                const linkedProject = sync.mappings.find(
                                  (entry) =>
                                    !entry.detached &&
                                    !entry.deleted &&
                                    entry.calendarId === list.id &&
                                    taskBoardProjectNameKey(entry.project) !== taskBoardProjectNameKey(name),
                                )?.project;
                                return (
                                  <DropdownMenuRadioItem
                                    key={list.id}
                                    value={list.id}
                                    disabled={Boolean(linkedProject) || list.writable === false}
                                  >
                                    {list.title} · {list.sourceTitle}
                                    {linkedProject ? ` (linked to ${linkedProject})` : ""}
                                    {list.writable === false ? " (read-only)" : ""}
                                  </DropdownMenuRadioItem>
                                );
                              })}
                          </DropdownMenuRadioGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      {mapping.detached && selected && selected.writable !== false && selected.sourceId === sourceId ? (
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={repairDisabled}
                          onClick={() => actions && void run(() => actions.setMapping(name, mapping.calendarId))}
                        >
                          Resume pair
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
        {pendingDeletion ? (
          <div className="settings-message" role="group" aria-label="Project deletion recovery">
            <p>
              {pendingDeletion.confirmed
                ? `Deletion of “${pendingDeletion.project}” was interrupted. Resume its saved plan to continue.`
                : pendingDeletion.direction === "to-apple"
                  ? `The Obim project “${pendingDeletion.project}” is missing. Check whether it was deleted before removing its Apple list and reminders.`
                  : `The Apple list for “${pendingDeletion.project}” is missing. Check whether it was deleted rather than temporarily unavailable before removing its Obim project and task notes.`}
            </p>
            {!sync.enabled ? <p>Turn on sync to review or resume this deletion.</p> : null}
            <Button
              type="button"
              variant="outline"
              disabled={busy || ownedElsewhere || !sync.enabled}
              onClick={() => (pendingDeletion.confirmed ? actions && void run(actions.syncNow) : setDeleteOpen(true))}
            >
              {pendingDeletion.confirmed
                ? "Resume deletion"
                : pendingDeletion.direction === "to-apple"
                  ? "Confirm project deletion…"
                  : "Confirm list deletion…"}
            </Button>
          </div>
        ) : null}
        <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {pendingDeletion?.direction === "to-apple"
                  ? "Remove the matching Apple list?"
                  : "Remove the matching Obim project?"}
              </DialogTitle>
            </DialogHeader>
            <p>
              {pendingDeletion?.direction === "to-apple"
                ? `Confirm that you deleted “${pendingDeletion.project}” in Obim. Its Apple list and its reminders will be removed. Newer Reminders edits stop deletion for review.`
                : `Confirm that you deleted “${pendingDeletion?.expectedTitle}” in Apple Reminders. Its Obim project will be removed and its task notes moved to Trash. Newer or unsaved edits stop deletion for review.`}
            </p>
            <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>
              Keep waiting
            </Button>
            <Button
              type="button"
              disabled={busy || !sync.enabled || !pendingDeletion || !actions?.confirmRemoteDeletion || ownedElsewhere}
              onClick={() =>
                actions?.confirmRemoteDeletion &&
                pendingDeletion &&
                void run(async () => {
                  await actions.confirmRemoteDeletion!(pendingDeletion.project);
                  setDeleteOpen(false);
                })
              }
            >
              {pendingDeletion?.direction === "to-apple" ? "Delete Apple list" : "Remove Obim project"}
            </Button>
          </DialogContent>
        </Dialog>
        {pendingCreate ? (
          <div className="settings-message" role="group" aria-label="Unfinished reminder creation">
            <p>
              Creation of “{pendingCreate.fields.title}” was interrupted. Choose the reminder it created, or confirm
              another attempt.
            </p>
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={busy}>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  aria-label="Link reminder from interrupted creation"
                >
                  Choose existing reminder
                  <IconChevron size={12} aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup
                  value=""
                  onValueChange={(id) => actions && void run(() => actions.resolvePending(id))}
                >
                  {(sync.pendingReminders ?? []).map((reminder) => (
                    <DropdownMenuRadioItem key={reminder.id} value={reminder.id}>
                      {reminder.title}
                      {reminder.createdAt ? ` · ${new Date(reminder.createdAt).toLocaleString()}` : ""}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setRetryOpen(true)}>
              Retry creation…
            </Button>
          </div>
        ) : null}
        <Dialog open={retryOpen} onOpenChange={setRetryOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Retry reminder creation?</DialogTitle>
            </DialogHeader>
            <p>
              The previous attempt may already have created “{pendingCreate?.fields.title}”. Check its Reminders list
              first. Retrying can create a duplicate.
            </p>
            <Button type="button" variant="outline" onClick={() => setRetryOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                actions &&
                void run(async () => {
                  await actions.resolvePending(null);
                  setRetryOpen(false);
                })
              }
            >
              Retry creation
            </Button>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
};
