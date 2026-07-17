import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { buildFakeKimiEnv, createTempDir } from "./helpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COMPANION_PATH = path.resolve(__dirname, "../plugins/kimi/scripts/kimi-companion.mjs");

// Runs the companion CLI end-to-end against the fake kimi binary, in a temp
// cwd with an isolated CLAUDE_PLUGIN_DATA state dir.
function runCompanion(args, { cwd } = {}) {
  const workDir = cwd ?? createTempDir("kimi-companion-cwd-");
  const pluginData = createTempDir("kimi-companion-data-");
  const { env } = buildFakeKimiEnv({ CLAUDE_PLUGIN_DATA: pluginData });

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [COMPANION_PATH, ...args], { cwd: workDir, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`companion exited with ${code}: ${stderr.trim()}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function runCompanionJson(args, options) {
  const { stdout } = await runCompanion([...args, "--json"], options);
  return JSON.parse(stdout);
}

// A minimal git repo with one committed file and a dirty working tree, so
// `review --scope working-tree` has a diff to send to the fake kimi.
function createTempGitRepo() {
  const repoDir = createTempDir("kimi-companion-repo-");
  const git = (args) => {
    const result = spawnSync("git", args, { cwd: repoDir, encoding: "utf8" });
    if (result.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
    }
  };

  git(["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(repoDir, "app.js"), "export const answer = 42;\n", "utf8");
  git(["add", "app.js"]);
  git(["-c", "user.email=test@example.com", "-c", "user.name=Test", "commit", "-q", "-m", "initial"]);
  fs.writeFileSync(path.join(repoDir, "app.js"), "export const answer = 43;\n", "utf8");
  return repoDir;
}

test("reason defaults to Kimi K3 when no --model is given", async () => {
  const result = await runCompanionJson(["reason", "weigh the tradeoffs of this design"]);

  assert.equal(result.kind, "reason");
  assert.equal(result.status, "completed");
  assert.ok(
    result.command.includes(" -m kimi-code/k3"),
    `expected "-m kimi-code/k3" in command: ${result.command}`
  );
});

test("reason honors an explicit --model override", async () => {
  const result = await runCompanionJson(["reason", "--model", "kimi-code/kimi-for-coding", "weigh the tradeoffs"]);

  assert.equal(result.status, "completed");
  assert.ok(
    result.command.includes(" -m kimi-code/kimi-for-coding"),
    `expected "-m kimi-code/kimi-for-coding" in command: ${result.command}`
  );
  assert.ok(!result.command.includes("kimi-code/k3"), `unexpected K3 in command: ${result.command}`);
});

test("task leaves the model unset so kimi uses its configured default", async () => {
  const result = await runCompanionJson(["task", "tidy the error handling"]);

  assert.equal(result.kind, "task");
  assert.equal(result.status, "completed");
  assert.ok(!result.command.includes(" -m "), `expected no -m flag in command: ${result.command}`);
});

test("review defaults to Kimi K3 when no --model is given", async () => {
  const repoDir = createTempGitRepo();
  const result = await runCompanionJson(["review", "--scope", "working-tree"], { cwd: repoDir });

  assert.equal(result.kind, "review");
  assert.equal(result.status, "completed");
  assert.ok(
    result.command.includes(" -m kimi-code/k3"),
    `expected "-m kimi-code/k3" in command: ${result.command}`
  );
});

test("review honors an explicit --model override", async () => {
  const repoDir = createTempGitRepo();
  const result = await runCompanionJson(
    ["review", "--scope", "working-tree", "--model", "kimi-code/kimi-for-coding"],
    { cwd: repoDir }
  );

  assert.equal(result.status, "completed");
  assert.ok(
    result.command.includes(" -m kimi-code/kimi-for-coding"),
    `expected "-m kimi-code/kimi-for-coding" in command: ${result.command}`
  );
});
