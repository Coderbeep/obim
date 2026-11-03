import { mkdir } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import type { RemindersAccountOwnership } from "@shared/reminders-ownership";
import ConfigManager from "./app-config";
import { mutateConfiguration } from "./config-persistence";

interface Owners {
  version: 1;
  accounts: Array<{ sourceId: string; workspacePath: string }>;
}

export const requireRemindersWorkspace = (workspacePath: unknown): string => {
  const workspace = ConfigManager.getWorkspaceStatusSync();
  if (
    typeof workspacePath !== "string" ||
    !path.isAbsolute(workspacePath) ||
    workspace.status !== "ready" ||
    path.resolve(workspacePath) !== path.resolve(workspace.path)
  )
    throw new Error("The workspace changed. Reminders synchronization was stopped.");
  return path.resolve(workspacePath);
};

const sourceKey = (sourceId: unknown): string => {
  if (typeof sourceId !== "string" || !sourceId || sourceId.length > 4096 || /\p{Cc}/u.test(sourceId))
    throw new Error("Choose a valid Reminders account.");
  return sourceId;
};
const ownersPath = () => path.join(app.getPath("userData"), "apple-reminders", "account-owners.json");
const parseOwners = (value: Record<string, unknown>): Owners => {
  if (value.version !== 1 || !Array.isArray(value.accounts) || value.accounts.length > 1000)
    throw new Error("Reminders workspace ownership is invalid and has been preserved for recovery.");
  const sources = new Set<string>();
  for (const item of value.accounts) {
    if (
      !item ||
      typeof item !== "object" ||
      typeof item.workspacePath !== "string" ||
      !path.isAbsolute(item.workspacePath) ||
      sources.has(sourceKey(item.sourceId))
    )
      throw new Error("Reminders workspace ownership is invalid and has been preserved for recovery.");
    sources.add(item.sourceId);
  }
  return value as unknown as Owners;
};

const readOwners = (): Owners => {
  const filePath = ownersPath();
  try {
    const value: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid ownership");
    return parseOwners(value as Record<string, unknown>);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === "ENOENT" && !existsSync(`${filePath}.bak`))
      return { version: 1, accounts: [] };
    // A stale recovery copy must never grant another workspace ownership.
    throw new Error(
      "Reminders workspace ownership cannot be read. Its files were preserved; synchronization is stopped.",
      { cause },
    );
  }
};

export const getRemindersAccountOwnership = (workspacePath: unknown, sourceId: unknown): RemindersAccountOwnership => {
  requireRemindersWorkspace(workspacePath);
  const source = sourceKey(sourceId);
  const owners = readOwners();
  const owner = owners.accounts.find((item) => item.sourceId === source);
  return owner ? { ownerWorkspacePath: owner.workspacePath } : {};
};

export const assertRemindersAccountOwner = (workspacePath: unknown, sourceId: unknown) => {
  const workspace = requireRemindersWorkspace(workspacePath);
  const { ownerWorkspacePath } = getRemindersAccountOwnership(workspace, sourceId);
  if (ownerWorkspacePath !== workspace)
    throw new Error(
      ownerWorkspacePath
        ? "This Reminders account belongs to another Obim workspace. Open that workspace to synchronize."
        : "Enable Reminders for this workspace before synchronizing its account.",
    );
};

export const claimRemindersAccount = async (workspacePath: unknown, sourceId: unknown): Promise<void> => {
  const workspace = requireRemindersWorkspace(workspacePath);
  const source = sourceKey(sourceId);
  if (readOwners().accounts.some((item) => item.sourceId === source && item.workspacePath === workspace)) return;
  const filePath = ownersPath();
  await mkdir(path.dirname(filePath), { recursive: true });
  await mutateConfiguration<Record<string, unknown>, void>(filePath, (value) => {
    requireRemindersWorkspace(workspace);
    const owners = readOwners();
    const owner = owners.accounts.find((item) => item.sourceId === source);
    if (owner && owner.workspacePath !== workspace)
      throw new Error(
        "This Reminders account belongs to another Obim workspace. Disconnect it there before connecting it here.",
      );
    if (!owner) owners.accounts.push({ sourceId: source, workspacePath: workspace });
    Object.assign(value, owners);
  });
};

export const releaseRemindersAccount = async (workspacePath: unknown, sourceId: unknown): Promise<void> => {
  const workspace = requireRemindersWorkspace(workspacePath);
  const source = sourceKey(sourceId);
  const filePath = ownersPath();
  await mkdir(path.dirname(filePath), { recursive: true });
  await mutateConfiguration<Record<string, unknown>, void>(filePath, (value) => {
    assertRemindersAccountOwner(workspace, source);
    const owners = readOwners();
    Object.assign(value, { ...owners, accounts: owners.accounts.filter((item) => item.sourceId !== source) });
  });
};
