import fs from "node:fs";
import path from "node:path";

import { isProbablyText } from "./fs.mjs";
import { runCommand, runCommandChecked } from "./process.mjs";

const MAX_UNTRACKED_BYTES = 24 * 1024;
const MAX_DIFF_BYTES = 200 * 1024;

function git(cwd, args, options = {}) {
  return runCommand("git", args, { cwd, ...options });
}

function gitChecked(cwd, args, options = {}) {
  return runCommandChecked("git", args, { cwd, ...options });
}

export function ensureGitRepository(cwd) {
  const result = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (result.error && result.error.code === "ENOENT") {
    throw new Error("git is not installed. Install Git and retry.");
  }
  if (result.status !== 0) {
    throw new Error("This command must run inside a Git repository.");
  }
  return result.stdout.trim();
}

export function getRepoRoot(cwd) {
  return gitChecked(cwd, ["rev-parse", "--show-toplevel"]).stdout.trim();
}

export function getCurrentBranch(cwd) {
  return gitChecked(cwd, ["branch", "--show-current"]).stdout.trim() || "HEAD";
}

export function detectDefaultBranch(cwd) {
  const symbolic = git(cwd, ["symbolic-ref", "refs/remotes/origin/HEAD"]);
  if (symbolic.status === 0) {
    const remoteHead = symbolic.stdout.trim();
    if (remoteHead.startsWith("refs/remotes/origin/")) {
      return remoteHead.replace("refs/remotes/origin/", "");
    }
  }

  for (const candidate of ["main", "master", "trunk"]) {
    if (git(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`]).status === 0) {
      return candidate;
    }
    if (git(cwd, ["show-ref", "--verify", "--quiet", `refs/remotes/origin/${candidate}`]).status === 0) {
      return `origin/${candidate}`;
    }
  }

  throw new Error("Unable to detect the repository default branch. Pass --base <ref> or use --scope working-tree.");
}

export function getWorkingTreeState(cwd) {
  const staged = gitChecked(cwd, ["diff", "--cached", "--name-only"]).stdout.trim().split("\n").filter(Boolean);
  const unstaged = gitChecked(cwd, ["diff", "--name-only"]).stdout.trim().split("\n").filter(Boolean);
  const untracked = gitChecked(cwd, ["ls-files", "--others", "--exclude-standard"]).stdout.trim().split("\n").filter(Boolean);

  return {
    staged,
    unstaged,
    untracked,
    isDirty: staged.length > 0 || unstaged.length > 0 || untracked.length > 0
  };
}

// Decides what a `/kimi:review` should diff against, honoring an explicit
// --base ref or --scope, and otherwise auto-detecting (dirty tree -> working
// tree diff, clean tree -> diff against the default branch).
export function resolveReviewTarget(cwd, options = {}) {
  ensureGitRepository(cwd);
  const requestedScope = options.scope ?? "auto";
  const baseRef = options.base ?? null;

  if (baseRef) {
    return { mode: "branch", label: `branch diff against ${baseRef}`, baseRef };
  }

  const supportedScopes = new Set(["auto", "working-tree", "branch"]);
  if (!supportedScopes.has(requestedScope)) {
    throw new Error(
      `Unsupported review scope "${requestedScope}". Use one of: auto, working-tree, branch, or pass --base <ref>.`
    );
  }

  if (requestedScope === "working-tree") {
    return { mode: "working-tree", label: "working tree diff" };
  }

  if (requestedScope === "branch") {
    const detected = detectDefaultBranch(cwd);
    return { mode: "branch", label: `branch diff against ${detected}`, baseRef: detected };
  }

  const state = getWorkingTreeState(cwd);
  if (state.isDirty) {
    return { mode: "working-tree", label: "working tree diff" };
  }

  const detected = detectDefaultBranch(cwd);
  return { mode: "branch", label: `branch diff against ${detected}`, baseRef: detected };
}

function formatSection(title, body) {
  return [`## ${title}`, "", body.trim() ? body.trim() : "(none)", ""].join("\n");
}

function truncateDiff(diff) {
  const buffer = Buffer.from(diff, "utf8");
  if (buffer.length <= MAX_DIFF_BYTES) {
    return diff;
  }
  return `${buffer.subarray(0, MAX_DIFF_BYTES).toString("utf8")}\n\n... (diff truncated at ${MAX_DIFF_BYTES} bytes)`;
}

function formatUntrackedFile(cwd, relativePath) {
  const absolutePath = path.join(cwd, relativePath);
  let stat;
  try {
    stat = fs.statSync(absolutePath);
  } catch {
    return `### ${relativePath}\n(skipped: broken symlink or unreadable file)`;
  }
  if (stat.isDirectory()) {
    return `### ${relativePath}\n(skipped: directory)`;
  }
  if (stat.size > MAX_UNTRACKED_BYTES) {
    return `### ${relativePath}\n(skipped: ${stat.size} bytes exceeds ${MAX_UNTRACKED_BYTES} byte limit)`;
  }

  let buffer;
  try {
    buffer = fs.readFileSync(absolutePath);
  } catch {
    return `### ${relativePath}\n(skipped: broken symlink or unreadable file)`;
  }
  if (!isProbablyText(buffer)) {
    return `### ${relativePath}\n(skipped: binary file)`;
  }

  return [`### ${relativePath}`, "```", buffer.toString("utf8").trimEnd(), "```"].join("\n");
}

// Builds the text blob handed to Kimi as review context: a git status/diff
// summary for working-tree reviews, or a commit-log + diff summary for
// branch reviews.
export function buildReviewContext(cwd, target) {
  const repoRoot = getRepoRoot(cwd);

  if (target.mode === "working-tree") {
    const state = getWorkingTreeState(repoRoot);
    const status = gitChecked(repoRoot, ["status", "--short", "--untracked-files=all"]).stdout.trim();
    const stagedDiff = truncateDiff(gitChecked(repoRoot, ["diff", "--cached", "--no-ext-diff"]).stdout);
    const unstagedDiff = truncateDiff(gitChecked(repoRoot, ["diff", "--no-ext-diff"]).stdout);
    const untrackedBody = state.untracked.map((file) => formatUntrackedFile(repoRoot, file)).join("\n\n");

    const content = [
      formatSection("Git Status", status),
      formatSection("Staged Diff", stagedDiff),
      formatSection("Unstaged Diff", unstagedDiff),
      formatSection("Untracked Files", untrackedBody)
    ].join("\n");

    return {
      label: "Working tree diff",
      summary: `Reviewing ${state.staged.length} staged, ${state.unstaged.length} unstaged, and ${state.untracked.length} untracked file(s).`,
      content
    };
  }

  const mergeBase = gitChecked(repoRoot, ["merge-base", "HEAD", target.baseRef]).stdout.trim();
  const commitRange = `${mergeBase}..HEAD`;
  const currentBranch = getCurrentBranch(repoRoot);
  const log = gitChecked(repoRoot, ["log", "--oneline", "--decorate", commitRange]).stdout.trim();
  const diffStat = gitChecked(repoRoot, ["diff", "--stat", commitRange]).stdout.trim();
  const diff = truncateDiff(gitChecked(repoRoot, ["diff", "--no-ext-diff", commitRange]).stdout);

  const content = [
    formatSection("Commit Log", log),
    formatSection("Diff Stat", diffStat),
    formatSection("Branch Diff", diff)
  ].join("\n");

  return {
    label: `Branch diff: ${currentBranch} against ${target.baseRef}`,
    summary: `Reviewing branch ${currentBranch} against ${target.baseRef} from merge-base ${mergeBase}.`,
    content
  };
}
