# claude-model-fallback-hooks

Zero-dependency Node.js hooks for Claude Code that alert you whenever Claude silently switches models or answers a turn with a different model than the one you requested.

## Why Both Hooks Are Needed

Claude Code can serve a response from a fallback model in two different ways:

1. **Session-level automatic switch (`PostModelSwitch` -> `model-fallback-notify.mjs`):**
   Fires when Claude Code changes the session model on its own (`source: "auto"`), including automatic recovery back to your requested model. Manual switches (`/model`, picker, SDK, resume) stay silent.
2. **One-turn overload fallback & subagents (`Stop` / `SubagentStop` -> `model-fallback-check.mjs`):**
   A single overloaded turn or a subagent can be answered by a different model without ever changing the session model. This hook reads the last 1 MiB of the JSONL transcript, compares `requestedModel` against `message.model` (ignoring equivalent `[1m]` and `-YYYYMMDD` spellings), deduplicates by entry UUID, and alerts you once per mismatch.

Each alert produces:
- An in-session `systemMessage` returned to Claude Code on stdout.
- A TSV line appended to `model-fallback.log`.
- On Windows, a non-blocking tray balloon notification (detached `powershell.exe`; silently skipped on macOS/Linux).

> Note: Default alert titles/text are in Spanish (`cambio automático de modelo`, `respondió con otro modelo`) and live in a single `report(...)` call in each script if you want to customize the wording.

## Installation

1. Copy `model-fallback-lib.mjs`, `model-fallback-check.mjs`, and `model-fallback-notify.mjs` into `~/.claude/hooks/` (or keep them in a cloned directory).
2. Add the hooks to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "PostModelSwitch": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/hooks/model-fallback-notify.mjs\""
          }
        ]
      }
    ],
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/hooks/model-fallback-check.mjs\""
          }
        ]
      }
    ],
    "SubagentStop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/hooks/model-fallback-check.mjs\""
          }
        ]
      }
    ]
  }
}
```

On Windows PowerShell/cmd, replace `$HOME` with `%USERPROFILE%` (for example, `node "%USERPROFILE%/.claude/hooks/model-fallback-notify.mjs"`).

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `MODEL_FALLBACK_LOG` | `<hook-dir>/model-fallback.log` | Path to the TSV audit log. |
| `MODEL_FALLBACK_STATE` | `<hook-dir>/model-fallback-seen.json` | Seen-UUID deduplication file for `model-fallback-check.mjs` (retains last 500 UUIDs). |
| `MODEL_FALLBACK_NOTIFY_TEST` | unset | Set to `1` to tag log entries as `test` and prefix alerts with `[prueba] `. |
| `MODEL_FALLBACK_RESULT_PATH` | unset | Optional path where E2E scripts write a JSON summary report. |

## Running the E2E Tests

Both E2E suites run hermetically using isolated temp directories on Linux, macOS, and Windows:

```bash
npm test
```

Or individually:
```bash
node model-fallback-check.e2e.mjs
node model-fallback-notify.e2e.mjs
```

See [FAILURE_MODES.md](FAILURE_MODES.md) for the complete C1-C10 and F1-F7 failure-mode matrix.

## License

MIT - see [LICENSE](LICENSE).
