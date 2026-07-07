import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { buildFakeKimiEnv, buildMissingKimiEnv, createTempDir } from "./helpers.mjs";
import {
  KIMI_DEFAULT_MODEL,
  READ_ONLY_PREAMBLE,
  getKimiAuthStatus,
  getKimiAvailability,
  runKimiTask
} from "../plugins/kimi/scripts/lib/kimi.mjs";

// getKimiAvailability()/getKimiAuthStatus() read process.env directly (per
// spec they take no arguments), so these tests mutate and restore process.env.
function withEnv(patch, run) {
  const previous = {};
  for (const key of Object.keys(patch)) {
    previous[key] = process.env[key];
  }
  Object.assign(process.env, patch);
  try {
    return run();
  } finally {
    for (const key of Object.keys(patch)) {
      if (previous[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous[key];
      }
    }
  }
}

test("KIMI_DEFAULT_MODEL matches the spec", () => {
  assert.equal(KIMI_DEFAULT_MODEL, "kimi-k2.7-code");
});

test("getKimiAvailability reports available:true when the fake kimi is on PATH", () => {
  const { env } = buildFakeKimiEnv();
  withEnv({ PATH: env.PATH }, () => {
    const result = getKimiAvailability();
    assert.equal(result.available, true);
    assert.equal(result.version, "0.0.0-fake");
    assert.match(result.detail, /kimi 0\.0\.0-fake/);
  });
});

test("getKimiAvailability reports available:false when kimi is not on PATH", () => {
  const { env } = buildMissingKimiEnv();
  withEnv({ PATH: env.PATH }, () => {
    const result = getKimiAvailability();
    assert.equal(result.available, false);
    assert.equal(result.version, null);
  });
});

test("getKimiAuthStatus reports api-key auth when MOONSHOT_API_KEY is set", () => {
  withEnv({ MOONSHOT_API_KEY: "sk-test-123", KIMI_CODE_HOME: "" }, () => {
    const result = getKimiAuthStatus();
    assert.equal(result.authenticated, true);
    assert.equal(result.method, "api-key");
  });
});

test("getKimiAuthStatus reports cli-config auth when a populated config dir exists", () => {
  const configDir = createTempDir("kimi-code-home-");
  fs.writeFileSync(path.join(configDir, "config.json"), "{}\n", "utf8");

  withEnv({ MOONSHOT_API_KEY: "", KIMI_CODE_HOME: configDir }, () => {
    const result = getKimiAuthStatus();
    assert.equal(result.authenticated, true);
    assert.equal(result.method, "cli-config");
  });
});

test("getKimiAuthStatus reports not authenticated when nothing is configured", () => {
  const emptyDir = createTempDir("kimi-code-home-empty-");

  withEnv({ MOONSHOT_API_KEY: "", KIMI_CODE_HOME: emptyDir }, () => {
    const result = getKimiAuthStatus();
    assert.equal(result.authenticated, false);
    assert.match(result.detail, /kimi login/);
  });
});

test("runKimiTask returns the fake reply, honoring model and continue flags", async () => {
  const { env } = buildFakeKimiEnv();
  const cwd = createTempDir("kimi-task-cwd-");
  const progress = [];

  const execution = await runKimiTask({
    cwd,
    prompt: "fix the bug",
    model: "kimi-k2.7-code-highspeed",
    resumeLast: true,
    env,
    onProgress: (event) => progress.push(event)
  });

  assert.equal(execution.status, "completed");
  assert.equal(execution.exitStatus, 0);
  assert.equal(execution.finalMessage, "FAKE-REPLY: fix the bug");
  assert.match(execution.command, /-m kimi-k2\.7-code-highspeed/);
  assert.match(execution.command, /-c/);
  assert.ok(progress.length > 0);
  assert.match(progress[0].text, /model=kimi-k2\.7-code-highspeed, continue=true/);
});

test("runKimiTask prepends READ_ONLY_PREAMBLE when readOnly is true", async () => {
  const { env } = buildFakeKimiEnv();
  const cwd = createTempDir("kimi-task-cwd-");

  const execution = await runKimiTask({ cwd, prompt: "investigate the crash", readOnly: true, env });

  assert.ok(execution.finalMessage.includes(READ_ONLY_PREAMBLE));
  assert.ok(execution.finalMessage.includes("investigate the crash"));
});

test("runKimiTask rejects clearly when the kimi binary is missing", async () => {
  const { env } = buildMissingKimiEnv();
  const cwd = createTempDir("kimi-task-cwd-");

  await assert.rejects(runKimiTask({ cwd, prompt: "hello", env }), /kimi CLI not found/);
});

test("runKimiTask honors an AbortSignal by killing the child", async () => {
  const { env } = buildFakeKimiEnv();
  const cwd = createTempDir("kimi-task-cwd-");
  const controller = new AbortController();

  const promise = runKimiTask({ cwd, prompt: "__HANG__ please wait", env, signal: controller.signal });
  setTimeout(() => controller.abort(), 200);

  const execution = await promise;
  assert.equal(execution.status, "failed");
});
