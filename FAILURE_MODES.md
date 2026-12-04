# Failure Modes

Written before the implementation. Every item below has a concrete mitigation in the code and a matching E2E test case.

## `model-fallback-check.mjs` (`Stop` / `SubagentStop` transcript check)

| ID | Failure Mode | Mitigation | E2E Case |
| --- | --- | --- | --- |
| **C1** | Missing or unreadable transcript, or malformed stdin JSON | Exit `0` with zero stdout/stderr; never block Claude Code turn completion. | `C1-missing`, `C1-malformed-stdin` |
| **C2** | Huge transcript files (some exceed 512 MB) | Open file descriptor and read only the last 1 MiB (`TAIL_BYTES = 1024 * 1024`). | `C2-huge-tail`, `C2-beyond-tail` |
| **C3** | Partial first line from tail slicing or malformed JSONL lines | Drop the first partial line when `start > 0` and wrap per-line `JSON.parse` in `try/catch`. | `C3-C4-ignored`, `C2-huge-tail` |
| **C4** | Entries without `requestedModel` (older transcripts) or `<synthetic>` model markers | Skip any non-assistant entry, non-string model field, or `actual === "<synthetic>"`. | `C3-C4-ignored` |
| **C5** | Re-alerting on the same mismatch every turn | Persist the last 500 seen entry UUIDs in `model-fallback-seen.json` (`MODEL_FALLBACK_STATE`). | `C5-same-again` |
| **C6** | False positives on equivalent model spellings (`[1m]` suffix, `-YYYYMMDD` date suffix, case) | Normalize with `base(model)` before comparing `requested` vs `actual`. | `C6-spelling` |
| **C7** | Corrupt or unwritable state file | Catch read/write failures cleanly so the hook never fails (worst case: re-reports once). | `C7-corrupt-state` |
| **C8** | Subagent fallback hidden in sidechain transcript | On `SubagentStop`, read `agent_transcript_path` (falling back to `transcript_path`). | `C8-subagent` |
| **C9** | Slow hook delays Claude Code turn end | Bound read to 1 MiB, pre-filter lines before `JSON.parse`, and return well under 1 second. | Asserted `< 2000ms` across all cases |
| **C10** | Untrusted or injection payloads inside model IDs reaching PowerShell / logs / messages | Validate every emitted token against `/^[A-Za-z0-9._:\[\]\/-]{1,80}$/`, replacing anything else with `?`, and pass notification text via env vars rather than shell interpolation. | `C10-unsafe-id` |

## `model-fallback-notify.mjs` (`PostModelSwitch` session switch check)

| ID | Failure Mode | Mitigation | E2E Case |
| --- | --- | --- | --- |
| **F1** | User-initiated switch (`picker`, `command`, `sdk`, `resume`) spams alerts | Exit silently unless `input.source === "auto"`. | `F1-picker`, `F1-command`, `F1-resume` |
| **F2** | Empty, malformed, or incomplete stdin JSON | Exit `0` with no output and no log entry. | `F2-empty`, `F2-malformed`, `F2-no-source` |
| **F3** | Desktop notification failure loses log line or in-session `systemMessage` | Write log first, swallow `spawn`/error events from `powershell.exe`, and always emit stdout JSON. | All non-live cases run without `powershell.exe` on `PATH` |
| **F4** | Notification lifecycle (16s balloon sleep) blocks hook exit | Spawn `powershell.exe` `detached: true` with `stdio: "ignore"` and `child.unref()`. | `F4-detached-return` (`< 3000ms`) |
| **F5** | Unwritable log file crashes hook | Wrap `appendFileSync` in `try/catch`. | Verified by design in `model-fallback-lib.mjs` |
| **F6** | Untrusted or command-injection characters in `from_model`, `to_model`, `requested_model`, or `session_id` | Sanitize every field with `safe()` before logging, notifying, or writing `systemMessage`. | `F6-unsafe-ids` |
| **F7** | Missing notification when Claude Code automatically recovers back to the requested model | Detect `to === requested` on `source: "auto"` and emit a distinct recovery alert. | `F7-back-to-requested` |
