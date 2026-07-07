import assert from "node:assert/strict";
import { test } from "node:test";

import { parseArgs, splitRawArgumentString } from "../plugins/kimi/scripts/lib/args.mjs";

const CONFIG = {
  valueOptions: ["model", "cwd", "job-id"],
  booleanOptions: ["json", "background", "read-only"],
  aliasMap: { C: "cwd" }
};

test("parseArgs collects positionals", () => {
  const { options, positionals } = parseArgs(["fix", "the", "bug"], CONFIG);
  assert.deepEqual(positionals, ["fix", "the", "bug"]);
  assert.deepEqual(options, {});
});

test("parseArgs handles boolean flags", () => {
  const { options } = parseArgs(["--json", "--background"], CONFIG);
  assert.equal(options.json, true);
  assert.equal(options.background, true);
});

test("parseArgs handles value flags with a following token", () => {
  const { options, positionals } = parseArgs(["do", "it", "--model", "kimi-code/kimi-for-coding"], CONFIG);
  assert.equal(options.model, "kimi-code/kimi-for-coding");
  assert.deepEqual(positionals, ["do", "it"]);
});

test("parseArgs handles inline --key=value", () => {
  const { options } = parseArgs(["--model=kimi-code/kimi-for-coding"], CONFIG);
  assert.equal(options.model, "kimi-code/kimi-for-coding");
});

test("parseArgs handles boolean flags with inline =false", () => {
  const { options } = parseArgs(["--json=false"], CONFIG);
  assert.equal(options.json, false);
});

test("parseArgs resolves short aliases to value options", () => {
  const { options } = parseArgs(["-C", "/tmp/some-repo"], CONFIG);
  assert.equal(options.cwd, "/tmp/some-repo");
});

test("parseArgs throws on missing value for a value option", () => {
  assert.throws(() => parseArgs(["--model"], CONFIG), /Missing value for --model/);
});

test("parseArgs treats unknown -- long flags as positionals", () => {
  const { positionals } = parseArgs(["--not-a-known-flag"], CONFIG);
  assert.deepEqual(positionals, ["--not-a-known-flag"]);
});

test("parseArgs passthrough after --", () => {
  const { options, positionals } = parseArgs(["--json", "--", "--model", "literal"], CONFIG);
  assert.equal(options.json, true);
  assert.deepEqual(positionals, ["--model", "literal"]);
});

test("parseArgs treats a bare - as a positional", () => {
  const { positionals } = parseArgs(["-"], CONFIG);
  assert.deepEqual(positionals, ["-"]);
});

test("splitRawArgumentString splits on whitespace", () => {
  assert.deepEqual(splitRawArgumentString("fix the bug"), ["fix", "the", "bug"]);
});

test("splitRawArgumentString honors quoted segments", () => {
  assert.deepEqual(splitRawArgumentString(`--model "kimi k2" fix it`), ["--model", "kimi k2", "fix", "it"]);
});

test("splitRawArgumentString honors backslash escapes", () => {
  assert.deepEqual(splitRawArgumentString(`say \\"hi\\"`), ['say', '"hi"']);
});

test("splitRawArgumentString collapses extra whitespace", () => {
  assert.deepEqual(splitRawArgumentString("  a   b  "), ["a", "b"]);
});
