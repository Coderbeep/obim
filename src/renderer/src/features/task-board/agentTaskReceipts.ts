import { z } from "zod";
import { workspaceFileVersionsEqual, type WorkspaceFileVersion } from "@shared/file-item";
import type { AgentTaskPorts } from "./agentTaskCommands";

const fileReceipt = z.object({
  requestId: z.string(),
  version: z.object({ id: z.string().optional(), mtimeMs: z.number(), sizeBytes: z.number() }),
});

// In-place edits retain a native ID. Without one, require the exact last known version.
const sameFile = (known: WorkspaceFileVersion, current: WorkspaceFileVersion) =>
  known.id ? known.id === current.id : workspaceFileVersionsEqual(known, current);

/** Reserve by request before writing. A new creation at the same path supersedes the old binding. */
export const agentTaskReceipts = (workspacePath: string) => {
  const creationKey = (requestId: string) => `obim:agent-task-creation:${JSON.stringify([workspacePath, requestId])}`;
  const fileKey = (path: string) => `obim:agent-task-file:${JSON.stringify([workspacePath, path])}`;
  const lookupFile = (path: string) => {
    const raw = window.localStorage.getItem(fileKey(path));
    if (!raw) return;
    try {
      return fileReceipt.parse(JSON.parse(raw));
    } catch {
      return;
    }
  };
  const storage: AgentTaskPorts["creationStorage"] = {
    getItem: (requestId) => window.localStorage.getItem(creationKey(requestId)),
    setItem: (requestId, value, created) => {
      if (created) {
        if (!created.version) throw new Error("Missing file version");
        window.localStorage.setItem(fileKey(created.path), JSON.stringify({ requestId, version: created.version }));
      }
      window.localStorage.setItem(creationKey(requestId), value);
    },
  };
  return {
    storage,
    matches(requestId: string, path: string, version: WorkspaceFileVersion) {
      const known = lookupFile(path);
      return known?.requestId === requestId && sameFile(known.version, version);
    },
    onSave(path: string, previous: WorkspaceFileVersion, saved: WorkspaceFileVersion) {
      const known = lookupFile(path);
      if (known && sameFile(known.version, previous)) {
        window.localStorage.setItem(fileKey(path), JSON.stringify({ requestId: known.requestId, version: saved }));
      }
    },
  };
};
