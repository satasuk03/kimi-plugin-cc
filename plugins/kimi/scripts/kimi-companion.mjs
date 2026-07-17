#!/usr/bin/env node
import process from "node:process";
import { fileURLToPath } from "node:url";

import { parseArgs } from "./lib/args.mjs";
import { ensureAbsolutePath, safeReadFile } from "./lib/fs.mjs";
import { buildReviewContext, resolveReviewTarget } from "./lib/git.mjs";
import {
  appendLogLine,
  cancelJob,
  createQueuedJob,
  filterJobsForSession,
  readJobProgressPreview,
  readStoredJob,
  resolveJobForCancel,
  resolveJobForResult,
  resolveJobForStatus,
  runTrackedJob,
  sortJobsNewestFirst,
  spawnBackgroundWorker
} from "./lib/jobs.mjs";
import { KIMI_DEFAULT_MODEL, KIMI_REASONING_MODEL, REASONING_PREAMBLE, getKimiAuthStatus, getKimiAvailability, runKimiTask } from "./lib/kimi.mjs";
import {
  renderBackgroundStarted,
  renderCancelReport,
  renderJobStatusReport,
  renderResultReport,
  renderResumeCandidate,
  renderSetupReport,
  renderStatusReport,
  renderTaskResult
} from "./lib/render.mjs";
import { listJobs } from "./lib/state.mjs";
import { resolveWorkspaceRoot } from "./lib/workspace.mjs";

// This script derives its own root from import.meta.url (not CLAUDE_PLUGIN_ROOT)
// so it can re-exec itself as a detached task-worker.
const SCRIPT_PATH = fileURLToPath(import.meta.url);

const ARG_CONFIG = {
  valueOptions: ["model", "cwd", "base", "scope", "timeout-ms", "prompt-file", "job-id"],
  booleanOptions: ["json", "background", "wait", "read-only", "resume-last", "fresh", "continue", "all"],
  aliasMap: { C: "cwd" }
};

const REVIEW_INSTRUCTIONS = [
  "You are performing a read-only code review of the local git changes described below.",
  "Identify bugs, correctness risks, missed edge cases, and consistency/style issues.",
  "Respond with a short summary followed by a prioritized bullet list of findings (file: issue).",
  "Do not modify any files."
].join(" ");

const DEFAULT_STATUS_LIST_LIMIT = 8;
const DEFAULT_STATUS_WAIT_TIMEOUT_MS = 120000;
const STATUS_POLL_INTERVAL_MS = 500;

function resolveCwd(options) {
  return ensureAbsolutePath(process.cwd(), options.cwd ?? process.cwd());
}

function buildPrompt(positionals, promptFile, cwd) {
  const words = positionals.join(" ").trim();
  if (!promptFile) {
    return words;
  }
  const filePath = ensureAbsolutePath(cwd, promptFile);
  const fileContent = safeReadFile(filePath).trim();
  if (!fileContent) {
    throw new Error(`Prompt file is empty or not found: ${filePath}`);
  }
  return words ? `${words}\n\n${fileContent}` : fileContent;
}

function summarize(text, maxLength = 120) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= maxLength ? flat : `${flat.slice(0, maxLength - 1)}…`;
}

// Shared by both the foreground path and task-worker: turns a stored job
// `request` into a single kimi -p invocation.
async function runRequest(request, { onProgress, signal } = {}) {
  return runKimiTask({
    cwd: request.cwd,
    prompt: request.prompt,
    model: request.model,
    readOnly: request.readOnly,
    resumeLast: request.resumeLast,
    continueSession: request.continueSession,
    onProgress,
    signal
  });
}

function handleSetup() {
  const availability = getKimiAvailability();
  const auth = getKimiAuthStatus();
  const ready = availability.available && auth.authenticated;

  const nextSteps = [];
  if (!availability.available) {
    nextSteps.push("Install the kimi CLI: npm install -g @moonshot-ai/kimi-code");
  }
  if (availability.available && !auth.authenticated) {
    nextSteps.push("Run `kimi login` to authenticate, or set the MOONSHOT_API_KEY environment variable.");
  }

  const report = {
    available: availability.available,
    version: availability.version,
    kimiDetail: availability.detail,
    authenticated: auth.authenticated,
    authMethod: auth.method,
    authDetail: auth.detail,
    ready,
    nextSteps
  };

  return { json: report, text: renderSetupReport(report) };
}

// Runs (foreground) or queues (--background) a job, common to task/reason/review.
async function runOrQueue(workspaceRoot, kind, request, summary, options) {
  const job = createQueuedJob(workspaceRoot, { kind, request, summary });

  if (options.background) {
    spawnBackgroundWorker(workspaceRoot, job.id, SCRIPT_PATH);
    return {
      json: { started: true, jobId: job.id, kind, logFile: job.logFile },
      text: renderBackgroundStarted(job)
    };
  }

  const onProgress = (event) => appendLogLine(job.logFile, event?.text ?? String(event));
  const { execution, rendered } = await runTrackedJob(workspaceRoot, job, async () => {
    const jobExecution = await runRequest(request, { onProgress });
    return { execution: jobExecution, rendered: renderTaskResult(jobExecution), summary };
  });

  process.exitCode = execution.exitStatus;
  return { json: { jobId: job.id, kind, ...execution }, text: rendered };
}

async function handleDelegate(kind, options, positionals) {
  const cwd = resolveCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const userPrompt = buildPrompt(positionals, options["prompt-file"], cwd);
  if (!userPrompt) {
    throw new Error(`Provide a prompt to send to Kimi for the ${kind === "reason" ? "reasoning" : "task"} request.`);
  }

  // Reasoning runs default to Kimi K3; task runs defer to the kimi CLI's own
  // configured default. An explicit --model always wins.
  const model = options.model || (kind === "reason" ? KIMI_REASONING_MODEL : KIMI_DEFAULT_MODEL);
  const readOnly = kind === "reason" ? true : Boolean(options["read-only"]);
  const fresh = Boolean(options.fresh);
  const resumeLast = fresh ? false : Boolean(options["resume-last"]);
  const continueSession = fresh ? false : Boolean(options.continue);
  const prompt = kind === "reason" ? `${REASONING_PREAMBLE}\n\n${userPrompt}` : userPrompt;

  const request = { kind, cwd: workspaceRoot, model, prompt, readOnly, resumeLast, continueSession };
  const summary = `${kind}: ${summarize(userPrompt)}`;

  return runOrQueue(workspaceRoot, kind, request, summary, options);
}

async function handleReview(options) {
  const cwd = resolveCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const target = resolveReviewTarget(workspaceRoot, { base: options.base, scope: options.scope });
  const context = buildReviewContext(workspaceRoot, target);
  // Reviews default to Kimi K3 for deeper analysis; --model overrides.
  const model = options.model || KIMI_REASONING_MODEL;
  const prompt = `${REVIEW_INSTRUCTIONS}\n\n${context.label}\n\n${context.content}`;

  const request = {
    kind: "review",
    cwd: workspaceRoot,
    model,
    prompt,
    readOnly: true,
    resumeLast: false,
    continueSession: false
  };
  const summary = `review: ${context.summary}`;

  return runOrQueue(workspaceRoot, "review", request, summary, options);
}

function attachProgress(job) {
  return { ...job, progressPreview: readJobProgressPreview(job.logFile) };
}

async function waitForJobTerminal(workspaceRoot, jobId, timeoutMs) {
  const start = Date.now();
  for (;;) {
    const job = resolveJobForStatus(workspaceRoot, jobId, listJobs(workspaceRoot));
    if (job.status !== "queued" && job.status !== "running") {
      return job;
    }
    if (Date.now() - start >= timeoutMs) {
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, STATUS_POLL_INTERVAL_MS));
  }
}

async function handleStatus(options, positionals) {
  const cwd = resolveCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobId = positionals[0];
  const timeoutMs = options["timeout-ms"] != null ? Number(options["timeout-ms"]) : DEFAULT_STATUS_WAIT_TIMEOUT_MS;

  if (jobId) {
    const job = options.wait
      ? await waitForJobTerminal(workspaceRoot, jobId, timeoutMs)
      : resolveJobForStatus(workspaceRoot, jobId, listJobs(workspaceRoot));
    const enriched = attachProgress(job);
    return { json: enriched, text: renderJobStatusReport(enriched) };
  }

  const jobs = sortJobsNewestFirst(filterJobsForSession(listJobs(workspaceRoot)));
  const limited = options.all ? jobs : jobs.slice(0, DEFAULT_STATUS_LIST_LIMIT);
  const enriched = limited.map((job) => (job.status === "queued" || job.status === "running" ? attachProgress(job) : job));
  const snapshot = { jobs: enriched, all: Boolean(options.all) };
  return { json: snapshot, text: renderStatusReport(snapshot) };
}

function handleResult(options, positionals) {
  const cwd = resolveCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobId = positionals[0];
  const indexJob = resolveJobForResult(workspaceRoot, jobId, listJobs(workspaceRoot));
  const stored = readStoredJob(workspaceRoot, indexJob.id) ?? indexJob;
  return { json: stored, text: renderResultReport(stored) };
}

function handleCancel(options, positionals) {
  const cwd = resolveCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobId = positionals[0];
  const job = resolveJobForCancel(workspaceRoot, jobId, listJobs(workspaceRoot));
  const updated = cancelJob(workspaceRoot, job);
  return { json: updated, text: renderCancelReport(updated) };
}

// INTERNAL: entry point for the detached background worker spawned by
// runOrQueue. Reads the stored request back off disk and runs it.
async function handleTaskWorker(options) {
  const cwd = resolveCwd(options);
  const jobId = options["job-id"];
  if (!jobId) {
    throw new Error("task-worker requires --job-id <id>.");
  }
  const stored = readStoredJob(cwd, jobId);
  if (!stored) {
    throw new Error(`No job record found for ${jobId} in ${cwd}.`);
  }

  await runTrackedJob(cwd, stored, async () => {
    const onProgress = (event) => appendLogLine(stored.logFile, event?.text ?? String(event));
    const execution = await runRequest(stored.request, { onProgress });
    return { execution, rendered: renderTaskResult(execution), summary: stored.summary };
  });

  return { json: { ok: true }, text: "" };
}

// INTERNAL: used by /kimi:task to offer "resume the last task?" prompts.
function handleTaskResumeCandidate(options) {
  const cwd = resolveCwd(options);
  const workspaceRoot = resolveWorkspaceRoot(cwd);
  const jobs = filterJobsForSession(sortJobsNewestFirst(listJobs(workspaceRoot)));
  const candidate = jobs.find((job) => job.kind === "task" && job.status === "completed");
  const data = candidate
    ? { available: true, jobId: candidate.id, summary: candidate.summary ?? null }
    : { available: false };
  return { json: data, text: renderResumeCandidate(data) };
}

async function dispatch(subcommand, options, positionals) {
  switch (subcommand) {
    case "setup":
      return handleSetup();
    case "task":
      return handleDelegate("task", options, positionals);
    case "reason":
      return handleDelegate("reason", options, positionals);
    case "review":
      return handleReview(options);
    case "status":
      return handleStatus(options, positionals);
    case "result":
      return handleResult(options, positionals);
    case "cancel":
      return handleCancel(options, positionals);
    case "task-worker":
      return handleTaskWorker(options);
    case "task-resume-candidate":
      return handleTaskResumeCandidate(options);
    default:
      throw new Error(
        `Unknown subcommand "${subcommand ?? ""}". Run one of: setup, task, reason, review, status, result, cancel.`
      );
  }
}

async function main() {
  const [subcommand, ...rest] = process.argv.slice(2);
  const { options, positionals } = parseArgs(rest, ARG_CONFIG);
  const result = await dispatch(subcommand, options, positionals);

  if (options.json) {
    process.stdout.write(`${JSON.stringify(result.json, null, 2)}\n`);
  } else if (result.text) {
    process.stdout.write(result.text.endsWith("\n") ? result.text : `${result.text}\n`);
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
