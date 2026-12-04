// Stop / SubagentStop hook: after each turn, reads the end of the transcript and
// tells the user when an answer came from a model other than the one requested
// (each assistant entry records `requestedModel` and `message.model`). This catches
// one-turn overload fallbacks that never change the session model, and subagents.
//
// Failure modes handled (written before the code):
//   C1 missing or unreadable transcript: exit 0, no output
//   C2 huge transcript (some exceed 512 MB): read only the last 1 MiB
//   C3 the cut first line and malformed lines are skipped
//   C4 entries without requestedModel (older versions) or with a "<synthetic>" model are ignored
//   C5 each mismatching answer is reported once, across turns (state file of seen uuids)
//   C6 the same model in another spelling ("[1m]", a date suffix) is not a mismatch
//   C7 a corrupt or unwritable state file never fails the hook (at worst it re-reports)
//   C8 SubagentStop reads agent_transcript_path
//   C9 returns in well under a second
//   C10 only bounded model ids reach the message, the notification and the log
import { openSync, readSync, fstatSync, closeSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HOOK_DIR, readStdin, report, safe } from "./model-fallback-lib.mjs";

const TAIL_BYTES = 1024 * 1024;
const STATE = process.env.MODEL_FALLBACK_STATE || join(HOOK_DIR, "model-fallback-seen.json"); // tests use their own
const KEEP = 500;

function readTail(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - TAIL_BYTES);
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    const text = buffer.toString("utf8");
    return start === 0 ? text : text.slice(text.indexOf("\n") + 1); // C3
  } catch {
    return null; // C1
  } finally {
    if (fd !== undefined) try { closeSync(fd); } catch {}
  }
}

const base = (model) => model.replace(/\[1m\]$/i, "").replace(/-\d{8}$/, "").toLowerCase(); // C6

const raw = await readStdin();
let input;
try {
  input = JSON.parse(raw);
} catch {
  process.exit(0);
}
const path = input?.hook_event_name === "SubagentStop"
  ? (input.agent_transcript_path ?? input.transcript_path) // C8
  : input?.transcript_path;
if (typeof path !== "string") process.exit(0);
const tail = readTail(path); // C2
if (tail === null) process.exit(0);

const found = [];
for (const line of tail.split("\n")) {
  if (!line.includes('"assistant"') || !line.includes("requestedModel")) continue;
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    continue; // C3
  }
  const requested = entry?.requestedModel;
  const actual = entry?.message?.model;
  if (entry?.type !== "assistant" || typeof requested !== "string" || typeof actual !== "string") continue; // C4
  if (actual === "<synthetic>" || base(requested) === base(actual)) continue; // C4, C6
  if (typeof entry.uuid === "string") found.push({ uuid: entry.uuid, requested, actual });
}
if (found.length === 0) process.exit(0);

let seen = [];
try {
  const parsed = JSON.parse(readFileSync(STATE, "utf8"));
  if (Array.isArray(parsed)) seen = parsed.filter((id) => typeof id === "string");
} catch {
  // C7
}
const seenSet = new Set(seen);
const fresh = found.filter((f) => !seenSet.has(f.uuid)); // C5
if (fresh.length === 0) process.exit(0);
try {
  writeFileSync(STATE, JSON.stringify([...seen, ...fresh.map((f) => f.uuid)].slice(-KEEP)));
} catch {
  // C7
}

const pairs = [...new Set(fresh.map((f) => `${safe(f.requested)} → ${safe(f.actual)}`))]; // C10
const who = input.hook_event_name === "SubagentStop" ? "un subagente" : "la sesión";
report({
  kind: input.hook_event_name === "SubagentStop" ? "subagent-answer" : "answer",
  title: `Claude: ${who} respondió con otro modelo`,
  text: `${pairs.join(", ")} (${fresh.length} respuesta${fresh.length === 1 ? "" : "s"})`,
  fields: [pairs.join(","), String(fresh.length), safe(input.session_id)],
});
