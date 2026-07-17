<p align="center">
  <img src="docs/header.png" alt="kimi-plugin-cc — Kimi inside Claude Code: delegate coding tasks and deep reasoning, right from your terminal" width="100%">
</p>

# kimi-plugin-cc

Use Kimi from inside Claude Code to delegate coding tasks and deep reasoning.

This plugin wraps the official [`kimi` CLI](https://github.com/MoonshotAI/kimi-code)
(`@moonshot-ai/kimi-code`) so you can hand off work to Kimi without leaving your
Claude Code session.

## What You Get

Slash commands:

- `/kimi:setup` — check that the `kimi` CLI is installed and authenticated
- `/kimi:task` — delegate a coding/implementation/exploration task to Kimi
- `/kimi:reason` — ask Kimi for deep, read-only reasoning (architecture, debugging, tradeoffs)
- `/kimi:review` — read-only code review of your local git changes
- `/kimi:status` — check on running/recent background jobs
- `/kimi:result` — print the stored result of a finished job
- `/kimi:cancel` — cancel a running background job

Subagents (visible in `/agents` after install):

- `kimi:kimi-worker` — Sonnet-orchestrated forwarder used by `/kimi:task` to hand
  off write-capable coding and exploration work to Kimi
- `kimi:kimi-reasoner` — Opus-orchestrated forwarder used by `/kimi:reason` to hand
  off deep, read-only reasoning to Kimi

## How It Works

kimi-plugin-cc follows a "sonnet workers / opus reasoning" philosophy for how it
orchestrates calls into Kimi:

- **Worker tasks** — writing code, running exploratory changes, implementing a
  fix — are routed through the `kimi-worker` subagent, which Claude Code
  orchestrates with **Sonnet**. This keeps the overhead of deciding what to ask
  Kimi cheap, since the actual work happens inside Kimi itself. `kimi-worker` is
  write-capable by default: Kimi may edit files in your working tree.
- **Deep reasoning** — architecture questions, hard debugging, weighing
  tradeoffs — is routed through the `kimi-reasoner` subagent, orchestrated with
  **Opus** for higher-quality judgment about what to ask and how to interpret
  the answer. `kimi-reasoner` is always **read-only**: Kimi will investigate and
  report, but it will not modify, create, or delete files.
- Both subagents are thin forwarders. They call into Kimi with a single `Bash`
  invocation and return Kimi's reply verbatim — they do not do independent work
  themselves.

Underneath both paths, the plugin shells out to the `kimi` CLI
(`kimi -p "<prompt>"`). Model routing is split by job type:

- **Tasks** (`/kimi:task`) do not force a model, so Kimi uses whatever
  `default_model` is set in your `kimi` config — this keeps the plugin
  working even as Kimi renames its coding model between versions.
- **Reasoning and reviews** (`/kimi:reason`, `/kimi:review`) default to
  **Kimi K3** (`kimi-code/k3`), Moonshot's strongest reasoning model, since
  these read-only deep-analysis jobs benefit from it most.

You can override the model on any command with `--model <id>`, using whatever
model alias your `kimi` config defines (see `kimi provider list`). The
`kimi-code/k3` alias is configured automatically by the Kimi Code managed
service; on an older CLI, run `kimi upgrade` and `kimi login` to pick it up.

## Requirements

- **Node.js 18.18 or later** to run the plugin's own scripts (Node.js 22 or
  later is required to run the `kimi` CLI itself).
- **The `kimi` CLI**, installed globally:

  ```bash
  npm install -g @moonshot-ai/kimi-code
  ```

- **A Moonshot/Kimi account.** Authenticate with either:

  ```bash
  kimi login
  ```

  or by setting the `MOONSHOT_API_KEY` environment variable.

## Install

Add the marketplace in Claude Code:

```bash
/plugin marketplace add satasuk03/kimi-plugin-cc
```

Install the plugin:

```bash
/plugin install kimi@kimi-plugin-cc
```

Reload plugins:

```bash
/reload-plugins
```

Then run:

```bash
/kimi:setup
```

`/kimi:setup` reports whether Kimi is installed and authenticated. If the
`kimi` CLI is missing and npm is available, it can offer to install it for you.
If Kimi is installed but not logged in yet, it will tell you to run:

```bash
!kimi login
```

## Usage

### `/kimi:setup`

Checks whether the `kimi` CLI is available and authenticated, and reports
readiness.

```bash
/kimi:setup
/kimi:setup --json
```

If `kimi` is missing and npm is available, it can offer to run
`npm install -g @moonshot-ai/kimi-code` for you. If `kimi` is installed but
unauthenticated, it will tell you to run `!kimi login`.

### `/kimi:task`

Hands a task to Kimi through the `kimi:kimi-worker` subagent. Write-capable by
default — Kimi may edit files in your working tree while doing the task.

```bash
/kimi:task implement pagination for the /users endpoint
/kimi:task --read-only investigate why the build is failing
/kimi:task --model kimi-code/kimi-for-coding fix the flaky test
/kimi:task --background refactor the auth module
/kimi:task --wait tidy up the error handling in src/api
/kimi:task --resume apply the fix we discussed last time
/kimi:task --fresh start a brand new task, ignoring any prior session
```

- `--background` starts the task as a background job and returns immediately;
  `--wait` runs it in the foreground and waits for completion (foreground is
  the default when neither flag is passed).
- `--read-only` prevents Kimi from modifying, creating, or deleting files.
- `--model <id>` overrides the default model. When omitted, Kimi uses the
  `default_model` from your `kimi` config.
- `--resume` continues the most recent Kimi session for this task; `--fresh`
  forces a brand-new session. If you omit both, the plugin can offer to
  continue the latest task session for this workspace.

You can also just ask for work to be delegated to Kimi in plain language and
Claude Code will invoke `kimi-worker` on your behalf.

### `/kimi:reason`

Asks Kimi for deep, read-only reasoning through the `kimi:kimi-reasoner`
subagent — architecture questions, hard debugging, and tradeoff analysis
without touching any files.

```bash
/kimi:reason should we split this service into two microservices?
/kimi:reason --model kimi-code/kimi-for-coding why might this query be slow?
/kimi:reason --background do a deep audit of our retry/backoff strategy
/kimi:reason --resume continue the analysis from the last session
```

Supports the same background/model/session flags as `/kimi:task`
(`--background`/`--wait`, `--model`, `--resume`/`--fresh`), but is always
read-only: Kimi will investigate and report, never edit. Reasoning runs on
Kimi K3 (`kimi-code/k3`) by default; pass `--model <id>` to use a different
model.

### `/kimi:review`

Runs a read-only Kimi review of your local git changes.

```bash
/kimi:review
/kimi:review --base main
/kimi:review --background
/kimi:review --wait
```

Use `--base <ref>` to review your branch against a base ref instead of your
working tree. It supports `--background` and `--wait`, and `--model <id>` to
override the default model (Kimi K3, `kimi-code/k3`). This command never
modifies your files.

### `/kimi:status`

Shows running and recent Kimi jobs.

```bash
/kimi:status
/kimi:status task-abc123
/kimi:status --all
/kimi:status --wait
```

### `/kimi:result`

Prints the stored final output for a finished job.

```bash
/kimi:result
/kimi:result task-abc123
```

### `/kimi:cancel`

Cancels an active background Kimi job.

```bash
/kimi:cancel
/kimi:cancel task-abc123
```

## Background Jobs

`--background` starts a task, reason, or review job and hands you back a job
id right away instead of blocking your session. Use `/kimi:status` to check
whether a job is queued, running, completed, failed, or cancelled; use
`/kimi:result` to print the final stored output once it's done; and use
`/kimi:cancel` to stop a job that's still running. `--wait` is the opposite of
`--background`: it runs the same job but blocks in the foreground until it
finishes.
