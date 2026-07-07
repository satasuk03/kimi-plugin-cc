---
description: Delegate a coding task, investigation, or follow-up work to the Kimi worker subagent
argument-hint: "[--background|--wait] [--resume|--fresh] [--model <id>] [--read-only] [what Kimi should do]"
allowed-tools: Bash(node:*), AskUserQuestion, Agent
---

Invoke the `kimi:kimi-worker` subagent via the `Agent` tool (`subagent_type: "kimi:kimi-worker"`), forwarding the raw user request as the prompt.
`kimi:kimi-worker` is a subagent, not a skill — do not call `Skill(kimi:kimi-worker)` (no such skill) or `Skill(kimi:task)` (that re-enters this command and hangs the session). The command runs inline so the `Agent` tool stays in scope; forked general-purpose subagents do not expose it.
The final user-visible response must be Kimi's output verbatim.

Raw user request:
$ARGUMENTS

Execution mode:

- If the request includes `--background`, run the `kimi:kimi-worker` subagent in the background.
- If the request includes `--wait`, run the `kimi:kimi-worker` subagent in the foreground.
- If neither flag is present, default to foreground.
- `--background` and `--wait` are execution flags for Claude Code. Do not forward them to `task`, and do not treat them as part of the natural-language task text.
- `--model` and `--read-only` are runtime-selection flags. Preserve them for the forwarded `task` call, but do not treat them as part of the natural-language task text.
- If the request includes `--resume`, do not ask whether to continue. The user already chose.
- If the request includes `--fresh`, do not ask whether to continue. The user already chose.
- Otherwise, before starting Kimi, check for a resumable task thread from this Claude session by running:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/kimi-companion.mjs" task-resume-candidate --json
```

- If that helper reports `available: true`, use `AskUserQuestion` exactly once to ask whether to continue the current Kimi thread or start a new one.
- The two choices must be:
  - `Continue current Kimi thread`
  - `Start a new Kimi thread`
- If the user is clearly giving a follow-up instruction such as "continue", "keep going", "resume", "apply the top fix", or "dig deeper", put `Continue current Kimi thread (Recommended)` first.
- Otherwise put `Start a new Kimi thread (Recommended)` first.
- If the user chooses continue, add `--resume` before routing to the subagent.
- If the user chooses a new thread, add `--fresh` before routing to the subagent.
- If the helper reports `available: false`, do not ask. Route normally.

Operating rules:

- The subagent is a thin forwarder only. It should use one `Bash` call to invoke `node "${CLAUDE_PLUGIN_ROOT}/scripts/kimi-companion.mjs" task ...` and return that command's stdout as-is.
- Return the Kimi companion stdout verbatim to the user.
- Do not paraphrase, summarize, rewrite, or add commentary before or after it.
- Do not ask the subagent to inspect files, monitor progress, poll `/kimi:status`, fetch `/kimi:result`, call `/kimi:cancel`, summarize output, or do follow-up work of its own.
- Leave `--read-only` unset unless the user explicitly asks for read-only, investigation-only, or no-edits behavior.
- Leave the model unset unless the user explicitly asks for one. If they ask for the fast variant, map it to `kimi-k2.7-code-highspeed`.
- Leave `--resume` and `--fresh` in the forwarded request. The subagent handles that routing when it builds the `task` command.
- If the helper reports that Kimi is missing or unauthenticated, stop and tell the user to run `/kimi:setup`.
- If the user did not supply a request, ask what Kimi should investigate, build, or fix.
