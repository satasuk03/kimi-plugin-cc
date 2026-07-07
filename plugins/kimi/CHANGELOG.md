# Changelog

## 0.1.0

Initial release.

- `/kimi:setup` — check local Kimi CLI availability and authentication, with an optional install prompt.
- `/kimi:task` — delegate a coding task to the `kimi-worker` subagent (write-capable by default).
- `/kimi:reason` — delegate deep reasoning, architecture, or hard debugging analysis to the `kimi-reasoner` subagent (read-only).
- `/kimi:review` — read-only Kimi code review of local git changes.
- `/kimi:status`, `/kimi:result`, `/kimi:cancel` — inspect and manage background Kimi jobs for this repository.
