import assert from "node:assert/strict";
import { test } from "node:test";

import {
  renderBackgroundStarted,
  renderCancelReport,
  renderJobStatusReport,
  renderResultReport,
  renderResumeCandidate,
  renderSetupReport,
  renderStatusReport,
  renderTaskResult
} from "../plugins/kimi/scripts/lib/render.mjs";

test("renderSetupReport shows ready status and next steps", () => {
  const text = renderSetupReport({
    available: false,
    version: null,
    kimiDetail: "not found",
    authenticated: false,
    authMethod: "unknown",
    authDetail: "No MOONSHOT_API_KEY and no kimi config found.",
    ready: false,
    nextSteps: ["Install the kimi CLI: npm install -g @moonshot-ai/kimi-code"]
  });

  assert.match(text, /Status: needs attention/);
  assert.match(text, /not found/);
  assert.match(text, /npm install -g @moonshot-ai\/kimi-code/);
});

test("renderSetupReport shows ready status with no next steps", () => {
  const text = renderSetupReport({
    available: true,
    version: "0.0.0-fake",
    kimiDetail: "kimi 0.0.0-fake",
    authenticated: true,
    authMethod: "api-key",
    authDetail: "MOONSHOT_API_KEY is set.",
    ready: true,
    nextSteps: []
  });

  assert.match(text, /Status: ready/);
  assert.match(text, /authenticated via api-key/);
  assert.doesNotMatch(text, /Next steps/);
});

test("renderBackgroundStarted mentions the job id and status command", () => {
  const text = renderBackgroundStarted({ id: "task-abc123", kind: "task" });
  assert.match(text, /task-abc123/);
  assert.match(text, /\/kimi:status task-abc123/);
});

test("renderTaskResult returns the final message verbatim", () => {
  const text = renderTaskResult({
    status: "completed",
    exitStatus: 0,
    finalMessage: "Fixed the bug in src/index.js.",
    stderrText: ""
  });
  assert.equal(text, "Fixed the bug in src/index.js.\n");
});

test("renderTaskResult falls back to a message when kimi returns nothing", () => {
  const text = renderTaskResult({ status: "failed", exitStatus: 1, finalMessage: "", stderrText: "boom" });
  assert.match(text, /did not return a final message/);
  assert.match(text, /boom/);
});

test("renderResultReport prefers the stored rendered output", () => {
  const text = renderResultReport({ id: "job-1", status: "completed", rendered: "All good.\n" });
  assert.equal(text, "All good.\n");
});

test("renderResultReport falls back to a status summary", () => {
  const text = renderResultReport({ id: "job-1", status: "failed", errorMessage: "kimi CLI not found." });
  assert.match(text, /# Kimi Result: job-1/);
  assert.match(text, /Status: failed/);
  assert.match(text, /kimi CLI not found\./);
});

test("renderJobStatusReport includes progress preview lines", () => {
  const text = renderJobStatusReport({
    id: "job-1",
    kind: "task",
    status: "running",
    phase: "running",
    summary: "task: fix the bug",
    progressPreview: ["thinking...", "reading src/index.js"]
  });
  assert.match(text, /Job: job-1/);
  assert.match(text, /Status: running/);
  assert.match(text, /thinking\.\.\./);
  assert.match(text, /\/kimi:cancel job-1/);
});

test("renderJobStatusReport points at result for finished jobs", () => {
  const text = renderJobStatusReport({ id: "job-1", kind: "task", status: "completed", phase: "done" });
  assert.match(text, /\/kimi:result job-1/);
});

test("renderStatusReport lists jobs and hints at --all", () => {
  const text = renderStatusReport({
    jobs: [{ id: "job-1", kind: "task", status: "running", phase: "running", summary: "fix bug" }],
    all: false
  });
  assert.match(text, /job-1 \| task \| running \| running \| fix bug/);
  assert.match(text, /Pass --all/);
});

test("renderStatusReport reports no jobs recorded yet", () => {
  const text = renderStatusReport({ jobs: [], all: false });
  assert.match(text, /No jobs recorded yet\./);
});

test("renderCancelReport confirms cancellation", () => {
  const text = renderCancelReport({ id: "job-1", kind: "review" });
  assert.equal(text, "Cancelled job-1 (review).\n");
});

test("renderResumeCandidate reports availability with summary", () => {
  const text = renderResumeCandidate({ available: true, jobId: "task-1", summary: "task: add tests" });
  assert.match(text, /task-1/);
  assert.match(text, /add tests/);
});

test("renderResumeCandidate reports when nothing is resumable", () => {
  const text = renderResumeCandidate({ available: false });
  assert.match(text, /No resumable Kimi task found/);
});
