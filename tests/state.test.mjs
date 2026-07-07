import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { createTempDir } from "./helpers.mjs";
import {
  MAX_JOBS,
  generateJobId,
  listJobs,
  loadState,
  resolveJobFile,
  resolveJobLogFile,
  resolveStateDir,
  upsertJob,
  writeJobFile
} from "../plugins/kimi/scripts/lib/state.mjs";

// resolveStateDir/loadState/etc all read process.env.CLAUDE_PLUGIN_DATA at
// call time, so each test manages its own isolated data dir and restores
// the env var afterward.
function withIsolatedDataDir(run) {
  const dataDir = createTempDir("kimi-companion-data-");
  const previous = process.env.CLAUDE_PLUGIN_DATA;
  process.env.CLAUDE_PLUGIN_DATA = dataDir;
  try {
    return run(dataDir);
  } finally {
    if (previous === undefined) {
      delete process.env.CLAUDE_PLUGIN_DATA;
    } else {
      process.env.CLAUDE_PLUGIN_DATA = previous;
    }
  }
}

test("resolveStateDir is keyed by workspace slug + hash under CLAUDE_PLUGIN_DATA/state", () => {
  withIsolatedDataDir((dataDir) => {
    const workspace = createTempDir("kimi-companion-workspace-");
    const stateDir = resolveStateDir(workspace);
    assert.ok(stateDir.startsWith(path.join(dataDir, "state")));
    const slug = path.basename(workspace);
    const dirName = path.basename(stateDir);
    assert.match(dirName, new RegExp(`^${slug}-[0-9a-f]{16}$`));
  });
});

test("resolveStateDir falls back to os.tmpdir()/kimi-companion when CLAUDE_PLUGIN_DATA is unset", () => {
  const previous = process.env.CLAUDE_PLUGIN_DATA;
  delete process.env.CLAUDE_PLUGIN_DATA;
  try {
    const workspace = createTempDir("kimi-companion-workspace-");
    const stateDir = resolveStateDir(workspace);
    assert.ok(stateDir.includes(path.join("kimi-companion")));
  } finally {
    if (previous !== undefined) {
      process.env.CLAUDE_PLUGIN_DATA = previous;
    }
  }
});

test("loadState returns a default empty state when nothing is persisted yet", () => {
  withIsolatedDataDir(() => {
    const workspace = createTempDir("kimi-companion-workspace-");
    const state = loadState(workspace);
    assert.equal(state.version, 1);
    assert.deepEqual(state.jobs, []);
  });
});

test("upsertJob inserts new jobs and listJobs returns them", () => {
  withIsolatedDataDir(() => {
    const workspace = createTempDir("kimi-companion-workspace-");
    upsertJob(workspace, { id: "job-1", kind: "task", status: "queued" });
    const jobs = listJobs(workspace);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].id, "job-1");
    assert.equal(jobs[0].status, "queued");
    assert.ok(jobs[0].createdAt);
    assert.ok(jobs[0].updatedAt);
  });
});

test("upsertJob updates an existing job in place and bumps updatedAt", async () => {
  withIsolatedDataDir(() => {
    const workspace = createTempDir("kimi-companion-workspace-");
    upsertJob(workspace, { id: "job-1", kind: "task", status: "queued" });
    const firstUpdatedAt = listJobs(workspace)[0].updatedAt;
    upsertJob(workspace, { id: "job-1", status: "completed" });
    const jobs = listJobs(workspace);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].status, "completed");
    assert.ok(jobs[0].updatedAt >= firstUpdatedAt);
  });
});

test("generateJobId produces unique, prefixed ids", () => {
  const ids = new Set();
  for (let index = 0; index < 25; index += 1) {
    const id = generateJobId("task");
    assert.match(id, /^task-/);
    ids.add(id);
  }
  assert.equal(ids.size, 25);
});

test("state is capped at MAX_JOBS and prunes the oldest jobs' files", () => {
  withIsolatedDataDir(() => {
    const workspace = createTempDir("kimi-companion-workspace-");
    const total = MAX_JOBS + 5;

    for (let index = 0; index < total; index += 1) {
      const id = `job-${index}`;
      const logFile = resolveJobLogFile(workspace, id);
      // logFile must be recorded on the index entry itself -- that's what
      // saveState's pruning step reads to know which .log file to delete.
      upsertJob(workspace, { id, kind: "task", status: "completed", summary: `s${index}`, logFile });
      writeJobFile(workspace, id, { id, kind: "task", status: "completed", logFile });
      fs.writeFileSync(logFile, `log for ${id}\n`, "utf8");
    }

    const jobs = listJobs(workspace);
    assert.equal(jobs.length, MAX_JOBS);

    // The first 5 inserted jobs should have been pruned along with their files.
    for (let index = 0; index < 5; index += 1) {
      const id = `job-${index}`;
      assert.ok(!jobs.some((job) => job.id === id), `${id} should have been pruned from the index`);
      assert.ok(!fs.existsSync(resolveJobFile(workspace, id)), `${id}.json should have been deleted`);
      assert.ok(!fs.existsSync(resolveJobLogFile(workspace, id)), `${id}.log should have been deleted`);
    }

    // The most recently inserted job should survive with its files intact.
    const lastId = `job-${total - 1}`;
    assert.ok(jobs.some((job) => job.id === lastId));
    assert.ok(fs.existsSync(resolveJobFile(workspace, lastId)));
    assert.ok(fs.existsSync(resolveJobLogFile(workspace, lastId)));
  });
});
