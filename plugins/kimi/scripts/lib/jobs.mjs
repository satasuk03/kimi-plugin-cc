import { spawn } from "node:child_process";
import fs from "node:fs";
import process from "node:process";

import {
  ensureStateDir,
  generateJobId,
  readJobFile,
  resolveJobFile,
  resolveJobLogFile,
  upsertJob,
  writeJobFile
} from "./state.mjs";

// Session scoping env var: status/cancel/task-resume-candidate filter by this
// when present, falling back to unfiltered when it's not set.
export const SESSION_ID_ENV = "KIMI_COMPANION_SESSION_ID";

export function nowIso() {
  return new Date().toISOString();
}

export function appendLogLine(logFile, message) {
  const normalized = String(message ?? "").trim();
  if (!logFile || !normalized) {
    return;
  }
  fs.appendFileSync(logFile, `[${nowIso()}] ${normalized}\n`, "utf8");
}

export function createJobLogFile(cwd, jobId, title) {
  ensureStateDir(cwd);
  const logFile = resolveJobLogFile(cwd, jobId);
  fs.writeFileSync(logFile, "", "utf8");
  if (title) {
    appendLogLine(logFile, title);
  }
  return logFile;
}

// Creates both tiers of a new job: the state.json index entry (queued) and
// the full jobs/<id>.json record (which stores `request`, enough for a
// detached task-worker to re-run this job later).
export function createQueuedJob(cwd, { kind, request, summary, env = process.env }) {
  const id = generateJobId(kind);
  const timestamp = nowIso();
  const logFile = createJobLogFile(cwd, id, `Queued ${kind} job.`);
  const sessionId = env[SESSION_ID_ENV] ?? null;

  const indexEntry = {
    id,
    kind,
    status: "queued",
    phase: "queued",
    summary: summary ?? null,
    sessionId,
    pid: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    logFile
  };
  upsertJob(cwd, indexEntry);

  const fullRecord = { ...indexEntry, request };
  writeJobFile(cwd, id, fullRecord);
  return fullRecord;
}

// Merges `patch` into both the full job record and the lightweight index
// entry, keeping the two tiers in sync.
function mergeJobRecord(cwd, jobId, patch) {
  const jobFile = resolveJobFile(cwd, jobId);
  const existing = fs.existsSync(jobFile) ? readJobFile(jobFile) : { id: jobId };
  const merged = { ...existing, ...patch };
  writeJobFile(cwd, jobId, merged);

  upsertJob(cwd, {
    id: jobId,
    status: merged.status,
    phase: merged.phase,
    summary: merged.summary,
    pid: merged.pid ?? null,
    logFile: merged.logFile,
    ...(merged.startedAt ? { startedAt: merged.startedAt } : {}),
    ...(merged.completedAt ? { completedAt: merged.completedAt } : {})
  });

  return merged;
}

// Runs `runner` in-process, transitioning the job through running ->
// completed/failed and persisting the result. Used by both the foreground
// path and the detached task-worker.
export async function runTrackedJob(cwd, job, runner) {
  mergeJobRecord(cwd, job.id, {
    status: "running",
    phase: "running",
    pid: process.pid,
    startedAt: nowIso()
  });

  try {
    const { execution, rendered, summary } = await runner();
    const status = execution.status === "completed" ? "completed" : "failed";
    mergeJobRecord(cwd, job.id, {
      status,
      phase: status === "completed" ? "done" : "failed",
      pid: null,
      completedAt: nowIso(),
      result: execution,
      rendered,
      summary: summary ?? job.summary ?? null,
      errorMessage: status === "failed" ? execution.stderrText?.trim() || "Kimi exited with a non-zero status." : null
    });
    return { status, execution, rendered };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    mergeJobRecord(cwd, job.id, {
      status: "failed",
      phase: "failed",
      pid: null,
      completedAt: nowIso(),
      errorMessage: message
    });
    throw error;
  }
}

// Re-execs this script as `node <scriptPath> task-worker --cwd <cwd> --job-id <id>`,
// detached from the parent so the CLI can return immediately.
export function spawnBackgroundWorker(cwd, jobId, scriptPath) {
  const child = spawn(process.execPath, [scriptPath, "task-worker", "--cwd", cwd, "--job-id", jobId], {
    cwd,
    detached: true,
    stdio: "ignore",
    env: process.env
  });
  child.unref();
  return child;
}

export function filterJobsForSession(jobs, env = process.env) {
  const sessionId = env[SESSION_ID_ENV];
  if (!sessionId) {
    return jobs;
  }
  return jobs.filter((job) => job.sessionId === sessionId);
}

export function sortJobsNewestFirst(jobs) {
  return [...jobs].sort((left, right) => String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? "")));
}

// Resolves a job-id argument against a job list: exact id match first, then
// a unique id-prefix match. Throws if the prefix is ambiguous.
export function findJobByReference(jobs, reference) {
  if (!reference) {
    return jobs[0] ?? null;
  }

  const exact = jobs.find((job) => job.id === reference);
  if (exact) {
    return exact;
  }

  const prefixMatches = jobs.filter((job) => job.id.startsWith(reference));
  if (prefixMatches.length === 1) {
    return prefixMatches[0];
  }
  if (prefixMatches.length > 1) {
    throw new Error(`Job reference "${reference}" is ambiguous. Use a longer job id.`);
  }

  return null;
}

export function readStoredJob(cwd, jobId) {
  const jobFile = resolveJobFile(cwd, jobId);
  return fs.existsSync(jobFile) ? readJobFile(jobFile) : null;
}

export function resolveJobForStatus(cwd, reference, jobs) {
  const job = findJobByReference(jobs, reference);
  if (!job) {
    throw new Error(`No job found for "${reference}". Run /kimi:status to list known jobs.`);
  }
  return job;
}

export function resolveJobForResult(cwd, reference, jobs, env = process.env) {
  const candidates = reference ? jobs : filterJobsForSession(jobs, env);
  const finished = findJobByReference(
    candidates.filter((job) => job.status === "completed" || job.status === "failed" || job.status === "cancelled"),
    reference
  );
  if (finished) {
    return finished;
  }

  const active = findJobByReference(
    candidates.filter((job) => job.status === "queued" || job.status === "running"),
    reference
  );
  if (active) {
    throw new Error(`Job ${active.id} is still ${active.status}. Check /kimi:status and try again once it finishes.`);
  }

  if (reference) {
    throw new Error(`No finished job found for "${reference}". Run /kimi:status to inspect active jobs.`);
  }
  throw new Error("No finished Kimi jobs found for this repository yet.");
}

export function resolveJobForCancel(cwd, reference, jobs, env = process.env) {
  const activeJobs = jobs.filter((job) => job.status === "queued" || job.status === "running");

  if (reference) {
    const job = findJobByReference(activeJobs, reference);
    if (!job) {
      throw new Error(`No active job found for "${reference}".`);
    }
    return job;
  }

  const sessionScoped = filterJobsForSession(activeJobs, env);
  if (sessionScoped.length === 1) {
    return sessionScoped[0];
  }
  if (sessionScoped.length > 1) {
    throw new Error("Multiple Kimi jobs are active. Pass a job id to /kimi:cancel.");
  }

  if (env[SESSION_ID_ENV]) {
    throw new Error("No active Kimi jobs to cancel for this session.");
  }
  throw new Error("No active Kimi jobs to cancel.");
}

// Sends SIGTERM to the job's process group (falling back to the bare pid),
// records the cancellation in the log, and marks the job cancelled.
export function cancelJob(cwd, job) {
  const pid = job.pid;
  if (pid) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // Process is already gone; nothing left to signal.
      }
    }
  }

  appendLogLine(job.logFile, "Cancelled by user.");
  return mergeJobRecord(cwd, job.id, {
    status: "cancelled",
    phase: "cancelled",
    pid: null,
    completedAt: nowIso()
  });
}

// Tails a job's log file for a short "what's happening" preview, stripping
// the leading timestamp from each line.
export function readJobProgressPreview(logFile, maxLines = 5) {
  if (!logFile || !fs.existsSync(logFile)) {
    return [];
  }

  const lines = fs
    .readFileSync(logFile, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^\[[^\]]+\]\s*/, ""));

  return lines.slice(-maxLines);
}
