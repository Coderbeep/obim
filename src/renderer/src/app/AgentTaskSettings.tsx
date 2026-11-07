import { useEffect, useState } from "react";
import { getWorkspacePath } from "@renderer/config";
import { Button } from "@renderer/shared/ui/button";
import { Switch } from "@renderer/shared/ui/switch";
import type { AgentTaskAccessStatus } from "@shared/agent-tasks";

export const AgentTaskSettings = () => {
  const workspace = typeof window.config?.getMainDirectoryPathSync === "function" ? getWorkspacePath() : "";
  const [status, setStatus] = useState<AgentTaskAccessStatus>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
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
    setMessage("");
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
    try {
      await navigator.clipboard.writeText(
        `[mcp_servers.obim]\nurl = ${JSON.stringify(status.url)}\nhttp_headers = { Authorization = ${JSON.stringify(`Bearer ${status.token}`)} }\n`,
      );
      setMessage("Copied. Paste into your Codex config.toml, then reconnect or restart Codex.");
    } catch {
      setError("Could not copy the configuration. Check clipboard access and try again.");
    }
  };
  return (
    <section className="settings-group">
      <h3>Agent access</h3>
      <div className="settings-group-card">
        <div className="settings-row">
          <div className="settings-row-copy">
            <strong>Allow agents to manage tasks</strong>
            <span>
              Read, create, and update tasks in this workspace. Obim and this workspace window must remain open.
            </span>
          </div>
          <div className="settings-row-control">
            <Switch
              aria-label="Allow agents to manage tasks"
              aria-checked={status?.enabled ?? false}
              disabled={!status || pending}
              onClick={() => void toggle(!status?.enabled)}
            />
          </div>
        </div>
        {status?.enabled && status.url ? (
          <div className="settings-row">
            <div className="settings-row-copy">
              <strong>Connect Codex</strong>
              <span>
                {status.url}. The copied configuration includes a private access token. Disabling access revokes it.
              </span>
            </div>
            <div className="settings-row-control">
              <Button variant="outline" onClick={() => void copy()}>
                Copy Codex configuration
              </Button>
            </div>
          </div>
        ) : null}
        {error || status?.error ? (
          <p className="settings-message settings-message-error" role="alert">
            {error || status?.error}
          </p>
        ) : null}
        {message ? (
          <p className="settings-message" role="status">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  );
};
