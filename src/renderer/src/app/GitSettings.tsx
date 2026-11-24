import { Alert, AlertDescription } from "@renderer/shared/ui/alert";
import { Switch } from "@renderer/shared/ui/switch";
import { GitSyncOutcomeStatus } from "@renderer/features/git/GitSyncOutcomeStatus";
import { workspaceMutationApi } from "@renderer/features/files/workspaceMutationApi";
import { IconChevron, IconClockArrow, IconFilter, IconFolder, IconLink, IconRefresh } from "@pierre/icons";
import { useCallback, useEffect, useRef, useState } from "react";

import { cn } from "@renderer/shared/classNames";
import { Textarea } from "@renderer/shared/ui/textarea";
import { Button } from "@renderer/shared/ui/button";
import { Input } from "@renderer/shared/ui/input";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@renderer/shared/ui/field";
import { RadioGroup, RadioGroupItem } from "@renderer/shared/ui/radio-group";
import type { GitFileStatusSnapshot, GitReadyRemoteSyncStatus, GitRemoteConfiguration } from "@shared/git";
import type { GitAutoSyncConflictResolution } from "@shared/config";

import { SettingsGroup, SettingsPage, SettingsRow } from "./SettingsPrimitives";

const statusDescription = (snapshot: GitFileStatusSnapshot | null) => {
  if (!snapshot) return "Checking…";
  if (snapshot.status === "not-repository") return "Off";
  if (snapshot.status === "unavailable") return snapshot.error;
  return snapshot.repositoryScope === "workspace" ? "On for this workspace" : "On in a parent folder";
};

const connectedRemoteMessage = (sync: GitReadyRemoteSyncStatus): { kind: "error" | "success"; text: string } => {
  if (sync.state === "branch-missing") {
    return {
      kind: "error",
      text: `Remote connected, but it has no ${sync.branch} branch. Obim will not choose another branch automatically.`,
    };
  }
  if (sync.state === "diverged") {
    return {
      kind: "error",
      text: "Remote connected. Local and remote history differ; resolve them in Version History.",
    };
  }
  return { kind: "success", text: "Remote connected." };
};

export const GitSettings = () => {
  const [snapshot, setSnapshot] = useState<GitFileStatusSnapshot | null>(null);
  const [remoteConfiguration, setRemoteConfiguration] = useState<GitRemoteConfiguration | null>(null);
  const [remoteUrl, setRemoteUrl] = useState("");
  const [remoteDirty, setRemoteDirty] = useState(false);
  const [busyAction, setBusyAction] = useState<"auto-sync" | "ignore" | "initialize" | "refresh" | "remote" | null>(
    null,
  );
  const [repositoryMessage, setRepositoryMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [remoteMessage, setRemoteMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [ignorePatterns, setIgnorePatterns] = useState("");
  const [savedIgnorePatterns, setSavedIgnorePatterns] = useState("");
  const [ignoreMessage, setIgnoreMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(false);
  const [autoSyncInterval, setAutoSyncInterval] = useState(15);
  const [autoSyncResolution, setAutoSyncResolution] = useState<GitAutoSyncConflictResolution>("keep-local");
  const [savedAutoSync, setSavedAutoSync] = useState<Awaited<
    ReturnType<Window["api"]["getGitAutoSyncSettings"]>
  > | null>(null);
  const [autoSyncMessage, setAutoSyncMessage] = useState<{ kind: "error" | "success"; text: string } | null>(null);
  const autoSyncDirty =
    savedAutoSync !== null &&
    (savedAutoSync.intervalMinutes !== (autoSyncEnabled ? autoSyncInterval : 0) ||
      savedAutoSync.conflictResolution !== autoSyncResolution);
  const refreshPromiseRef = useRef<Promise<void> | null>(null);
  const refreshPendingRef = useRef(false);
  const forceRefreshPendingRef = useRef(false);
  const remoteDirtyRef = useRef(false);

  const applyRemoteConfiguration = useCallback((configuration: GitRemoteConfiguration, resetDraft = false) => {
    setRemoteConfiguration(configuration);
    if (resetDraft || !remoteDirtyRef.current) {
      setRemoteUrl(configuration.status === "ready" ? (configuration.remote?.fetchUrl ?? "") : "");
      remoteDirtyRef.current = false;
      setRemoteDirty(false);
    }
  }, []);

  const refreshRemote = useCallback(
    async (resetDraft = false) => {
      try {
        applyRemoteConfiguration(await window.api.getGitRemoteConfiguration(), resetDraft);
      } catch (error) {
        console.error("Unable to refresh Git remote configuration:", error);
        applyRemoteConfiguration(
          { status: "unavailable", error: "Git remote configuration is unavailable." },
          resetDraft,
        );
      }
    },
    [applyRemoteConfiguration],
  );

  const refresh = useCallback(
    (forceRefresh = false) => {
      if (refreshPromiseRef.current) {
        refreshPendingRef.current = true;
        forceRefreshPendingRef.current ||= forceRefresh;
        return refreshPromiseRef.current;
      }

      const request = (async () => {
        try {
          setSnapshot(await window.api.getGitFileStatus(forceRefresh));
        } catch (error) {
          console.error("Unable to refresh Git status:", error);
          setSnapshot({ status: "unavailable", changes: [], error: "Git status is unavailable." });
        }
        await refreshRemote();
      })();
      refreshPromiseRef.current = request;
      void request.finally(() => {
        if (refreshPromiseRef.current !== request) return;
        refreshPromiseRef.current = null;
        if (refreshPendingRef.current) {
          const forcePending = forceRefreshPendingRef.current;
          refreshPendingRef.current = false;
          forceRefreshPendingRef.current = false;
          void refresh(forcePending);
        }
      });
      return request;
    },
    [refreshRemote],
  );

  useEffect(() => {
    void refresh();
    if (typeof window.api.getGitIgnoreSettings === "function") {
      void window.api
        .getGitIgnoreSettings()
        .then((result) => {
          if (result.status === "ready") {
            setIgnorePatterns(result.settings.patterns);
            setSavedIgnorePatterns(result.settings.patterns);
          } else setIgnoreMessage({ kind: "error", text: result.error });
        })
        .catch(() => setIgnoreMessage({ kind: "error", text: "Git ignore patterns could not be loaded." }));
    }
    const refreshAutoSync = () => {
      if (typeof window.api.getGitAutoSyncSettings === "function") {
        void window.api
          .getGitAutoSyncSettings()
          .then((settings) => {
            setSavedAutoSync(settings);
            setAutoSyncEnabled(settings.intervalMinutes > 0);
            if (settings.intervalMinutes > 0) setAutoSyncInterval(settings.intervalMinutes);
            setAutoSyncResolution(settings.conflictResolution);
          })
          .catch(() => setAutoSyncMessage({ kind: "error", text: "Automatic sync settings could not be loaded." }));
      }
    };
    refreshAutoSync();
    return window.api.onGitFileStatusChanged((event) => {
      void refresh();
      if (event.autoSyncSettingsChanged) refreshAutoSync();
    });
  }, [refresh]);

  const saveIgnorePatterns = async () => {
    setBusyAction("ignore");
    setIgnoreMessage(null);
    try {
      const result = await workspaceMutationApi.updateGitIgnoreSettings(ignorePatterns);
      if (result.status === "failed") {
        setIgnoreMessage({ kind: "error", text: result.error });
        return;
      }
      setSavedIgnorePatterns(result.settings.patterns);
      setSnapshot(result.snapshot);
      setIgnoreMessage({
        kind: "success",
        text: result.untrackedPaths.length
          ? `Saved. ${result.untrackedPaths.length} previously tracked ${result.untrackedPaths.length === 1 ? "path is" : "paths are"} now excluded.`
          : "Ignore patterns saved.",
      });
    } catch (error) {
      console.error("Unable to update Git ignore patterns:", error);
      setIgnoreMessage({ kind: "error", text: "Git ignore patterns could not be saved." });
    } finally {
      setBusyAction(null);
    }
  };

  const saveAutoSync = async (enabled = autoSyncEnabled) => {
    setBusyAction("auto-sync");
    setAutoSyncMessage(null);
    try {
      const settings = await workspaceMutationApi.setGitAutoSyncSettings({
        conflictResolution: autoSyncResolution,
        intervalMinutes: enabled ? autoSyncInterval : 0,
      });
      setSavedAutoSync(settings);
      setAutoSyncEnabled(settings.intervalMinutes > 0);
      setAutoSyncMessage({
        kind: "success",
        text:
          settings.intervalMinutes > 0
            ? `Auto-sync will run every ${settings.intervalMinutes} minutes.`
            : "Auto-sync is off.",
      });
    } catch (error) {
      console.error("Unable to update auto-sync:", error);
      setAutoSyncMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "Auto-sync settings could not be saved.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const manuallyRefresh = async () => {
    setBusyAction("refresh");
    setRepositoryMessage(null);
    setRemoteMessage(null);
    try {
      await refresh(true);
    } finally {
      setBusyAction(null);
    }
  };

  const initialize = async () => {
    setRepositoryMessage(null);
    const confirmed = window.confirm(
      "Start local version history for this workspace? This creates a private local Git repository. Files will remain unstaged and nothing is uploaded.",
    );
    if (!confirmed) return;

    setBusyAction("initialize");
    try {
      const result = await workspaceMutationApi.initializeGitRepository();
      if (result.status === "failed") {
        setRepositoryMessage({ kind: "error", text: result.error });
        return;
      }
      setSnapshot(result.snapshot);
      await refreshRemote(true);
      setRepositoryMessage({
        kind: "success",
        text: "Local versions enabled.",
      });
    } catch (error) {
      console.error("Unable to initialize Git:", error);
      setRepositoryMessage({ kind: "error", text: "Git could not initialize this workspace." });
    } finally {
      setBusyAction(null);
    }
  };

  const updateRemoteDraft = (value: string) => {
    setRemoteUrl(value);
    remoteDirtyRef.current = true;
    setRemoteDirty(true);
    setRemoteMessage(null);
  };

  const saveRemote = async () => {
    if (!remoteUrl.trim() || busyAction !== null) return;
    setBusyAction("remote");
    setRemoteMessage(null);
    try {
      const result = await workspaceMutationApi.setGitRemoteUrl(remoteUrl);
      if (result.status === "failed") {
        setRemoteMessage({ kind: "error", text: result.error });
        return;
      }
      applyRemoteConfiguration(result.configuration, true);
      const checked = await workspaceMutationApi.fetchGitRemote();
      if (checked.status === "failed") {
        setRemoteMessage({
          kind: "error",
          text: `Remote URL was saved, but the connection failed: ${checked.error}`,
        });
        return;
      }
      setRemoteMessage(connectedRemoteMessage(checked.sync));
    } catch (error) {
      console.error("Unable to configure Git remote:", error);
      setRemoteMessage({ kind: "error", text: "Git could not configure the remote repository." });
    } finally {
      setBusyAction(null);
    }
  };

  const disconnectRemote = async () => {
    if (busyAction !== null) return;
    if (
      !window.confirm(
        "Disconnect this remote repository? Local versions, files, and the remote repository will not be deleted.",
      )
    )
      return;

    setBusyAction("remote");
    setRemoteMessage(null);
    try {
      const result = await workspaceMutationApi.removeGitRemote();
      if (result.status === "failed") {
        setRemoteMessage({ kind: "error", text: result.error });
        return;
      }
      applyRemoteConfiguration(result.configuration, true);
      setRemoteMessage({ kind: "success", text: "Remote disconnected." });
    } catch (error) {
      console.error("Unable to remove Git remote:", error);
      setRemoteMessage({ kind: "error", text: "Git could not disconnect the remote repository." });
    } finally {
      setBusyAction(null);
    }
  };

  const readyRemote = remoteConfiguration?.status === "ready" ? remoteConfiguration : null;

  return (
    <SettingsPage
      title="Version history"
      description="Manage local versions and synchronize this workspace with a Git remote."
    >
      <SettingsGroup title="Local repository" headingId="git-local-heading" aria-labelledby="git-local-heading">
        <SettingsRow
          icon={IconClockArrow}
          label="Local versions"
          description={
            <span
              className={cn(snapshot?.status === "unavailable" && "text-[var(--status-danger)]")}
              role={snapshot?.status === "unavailable" ? "alert" : "status"}
            >
              {statusDescription(snapshot)}
            </span>
          }
        >
          {snapshot?.status === "not-repository" ? (
            <Button type="button" onClick={() => void initialize()} disabled={busyAction !== null}>
              {busyAction === "initialize" ? "Enabling…" : "Enable"}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            className="git-settings-refresh"
            aria-busy={busyAction === "refresh"}
            data-refreshing={busyAction === "refresh" ? "true" : undefined}
            onClick={() => void manuallyRefresh()}
            disabled={busyAction !== null}
          >
            <IconRefresh size={14} />
            Refresh
          </Button>
        </SettingsRow>
        {repositoryMessage ? (
          <p
            className={cn("settings-message", repositoryMessage.kind === "error" && "settings-message-error")}
            role={repositoryMessage.kind === "error" ? "alert" : "status"}
          >
            {repositoryMessage.text}
          </p>
        ) : null}
      </SettingsGroup>

      {snapshot?.status === "ready" ? (
        <SettingsGroup title="Remote repository" headingId="git-remote-heading" aria-labelledby="git-remote-heading">
          {!remoteConfiguration ? <p className="settings-empty">Checking…</p> : null}
          {remoteConfiguration?.status === "unavailable" ? (
            <Alert variant="destructive" className="my-3">
              <AlertDescription>{remoteConfiguration.error}</AlertDescription>
            </Alert>
          ) : null}
          {readyRemote?.repositoryScope === "ancestor" ? (
            <SettingsRow
              icon={IconFolder}
              label="Managed by a parent repository"
              description="Remote settings are inherited from the repository containing this workspace."
            >
              {readyRemote.remote ? (
                <code className="git-settings-parent-url">{readyRemote.remote.fetchUrl}</code>
              ) : null}
            </SettingsRow>
          ) : null}
          {readyRemote?.repositoryScope === "workspace" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void saveRemote();
              }}
            >
              <Field className="git-settings-remote-row">
                <div className="settings-row-copy settings-row-copy-with-icon">
                  <IconLink size={16} aria-hidden="true" />
                  <FieldLabel htmlFor="git-origin-url">Repository URL</FieldLabel>
                  <FieldDescription id="git-origin-help">
                    Use an empty repository for a new connection. Authentication comes from your system Git.
                  </FieldDescription>
                </div>
                <Input
                  density="compact"
                  id="git-origin-url"
                  className="git-settings-remote-url font-mono"
                  value={remoteUrl}
                  placeholder="https://host/owner/repository.git"
                  aria-describedby="git-origin-help"
                  disabled={busyAction !== null}
                  onChange={(event) => updateRemoteDraft(event.target.value)}
                />
                <div className="git-settings-remote-actions">
                  <Button type="submit" disabled={busyAction !== null || !remoteDirty || !remoteUrl.trim()}>
                    {busyAction === "remote" ? "Saving…" : readyRemote.remote ? "Update" : "Connect"}
                  </Button>
                  {readyRemote.remote ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busyAction !== null}
                      onClick={() => void disconnectRemote()}
                    >
                      Disconnect
                    </Button>
                  ) : null}
                </div>
              </Field>
              {readyRemote.remote?.pushUrl ? (
                <p className="settings-message">
                  Push currently uses <span className="break-all font-mono">{readyRemote.remote.pushUrl}</span>.
                  Updating replaces it.
                </p>
              ) : null}
            </form>
          ) : null}

          {remoteMessage ? (
            <p
              className={cn("settings-message", remoteMessage.kind === "error" && "settings-message-error")}
              role={remoteMessage.kind === "error" ? "alert" : "status"}
            >
              {remoteMessage.text}
            </p>
          ) : null}
        </SettingsGroup>
      ) : null}

      {snapshot?.status === "ready" && readyRemote?.remote ? (
        <SettingsGroup title="Automatic sync" headingId="git-auto-sync-heading" aria-labelledby="git-auto-sync-heading">
          <GitSyncOutcomeStatus />
          <SettingsRow
            icon={IconRefresh}
            label="Auto-sync"
            description="Create versions and sync only this workspace with its current origin and branch. Changing the destination requires enabling sync again."
          >
            <Switch
              density="compact"
              role="switch"
              aria-label="Auto-sync"
              aria-checked={autoSyncEnabled}
              aria-controls="git-auto-sync-options"
              disabled={busyAction !== null || savedAutoSync === null}
              onClick={() => {
                if (autoSyncEnabled && savedAutoSync && savedAutoSync.intervalMinutes > 0) {
                  void saveAutoSync(false);
                } else {
                  setAutoSyncEnabled((enabled) => !enabled);
                  setAutoSyncMessage(null);
                }
              }}
            />
          </SettingsRow>
          <div id="git-auto-sync-options" hidden={!autoSyncEnabled}>
            {autoSyncDirty ? (
              <p className="settings-message" role="status">
                {savedAutoSync?.intervalMinutes
                  ? "Unsaved changes. Sync is using your saved settings."
                  : "Not enabled yet. Save to start syncing."}
              </p>
            ) : null}
            <SettingsRow
              icon={IconClockArrow}
              htmlFor="git-auto-sync-interval"
              label="Interval"
              description="How often Obim should create a version, then check, pull, and push."
              controlClassName="git-settings-interval-control"
            >
              <Input
                density="compact"
                id="git-auto-sync-interval"
                aria-label="Interval"
                type="number"
                min={1}
                max={1440}
                value={autoSyncInterval}
                disabled={!autoSyncEnabled || busyAction !== null}
                onChange={(event) => {
                  setAutoSyncInterval(Math.max(1, Math.min(1440, Number(event.target.value) || 1)));
                  setAutoSyncMessage(null);
                }}
              />
              <span>minutes</span>
            </SettingsRow>
            <FieldSet className="git-settings-conflict-choice">
              <FieldLegend id="git-auto-sync-conflict" variant="label">
                When local and remote edits conflict
              </FieldLegend>
              <RadioGroup
                aria-labelledby="git-auto-sync-conflict"
                disabled={!autoSyncEnabled || busyAction !== null}
                value={autoSyncResolution}
                onValueChange={(value) => {
                  setAutoSyncResolution(value as GitAutoSyncConflictResolution);
                  setAutoSyncMessage(null);
                }}
              >
                <Field orientation="horizontal">
                  <RadioGroupItem id="git-auto-sync-keep-local" value="keep-local" />
                  <FieldContent>
                    <FieldLabel htmlFor="git-auto-sync-keep-local">Keep Local Changes</FieldLabel>
                    <FieldDescription>Use this device's version for competing edits.</FieldDescription>
                  </FieldContent>
                </Field>
                <Field orientation="horizontal">
                  <RadioGroupItem id="git-auto-sync-use-remote" value="use-remote" />
                  <FieldContent>
                    <FieldLabel htmlFor="git-auto-sync-use-remote">Use Remote Changes</FieldLabel>
                    <FieldDescription>Use origin's version for competing edits.</FieldDescription>
                  </FieldContent>
                </Field>
              </RadioGroup>
            </FieldSet>
          </div>
          {autoSyncEnabled ? (
            <div className="git-settings-card-actions">
              <Button
                type="button"
                disabled={busyAction !== null || !autoSyncDirty}
                onClick={() => void saveAutoSync()}
              >
                {busyAction === "auto-sync"
                  ? "Saving…"
                  : savedAutoSync?.intervalMinutes
                    ? "Save changes"
                    : "Enable auto-sync"}
              </Button>
            </div>
          ) : null}
          {autoSyncMessage ? (
            <p
              className={cn("settings-message", autoSyncMessage.kind === "error" && "settings-message-error")}
              role={autoSyncMessage.kind === "error" ? "alert" : "status"}
            >
              {autoSyncMessage.text}
            </p>
          ) : null}
        </SettingsGroup>
      ) : null}

      {snapshot?.status === "ready" ? (
        <details className="settings-group settings-disclosure" aria-labelledby="git-ignore-heading">
          <summary>
            <IconChevron size={14} aria-hidden="true" />
            <h3 id="git-ignore-heading">Ignored files</h3>
          </summary>
          <div className="settings-group-card git-settings-ignore-card">
            <Field className="gap-2">
              <div className="settings-row-copy settings-row-copy-with-icon">
                <IconFilter size={16} aria-hidden="true" />
                <FieldLabel htmlFor="git-ignore-patterns">.gitignore patterns</FieldLabel>
                <FieldDescription id="git-ignore-patterns-help">
                  One pattern per line. Existing .gitignore rules outside Obim's managed section are preserved.
                </FieldDescription>
              </div>
              <Textarea
                id="git-ignore-patterns"
                aria-describedby="git-ignore-patterns-help"
                className="git-settings-ignore-patterns font-mono"
                rows={4}
                value={ignorePatterns}
                placeholder={"Private/\n*.tmp\n.env"}
                disabled={busyAction !== null}
                onChange={(event) => {
                  setIgnorePatterns(event.target.value);
                  setIgnoreMessage(null);
                }}
              />
            </Field>
            <div className="git-settings-card-actions">
              <Button
                type="button"
                disabled={busyAction !== null || ignorePatterns === savedIgnorePatterns}
                onClick={() => void saveIgnorePatterns()}
              >
                {busyAction === "ignore" ? "Saving…" : "Save patterns"}
              </Button>
            </div>
            {ignoreMessage ? (
              <p
                className={cn("settings-message", ignoreMessage.kind === "error" && "settings-message-error")}
                role={ignoreMessage.kind === "error" ? "alert" : "status"}
              >
                {ignoreMessage.text}
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </SettingsPage>
  );
};
