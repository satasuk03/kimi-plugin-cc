# Changelog

## 0.2.0

Changed.

- `/kimi:reason` and `/kimi:review` now default to Kimi K3 (`kimi-code/k3`)
  for deeper analysis instead of deferring to the `kimi` CLI's configured
  `default_model`. `/kimi:task` is unchanged and still uses the CLI default.
  `--model <id>` overrides on every command. Requires a `kimi` CLI whose
  managed service exposes the `kimi-code/k3` alias — check with
  `kimi provider list`, and run `kimi upgrade` / `kimi login` if it is missing.

## 0.1.1

Fixed.

- No longer hard-codes the Kimi model id. The plugin now leaves the model unset
  by default so the `kimi` CLI uses the `default_model` from its own config.
  This fixes `Model "kimi-k2.7-code" is not configured` errors on Kimi versions
  that renamed the coding model (e.g. to `kimi-code/kimi-for-coding`). Override
  still works via `--model <id>`.

## 0.1.0

Initial release.

- `/kimi:setup` — check local Kimi CLI availability and authentication, with an optional install prompt.
- `/kimi:task` — delegate a coding task to the `kimi-worker` subagent (write-capable by default).
- `/kimi:reason` — delegate deep reasoning, architecture, or hard debugging analysis to the `kimi-reasoner` subagent (read-only).
- `/kimi:review` — read-only Kimi code review of local git changes.
- `/kimi:status`, `/kimi:result`, `/kimi:cancel` — inspect and manage background Kimi jobs for this repository.
