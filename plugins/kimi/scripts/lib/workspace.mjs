import { ensureGitRepository } from "./git.mjs";

// The workspace root is the git repo root when available, otherwise the raw
// cwd. This is what state.mjs hashes to key per-workspace job storage.
export function resolveWorkspaceRoot(cwd) {
  try {
    return ensureGitRepository(cwd);
  } catch {
    return cwd;
  }
}
