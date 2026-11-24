import { useEffect, useState } from "react";
import { IconCopy, IconKey, IconLink, IconTerminal } from "@pierre/icons";
import { getWorkspacePath } from "@renderer/config";
import { Button } from "@renderer/shared/ui/button";
import { Switch } from "@renderer/shared/ui/switch";
import type { AgentTaskAccessStatus } from "@shared/agent-tasks";
import { SettingsRow } from "./SettingsPrimitives";

export const AgentTaskSettings = () => {
  const workspace = typeof window.config?.getMainDirectoryPathSync === "function" ? getWorkspacePath() : "";
  const [status, setStatus] = useState<AgentTaskAccessStatus>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (!workspace || typeof window.api?.getAgentTaskAccess !== "function") return;
    setStatus(undefined);
    void window.api
      .getAgentTaskAccess()
      .then((value) => {
        if (active) setStatus(value);
      })
      .catch((cause) => {
        if (active) setError(String(cause));
      });
    return () => {
      active = false;
    };
  }, [workspace]);
  const toggle = async (enabled: boolean) => {
    setPending(true);
    setError("");
    try {
      setStatus(await window.api.setAgentTaskAccess(workspace, enabled));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  };
  const copy = async () => {
    if (!status?.url || !status.token) return;
    setError("");
    try {
      await navigator.clipboard.writeText(
        `[mcp_servers.obim]\nurl = ${JSON.stringify(status.url)}\nhttp_headers = { Authorization = ${JSON.stringify(`Bearer ${status.token}`)} }\n`,
      );
    } catch {
      setError("Could not copy the configuration. Check clipboard access and try again.");
    }
  };
  return (
    <section className="settings-integration" aria-labelledby="agent-task-heading">
      <div className="settings-group-card">
        <SettingsRow
          icon={IconTerminal}
          label={<h4 id="agent-task-heading">Agent access</h4>}
          description={
            !workspace ? "Open a workspace to enable access." : !status && !error ? "Checking agent access…" : undefined
          }
        >
          <Switch
            density="compact"
            aria-label="Allow agents to manage tasks"
            aria-controls={status?.enabled && status.url ? "agent-task-connection" : undefined}
            aria-checked={status?.enabled ?? false}
            disabled={!status || pending}
            onClick={() => void toggle(!status?.enabled)}
          />
        </SettingsRow>
        {status?.enabled && status.url ? (
          <>
            <SettingsRow
              id="agent-task-connection"
              icon={IconLink}
              label="Connect Codex"
              description="Paste into config.toml, then reconnect Codex."
            >
              <Button variant="outline" aria-label="Copy Codex configuration" onClick={() => void copy()}>
                <IconCopy data-icon="inline-start" aria-hidden="true" />
                Copy configuration
              </Button>
            </SettingsRow>
            <p className="settings-integration-note">
              <IconKey size={12} aria-hidden="true" />
              Includes a private access token. Disabling access revokes it.
            </p>
          </>
        ) : null}
        {error || status?.error ? (
          <p className="settings-message settings-message-error" role="alert">
            {error || status?.error}
          </p>
        ) : null}
      </div>
    </section>
  );
};
