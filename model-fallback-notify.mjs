// PostModelSwitch hook: tells the user when Claude Code switches model on its own
// (source "auto": a fallback, or the switch back to the requested model).
// Switches the user makes (picker, /model command, SDK, resume) stay silent.
//
// Failure modes handled (written before the code):
//   F1 a user-initiated switch must not notify
//   F2 empty or malformed stdin: exit 0, no output, never block
//   F3 the Windows notification failing must not lose the log line or the in-session message
//   F4 the hook returns at once; the notification runs detached
//   F5 an unwritable log must not fail the hook
//   F6 only bounded model ids reach the message, the notification and the log
//   F7 the automatic switch back to the requested model is reported too
//
// A one-turn overload fallback may not change the session model; model-fallback-check.mjs
// (Stop / SubagentStop) catches those from the transcript. MODEL_FALLBACK_NOTIFY_TEST=1
// marks a test run.
import { readStdin, report, safe } from "./model-fallback-lib.mjs";

const raw = await readStdin();
let input;
try {
  input = JSON.parse(raw);
} catch {
  process.exit(0); // F2
}
if (!input || typeof input !== "object" || input.source !== "auto") process.exit(0); // F1, F2

const from = safe(input.from_model);
const to = safe(input.to_model);
const requested = safe(input.requested_model);
const back = requested !== "?" && to === requested; // F7
report({
  kind: "switch",
  title: `Claude: ${back ? "volvió al modelo pedido" : "cambio automático de modelo"}`,
  text: back ? `${from} → ${to}` : `${from} → ${to}${requested !== "?" ? ` (pedido: ${requested})` : ""}`,
  fields: [from, to, requested, safe(input.session_id)],
});
