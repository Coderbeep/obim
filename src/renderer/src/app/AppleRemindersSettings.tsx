import { Alert, AlertDescription } from "@renderer/shared/ui/alert";
import { IconFileText, IconListCheck } from "@pierre/icons";
import { useAtomValue } from "jotai";
import { useEffect, useRef, useState } from "react";

import { appleRemindersActionsAtom, appleRemindersSyncAtom } from "@renderer/features/reminders/useAppleRemindersSync";
import { Button } from "@renderer/shared/ui/button";
import { SettingsDropdownButton } from "./SettingsDropdownButton";
import { SettingsRow } from "./SettingsPrimitives";
import { Input } from "@renderer/shared/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { Switch } from "@renderer/shared/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@renderer/shared/ui/dialog";
import { Field, FieldLabel } from "@renderer/shared/ui/field";
import { taskBoardProjectNameKey } from "@renderer/shared/taskBoard";
import { getWorkspacePath } from "@renderer/config";
import { basename } from "@shared/pathUtils";
import type { RemindersAccountOwnership } from "@shared/reminders-ownership";

export const AppleRemindersSettings = () => {
  const sync = useAtomValue(appleRemindersSyncAtom);
  const actions = useAtomValue(appleRemindersActionsAtom);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [retryOpen, setRetryOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [createListOpen, setCreateListOpen] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const dialogOpenerRef = useRef<HTMLElement | null>(null);
  const dialogFocus = {
    onOpenAutoFocus: () => {
      dialogOpenerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      const opener = dialogOpenerRef.current;
      if (opener?.isConnected && !opener.matches(":disabled")) opener.focus();
      else sectionRef.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
    },
  };
  const [newListTitle, setNewListTitle] = useState(window.config?.isDevelopment === true ? "Obim Development" : "Obim");
  const [ownership, setOwnership] = useState<RemindersAccountOwnership>();
  const [ownershipError, setOwnershipError] = useState<string | null>(null);
  const workspacePath =
    sync.workspacePath ?? (typeof window.config?.getMainDirectoryPathSync === "function" ? getWorkspacePath() : "");
  const busy = sync.busy || pending || !sync.loaded || !actions;
  const error = actionError ?? sync.error ?? ownershipError;
  const anyDialogOpen = setupOpen || createListOpen || deleteOpen || retryOpen;
  const dialogError = actionError ? (
    <Alert variant="destructive">
      <AlertDescription>{actionError}</AlertDescription>
    </Alert>
  ) : null;
  const sectionMode = sync.mode === "sections";
  const legacyBlocked = sync.legacyDevelopmentBlocked === true;
  const accountLists = sectionMode
    ? (sync.availableLists ?? (sync.rootList ? [sync.rootList] : sync.lists))
    : sync.lists;
  const accounts = [...new Map(accountLists.map((list) => [list.sourceId, list.sourceTitle])).entries()];
  const rootListTitle = sync.rootList?.title ?? (sync.listId ? "Selected Reminders list" : "Choose a list");
  const remoteContainer = sectionMode ? "section" : "list";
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
    sync.listId ||
    sync.sourceId ||
    ownerPath ||
    sync.enabled ||
    sync.mappings.length ||
    pendingCreate ||
    pendingDeletion,
  );
  const workspaceName = basename(ownerPath || workspacePath) || "Choose a workspace";
  const repairs = sync.mappings.filter((mapping) => {
    if (legacyBlocked) return false;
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
        : legacyBlocked
          ? "Paused in development"
          : needsAttention
            ? "Needs attention"
            : ownedElsewhere
              ? "Sync belongs to another workspace"
              : sectionMode && !sync.listId && accounts.length > 0
                ? "Choose a list to finish connecting"
                : !accounts.length
                  ? "Reconnect to check this account"
                  : !sync.enabled
                    ? ownerPath
                      ? "Paused"
                      : "Ready to sync"
                    : lastSynced
                      ? `Synced at ${lastSynced.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                      : "Waiting for changes";
  const showConnectionDetails = sync.enabled || needsAttention || ownedElsewhere || legacyBlocked || !accounts.length;
  const showStatus = showConnectionDetails || busy || !accounts.length || (sectionMode && !sync.listId);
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
    const readOwnership = sectionMode
      ? sync.listId && typeof window.api?.getRemindersListOwnership === "function"
        ? () => window.api.getRemindersListOwnership(workspacePath, sourceId, sync.listId!)
        : undefined
      : typeof window.api?.getRemindersAccountOwnership === "function"
        ? () => window.api.getRemindersAccountOwnership(workspacePath, sourceId)
        : undefined;
    if (sourceId && workspacePath && readOwnership) {
      void readOwnership()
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
  }, [sourceId, workspacePath, sync.enabled, sync.listId, sectionMode]);

  return (
    <section
      className="settings-integration apple-reminders-settings"
      ref={sectionRef}
      aria-labelledby="apple-reminders-heading"
      aria-busy={busy}
    >
      <div className="apple-reminders-panel">
        <SettingsRow
          icon={IconListCheck}
          label={<h4 id="apple-reminders-heading">Apple Reminders</h4>}
          description={<span id="apple-reminders-description">Sync tasks in both directions while Obim is open.</span>}
        >
          {!connected ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => actions && void run(actions.connect)}
            >
              {pending ? "Connecting…" : !sync.loaded ? "Checking connection…" : "Connect Reminders"}
            </Button>
          ) : (
            <Switch
              density="compact"
              aria-label="Apple Reminders sync"
              aria-describedby="apple-reminders-description"
              aria-checked={sync.enabled}
              disabled={
                busy ||
                legacyBlocked ||
                (!sync.enabled && (!selectedAccount || ownedElsewhere || (sectionMode && !sync.listId)))
              }
              onClick={() => actions && void run(() => actions.setEnabled(!sync.enabled))}
            />
          )}
        </SettingsRow>
        {connected ? (
          <>
            {showConnectionDetails && !legacyBlocked ? (
              <div className="apple-reminders-identity">
                <span aria-label={`Reminders account: ${sourceName}`}>{sourceName}</span>
                {sectionMode && sync.listId ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span aria-label={`Reminders list: ${rootListTitle}`}>{rootListTitle}</span>
                  </>
                ) : null}
                <span aria-hidden="true">·</span>
                <span
                  title={ownerPath || workspacePath}
                  aria-label={`${ownerPath ? "Owning workspace" : "Workspace to connect"}: ${workspaceName}`}
                >
                  {workspaceName}
                </span>
              </div>
            ) : null}
            {(legacyBlocked && !pendingCreate && !pendingDeletion) || (sectionMode && !sync.listId) ? (
              <p className="apple-reminders-description">
                {legacyBlocked
                  ? "Manage this connection in the installed app, or set up a separate development list in Connection details."
                  : sectionMode
                    ? "Projects pair with sections in this list. Task fields and tags sync while Obim is open on this Mac."
                    : "Projects and lists pair automatically while Obim is open on this Mac."}
              </p>
            ) : null}
            {sync.enabled && !legacyBlocked && !ownedElsewhere ? (
              <SettingsRow
                icon={IconFileText}
                label={<strong id="apple-reminders-notes-label">Sync notes</strong>}
                description={
                  <span id="apple-reminders-notes-description">
                    {sync.pendingCreate || pendingDeletion
                      ? "Finish the pending Reminders operation before changing note syncing."
                      : sync.syncNotes === false
                        ? "Obim task bodies and Apple Reminders notes stay separate. Existing text is kept in both apps."
                        : "Sync task bodies with Apple Reminders notes. Turn off to keep notes separate in each app."}
                  </span>
                }
              >
                <Switch
                  density="compact"
                  aria-labelledby="apple-reminders-notes-label"
                  aria-describedby="apple-reminders-notes-description"
                  aria-checked={sync.syncNotes !== false}
                  disabled={busy || ownedElsewhere || Boolean(sync.pendingCreate || pendingDeletion)}
                  onClick={() => actions && void run(() => actions.setSyncNotes(sync.syncNotes === false))}
                />
              </SettingsRow>
            ) : null}
            {sectionMode && !sync.enabled && !sync.listId && accounts.length > 0 ? (
              <div className="apple-reminders-account-setting">
                <span>Reminders list</span>
                <div className="apple-reminders-list-setup">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild disabled={busy}>
                      <SettingsDropdownButton type="button" aria-label="Reminders list" disabled={busy}>
                        {rootListTitle}
                      </SettingsDropdownButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="settings-dropdown-menu">
                      <DropdownMenuRadioGroup
                        value={sync.listId ?? ""}
                        onValueChange={(value) => actions?.selectList && void run(() => actions.selectList!(value))}
                      >
                        {accountLists.map((list) => (
                          <DropdownMenuRadioItem key={list.id} value={list.id} disabled={list.writable === false}>
                            {list.title} · {list.sourceTitle}
                            {list.writable === false ? " (read-only)" : ""}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy || !sourceId || !actions?.createList}
                    onClick={() => setCreateListOpen(true)}
                  >
                    Create a new list…
                  </Button>
                </div>
              </div>
            ) : null}
            {showStatus ? (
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
                {!accounts.length && !legacyBlocked ? (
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
            ) : null}
            {ownedElsewhere && !legacyBlocked ? (
              <p className="apple-reminders-description">
                Open {workspaceName} to manage sync. Its Apple {sectionMode ? "list stays" : "lists stay"} unchanged
                here.
              </p>
            ) : null}
            {!sync.enabled && !legacyBlocked && (canChooseAccount || ownsAccount) ? (
              <details className="apple-reminders-connection-settings" open={missingAccount || undefined}>
                <summary>Connection settings</summary>
                {missingAccount ? <p>Choose an available account to resume sync.</p> : null}
                {canChooseAccount ? (
                  <div className="apple-reminders-account-setting">
                    <span>Reminders account</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild disabled={busy}>
                        <SettingsDropdownButton type="button" aria-label="Reminders account" disabled={busy}>
                          {sourceName}
                        </SettingsDropdownButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="settings-dropdown-menu">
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
                <p>
                  {sectionMode
                    ? "Switching workspaces leaves this selected list and its sections unchanged."
                    : "Switching workspaces leaves this account and its Apple lists unchanged."}
                </p>
                {ownsAccount ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || Boolean(sync.pendingCreate || pendingDeletion)}
                    title="Lists and tasks remain unchanged."
                    onClick={() =>
                      void run(async () => {
                        if (sectionMode && sync.listId)
                          await window.api.releaseRemindersList(workspacePath, sourceId, sync.listId);
                        else await window.api.releaseRemindersAccount(workspacePath, sourceId);
                        setOwnership({});
                      })
                    }
                  >
                    Disconnect workspace
                  </Button>
                ) : null}
              </details>
            ) : null}
            {sync.mode === "legacy" && actions?.startSections ? (
              <details className="apple-reminders-connection-settings">
                <summary>{legacyBlocked ? "Connection details" : "Project-list connection"}</summary>
                <p>
                  This existing connection uses one Apple list per project. A section connection uses a separate
                  selected list; existing Apple lists are kept.
                </p>
                {legacyBlocked ? (
                  <p>The installed app’s connection is unchanged. Use a separate development list.</p>
                ) : sync.enabled ? (
                  <p>Pause sync before setting up a section connection.</p>
                ) : null}
                {legacyBlocked && (sync.pendingCreate || pendingDeletion) ? (
                  <p>Finish the saved recovery operation in the installed app before setting up sections.</p>
                ) : null}
                {!sync.pendingCreate && !pendingDeletion ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy || sync.enabled}
                    onClick={() => setSetupOpen(true)}
                  >
                    Use one list with sections…
                  </Button>
                ) : null}
              </details>
            ) : null}
          </>
        ) : null}
        <Dialog open={setupOpen} onOpenChange={setSetupOpen}>
          <DialogContent {...dialogFocus}>
            <DialogHeader>
              <DialogTitle>Set up project sections?</DialogTitle>
              <DialogDescription>
                Choose a separate Reminders list for this workspace. Existing Apple lists and their reminders will be
                kept. Sync starts only after you choose a list and turn it on.
              </DialogDescription>
            </DialogHeader>
            {dialogError}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSetupOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy || sync.enabled || !actions?.startSections}
                onClick={() =>
                  actions?.startSections &&
                  void run(async () => {
                    await actions.startSections!();
                    setSetupOpen(false);
                  })
                }
              >
                Set up sections
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <Dialog open={createListOpen} onOpenChange={setCreateListOpen}>
          <DialogContent {...dialogFocus}>
            <DialogHeader>
              <DialogTitle>Create a Reminders list</DialogTitle>
              <DialogDescription>
                The list will be created in {sourceName}. Your projects will use sections inside it when you enable
                sync.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="reminders-new-list-name">List name</FieldLabel>
              <Input
                id="reminders-new-list-name"
                value={newListTitle}
                onChange={(event) => setNewListTitle(event.target.value)}
              />
            </Field>
            {dialogError}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateListOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={busy || !newListTitle.trim() || !actions?.createList}
                onClick={() =>
                  actions?.createList &&
                  void run(async () => {
                    await actions.createList!(newListTitle.trim());
                    setCreateListOpen(false);
                  })
                }
              >
                Create list
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {error && !(anyDialogOpen && actionError) ? (
          <div className="settings-message">
            <Alert variant="destructive" className="my-3">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
            {connected &&
            accounts.length > 0 &&
            !pendingCreate &&
            !pendingDeletion &&
            !ownedElsewhere &&
            !legacyBlocked ? (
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
                        : `Choose its existing ${remoteContainer} to reconnect.`}
                    </span>
                  </div>
                  {projectExists ? (
                    <div className="settings-row-control apple-reminders-project-control">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild disabled={repairDisabled}>
                          <SettingsDropdownButton
                            type="button"
                            className="apple-reminders-list-picker"
                            aria-label={`Reconnect ${name}`}
                            disabled={repairDisabled}
                          >
                            {selected
                              ? `${selected.title} · ${selected.sourceTitle}`
                              : `Choose existing ${remoteContainer}`}
                          </SettingsDropdownButton>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="settings-dropdown-menu">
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
                  ? `The Obim project “${pendingDeletion.project}” is missing. Check whether it was deleted before removing its Apple ${remoteContainer} and reminders.`
                  : `The Apple ${remoteContainer} for “${pendingDeletion.project}” is missing. Check whether it was deleted rather than temporarily unavailable before removing its Obim project and task notes.`}
            </p>
            {legacyBlocked ? (
              <p>Review this saved deletion in the installed app.</p>
            ) : !sync.enabled ? (
              <p>Turn on sync to review or resume this deletion.</p>
            ) : null}
            {!legacyBlocked ? (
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
                    : `Confirm ${remoteContainer} deletion…`}
              </Button>
            ) : null}
          </div>
        ) : null}
        <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <DialogContent {...dialogFocus}>
            <DialogHeader>
              <DialogTitle>
                {pendingDeletion?.direction === "to-apple"
                  ? `Remove the matching Apple ${remoteContainer}?`
                  : "Remove the matching Obim project?"}
              </DialogTitle>
              <DialogDescription>
                {pendingDeletion?.direction === "to-apple"
                  ? `Confirm that you deleted “${pendingDeletion.project}” in Obim. Its Apple ${remoteContainer} and its reminders will be removed. Newer Reminders edits stop deletion for review.`
                  : `Confirm that you deleted “${pendingDeletion?.expectedTitle}” in Apple Reminders. Tasks moved to other synced ${sectionMode ? "sections" : "lists"} keep their notes in their destination projects. This Obim project will be removed and its remaining task notes moved to Trash. Newer or unsaved edits stop deletion for review.`}
              </DialogDescription>
            </DialogHeader>
            {dialogError}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>
                Keep waiting
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={
                  busy || !sync.enabled || !pendingDeletion || !actions?.confirmRemoteDeletion || ownedElsewhere
                }
                onClick={() =>
                  actions?.confirmRemoteDeletion &&
                  pendingDeletion &&
                  void run(async () => {
                    await actions.confirmRemoteDeletion!(pendingDeletion.project);
                    setDeleteOpen(false);
                  })
                }
              >
                {pendingDeletion?.direction === "to-apple" ? `Delete Apple ${remoteContainer}` : "Remove Obim project"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        {pendingCreate ? (
          <div className="settings-message" role="group" aria-label="Unfinished reminder creation">
            <p>
              {legacyBlocked
                ? `Creation of “${pendingCreate.fields.title}” was interrupted. Review it in the installed app.`
                : `Creation of “${pendingCreate.fields.title}” was interrupted. Choose the reminder it created, or confirm another attempt.`}
            </p>
            {!legacyBlocked ? (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild disabled={busy || legacyBlocked}>
                    <SettingsDropdownButton
                      type="button"
                      disabled={busy || legacyBlocked}
                      aria-label="Link reminder from interrupted creation"
                    >
                      Choose existing reminder
                    </SettingsDropdownButton>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="settings-dropdown-menu">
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
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy || legacyBlocked}
                  onClick={() => setRetryOpen(true)}
                >
                  Retry creation…
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
        <Dialog open={retryOpen} onOpenChange={setRetryOpen}>
          <DialogContent {...dialogFocus}>
            <DialogHeader>
              <DialogTitle>Retry reminder creation?</DialogTitle>
              <DialogDescription>
                The previous attempt may already have created “{pendingCreate?.fields.title}”. Check its Reminders list
                first. Retrying can create a duplicate.
              </DialogDescription>
            </DialogHeader>
            {dialogError}
            <DialogFooter>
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
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </section>
  );
};
