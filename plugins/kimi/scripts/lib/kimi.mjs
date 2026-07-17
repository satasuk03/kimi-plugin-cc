import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

import { directoryHasEntries } from "./fs.mjs";
import { binaryAvailable } from "./process.mjs";

// Empty means "don't pass -m", so the kimi CLI falls back to the default_model
// configured in its own config.toml. Hardcoding a specific alias here is
// fragile: Kimi renames its coding model between versions (e.g. kimi-k2.7-code
// -> kimi-code/kimi-for-coding), which breaks every invocation with a
// "Model ... is not configured" error. Deferring to Kimi's own default keeps
// the plugin working across versions; users can still override with --model.
export const KIMI_DEFAULT_MODEL = "";

// Read-only deep-analysis runs (reason + review) default to Kimi K3 via the
// `kimi-code/k3` alias the Kimi Code managed service writes on login. Unlike
// KIMI_DEFAULT_MODEL this is a deliberate pin: K3 is Moonshot's strongest
// reasoning model, and these jobs are where model quality matters most.
// `--model <id>` still overrides. If the alias is missing (older CLI or a
// non-managed provider), run `kimi upgrade` / `kimi login`, check
// `kimi provider list`, or pass --model explicitly.
export const KIMI_REASONING_MODEL = "kimi-code/k3";

export const READ_ONLY_PREAMBLE =
  "Operate in READ-ONLY mode. Do NOT modify, create, or delete any files, and do NOT run mutating commands. Investigate and report only.";

export const REASONING_PREAMBLE =
  "Think step by step like a principal engineer performing deep analysis. Focus on architecture, tradeoffs, root causes, and risk. Do not write or edit code; produce a reasoned written analysis with concrete recommendations.";

// Best-effort local check for whether the `kimi` binary is on PATH. No
// network calls; just `kimi --version`.
export function getKimiAvailability() {
  const result = binaryAvailable("kimi", ["--version"]);
  const versionMatch = result.detail.match(/\d+\.\d+\.\d+[\w.-]*/);
  return {
    available: result.available,
    version: result.available && versionMatch ? versionMatch[0] : null,
    detail: result.detail
  };
}

// Best-effort, NO network auth check: MOONSHOT_API_KEY, or a non-empty
// ~/.kimi-code (or $KIMI_CODE_HOME) config directory.
export function getKimiAuthStatus() {
  if (process.env.MOONSHOT_API_KEY) {
    return { authenticated: true, method: "api-key", detail: "MOONSHOT_API_KEY is set." };
  }

  const configDir = process.env.KIMI_CODE_HOME || path.join(os.homedir(), ".kimi-code");
  if (directoryHasEntries(configDir)) {
    return { authenticated: true, method: "cli-config", detail: `Found kimi config at ${configDir}.` };
  }

  return {
    authenticated: false,
    method: "unknown",
    detail: "No MOONSHOT_API_KEY and no kimi config found. Run `kimi login` or set MOONSHOT_API_KEY."
  };
}

// Runs a single headless `kimi -p "<prompt>"` invocation and resolves once
// the process exits. stdout is the assistant reply; stderr is streamed line
// by line to onProgress. Honors an AbortSignal by terminating the child.
export function runKimiTask({
  cwd,
  prompt,
  model = KIMI_DEFAULT_MODEL,
  readOnly = false,
  resumeLast = false,
  continueSession = false,
  onProgress,
  signal,
  env
} = {}) {
  return new Promise((resolve, reject) => {
    const effectivePrompt = readOnly ? `${READ_ONLY_PREAMBLE}\n\n${prompt}` : prompt;
    const args = ["-p", effectivePrompt];
    if (model) {
      args.push("-m", model);
    }
    if (resumeLast || continueSession) {
      args.push("-c");
    }

    // NOT detached: kimi stays in the caller's process group. For a background
    // job the caller is the detached task-worker (a group leader), so cancelJob's
    // `kill(-workerPid)` reaches kimi and any tool subprocesses it spawned. If
    // kimi detached into its own group here, a background cancel would orphan it.
    const child = spawn("kimi", args, { cwd, env: env ?? process.env });

    let finalMessage = "";
    let stderrText = "";
    let stderrBuffer = "";
    let settled = false;

    function killChild() {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already gone.
      }
    }

    function onAbort() {
      killChild();
    }

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener("abort", onAbort);
      }
    }

    function cleanup() {
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    }

    child.stdout.on("data", (chunk) => {
      finalMessage += chunk.toString("utf8");
    });

    child.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      stderrText += text;
      stderrBuffer += text;
      let newlineIndex = stderrBuffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = stderrBuffer.slice(0, newlineIndex).trim();
        stderrBuffer = stderrBuffer.slice(newlineIndex + 1);
        if (line) {
          onProgress?.({ type: "progress", text: line });
        }
        newlineIndex = stderrBuffer.indexOf("\n");
      }
    });

    child.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (error.code === "ENOENT") {
        reject(new Error("kimi CLI not found. Install it with `npm install -g @moonshot-ai/kimi-code`."));
        return;
      }
      reject(error);
    });

    child.on("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (stderrBuffer.trim()) {
        onProgress?.({ type: "progress", text: stderrBuffer.trim() });
      }
      resolve({
        status: code === 0 ? "completed" : "failed",
        exitStatus: code === 0 ? 0 : 1,
        finalMessage: finalMessage.trim(),
        stderrText,
        command: `kimi ${args.join(" ")}`
      });
    });
  });
}
