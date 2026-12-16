import path from "node:path";

export const toGitPath = (value: string) => value.split(path.sep).join("/");

/** Both roots must be canonical. An empty prefix means the workspace is the repository root. */
export const gitScopePrefix = (repositoryRoot: string, workspacePath: string) => {
  const relative = path.relative(repositoryRoot, workspacePath);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return toGitPath(relative);
};

/** Git reports literal slash-delimited paths. Only strip a complete workspace prefix. */
export const relativeToScope = (gitPath: string, scopePrefix: string) => {
  if (!scopePrefix) return gitPath;
  if (gitPath === scopePrefix) return "";
  return gitPath.startsWith(`${scopePrefix}/`) ? gitPath.slice(scopePrefix.length + 1) : null;
};
