import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGIN_ROOT = path.join(REPO_ROOT, "plugins", "kimi");

// Minimal YAML frontmatter extractor: good enough for the flat
// key: value / key: [a, b] / key:\n  - a\n  - b shapes used by command and
// agent markdown frontmatter. Not a general YAML parser.
function extractFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  return match ? parseSimpleYaml(match[1]) : null;
}

function stripQuotes(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

function parseSimpleYaml(block) {
  const result = {};
  let currentKey = null;

  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine.trim()) {
      continue;
    }

    const listItemMatch = rawLine.match(/^\s*-\s+(.*)$/);
    if (listItemMatch && currentKey) {
      result[currentKey] = Array.isArray(result[currentKey]) ? result[currentKey] : [];
      result[currentKey].push(stripQuotes(listItemMatch[1].trim()));
      continue;
    }

    const kvMatch = rawLine.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kvMatch) {
      const [, key, rawValue] = kvMatch;
      currentKey = key;
      const value = rawValue.trim();
      if (!value) {
        result[key] = null;
      } else if (value.startsWith("[") && value.endsWith("]")) {
        result[key] = value
          .slice(1, -1)
          .split(",")
          .map((item) => stripQuotes(item.trim()))
          .filter(Boolean);
      } else {
        result[key] = stripQuotes(value);
      }
    }
  }

  return result;
}

test("scripts/kimi-companion.mjs exists", () => {
  const scriptPath = path.join(PLUGIN_ROOT, "scripts", "kimi-companion.mjs");
  assert.ok(fs.existsSync(scriptPath), `missing ${scriptPath}`);
});

test("plugin.json parses as JSON and has required fields", () => {
  const pluginJsonPath = path.join(PLUGIN_ROOT, ".claude-plugin", "plugin.json");
  assert.ok(fs.existsSync(pluginJsonPath), `missing ${pluginJsonPath}`);

  const pluginJson = JSON.parse(fs.readFileSync(pluginJsonPath, "utf8"));
  assert.equal(pluginJson.name, "kimi");
  assert.ok(pluginJson.version, "plugin.json is missing a version");
  assert.ok(pluginJson.description, "plugin.json is missing a description");
});

test("marketplace.json parses as JSON and has required fields", () => {
  const marketplaceJsonPath = path.join(REPO_ROOT, ".claude-plugin", "marketplace.json");
  assert.ok(fs.existsSync(marketplaceJsonPath), `missing ${marketplaceJsonPath}`);

  const marketplaceJson = JSON.parse(fs.readFileSync(marketplaceJsonPath, "utf8"));
  assert.equal(marketplaceJson.name, "kimi-plugin-cc");
  assert.ok(marketplaceJson.owner, "marketplace.json is missing owner");
  assert.ok(Array.isArray(marketplaceJson.plugins) && marketplaceJson.plugins.length > 0);
  const kimiEntry = marketplaceJson.plugins.find((entry) => entry.name === "kimi");
  assert.ok(kimiEntry, "marketplace.json is missing the kimi plugin entry");
  assert.ok(kimiEntry.source, "kimi plugin entry is missing a source");
});

test("every command markdown file has frontmatter with a description", () => {
  const commandsDir = path.join(PLUGIN_ROOT, "commands");
  assert.ok(fs.existsSync(commandsDir), `missing ${commandsDir}`);

  const files = fs.readdirSync(commandsDir).filter((file) => file.endsWith(".md"));
  assert.ok(files.length > 0, "expected at least one command markdown file");

  for (const file of files) {
    const content = fs.readFileSync(path.join(commandsDir, file), "utf8");
    const frontmatter = extractFrontmatter(content);
    assert.ok(frontmatter, `${file} is missing YAML frontmatter`);
    assert.ok(
      typeof frontmatter.description === "string" && frontmatter.description.trim(),
      `${file} is missing a frontmatter description`
    );
  }
});

test("both agent markdown files have name, description, model, and tools frontmatter", () => {
  const agentsDir = path.join(PLUGIN_ROOT, "agents");

  for (const file of ["kimi-worker.md", "kimi-reasoner.md"]) {
    const filePath = path.join(agentsDir, file);
    assert.ok(fs.existsSync(filePath), `missing ${filePath}`);

    const content = fs.readFileSync(filePath, "utf8");
    const frontmatter = extractFrontmatter(content);
    assert.ok(frontmatter, `${file} is missing YAML frontmatter`);

    for (const key of ["name", "description", "model", "tools"]) {
      const value = frontmatter[key];
      const hasValue = Array.isArray(value) ? value.length > 0 : Boolean(value && String(value).trim());
      assert.ok(hasValue, `${file} is missing frontmatter field "${key}"`);
    }
  }
});
