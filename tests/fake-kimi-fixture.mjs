#!/usr/bin/env node
// A fake `kimi` binary for tests. No network, no real model calls.
// - `kimi --version` prints a fixed version string and exits 0.
// - `kimi -p <prompt> [-m <model>] [-c]` echoes a deterministic reply to
//   stdout, a progress line to stderr, and exits 0.
// - `kimi -p <prompt containing "__HANG__">` never exits, so tests can
//   exercise AbortSignal-driven process-group kills.
const args = process.argv.slice(2);

if (args.includes("--version")) {
  process.stdout.write("kimi 0.0.0-fake\n");
  process.exit(0);
}

const promptIndex = args.indexOf("-p");
if (promptIndex !== -1) {
  const prompt = args[promptIndex + 1] ?? "";
  const modelIndex = args.indexOf("-m");
  const model = modelIndex !== -1 ? args[modelIndex + 1] : null;
  const continued = args.includes("-c");

  process.stderr.write(`fake-kimi: starting (model=${model ?? "default"}, continue=${continued})\n`);

  if (prompt.includes("__HANG__")) {
    // Stay alive until killed, to let tests verify abort/SIGTERM behavior.
    setInterval(() => {}, 1000);
  } else {
    process.stdout.write(`FAKE-REPLY: ${prompt}`);
    process.exit(0);
  }
} else {
  process.stderr.write(`fake-kimi: unknown invocation: ${args.join(" ")}\n`);
  process.exit(1);
}
