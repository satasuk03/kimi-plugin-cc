import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const FIXTURE_PATH = path.join(__dirname, "fake-kimi-fixture.mjs");

export function createTempDir(prefix = "kimi-companion-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// Creates a temp directory containing an executable shim named `kimi` that
// simply execs our fake-kimi-fixture.mjs with the same argv. Prepend the
// returned dir to PATH (or pass it via runKimiTask's `env` option) to make
// `spawn("kimi", ...)` resolve to the fixture.
export function createFakeKimiBinDir() {
  const binDir = createTempDir("kimi-fake-bin-");
  const shimPath = path.join(binDir, "kimi");
  const shimScript = `#!/bin/sh\nexec node "${FIXTURE_PATH}" "$@"\n`;
  fs.writeFileSync(shimPath, shimScript, { mode: 0o755 });
  fs.chmodSync(shimPath, 0o755);
  return binDir;
}

// Builds an env object (based on process.env) whose PATH is prefixed with
// the fake kimi bin dir, suitable for passing as runKimiTask's `env` option.
export function buildFakeKimiEnv(overrides = {}) {
  const binDir = createFakeKimiBinDir();
  return {
    binDir,
    env: {
      ...process.env,
      PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}`,
      ...overrides
    }
  };
}

// Builds an env object with a PATH that deliberately excludes any `kimi`
// binary, for exercising the ENOENT ("kimi CLI not found") path.
export function buildMissingKimiEnv(overrides = {}) {
  const emptyDir = createTempDir("kimi-missing-bin-");
  return {
    env: {
      ...process.env,
      PATH: emptyDir,
      ...overrides
    }
  };
}
