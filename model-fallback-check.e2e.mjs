// E2E for model-fallback-check.mjs (Stop / SubagentStop): synthetic transcripts in a
// temp dir, piped as Claude Code runs the hook. Assistant entries carry requestedModel
// and message.model as Claude Code writes them. All cases run in test mode without
// powershell.exe on PATH (no notification) and with isolated temp state/log files.
// Set MODEL_FALLBACK_RESULT_PATH to also write a JSON report file.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const hook = join(here, "model-fallback-check.mjs");
const dir = mkdtempSync(join(tmpdir(), "model-fallback-check-"));
const state = join(dir, "seen.json");
const log = join(dir, "model-fallback.log");

let results = [];
try {
  let n = 0;
  const assistant = (requested, actual, extra = {}) => JSON.stringify({
    type: "assistant", uuid: `u-${++n}`, requestedModel: requested,
    message: { model: actual, id: `m-${n}`, role: "assistant", content: [{ type: "text", text: "synthetic" }] }, ...extra,
  });
  const user = () => JSON.stringify({ type: "user", uuid: `u-${++n}`, message: { role: "user", content: "synthetic prompt" } });
  const file = (name, lines) => { const p = join(dir, name); writeFileSync(p, lines.join("\n") + "\n"); return p; };
  const filler = (bytes) => { const line = user(); return Array.from({ length: Math.ceil(bytes / line.length) }, () => line); };

  const T = {
    match: file("match.jsonl", [user(), assistant("claude-opus-5-5", "claude-opus-5-5")]),
    mismatch: file("mismatch.jsonl", [user(), assistant("claude-opus-5-5", "claude-opus-5-5"), user(), assistant("claude-opus-5-5", "claude-sonnet-5-5"), assistant("claude-opus-5-5", "claude-sonnet-5-5")]),
    spelling: file("spelling.jsonl", [user(), assistant("claude-opus-5-5[1m]", "claude-opus-5-5"), assistant("claude-sonnet-5-5", "claude-sonnet-5-5-20261001")]),
    ignored: file("ignored.jsonl", [user(), assistant("claude-opus-5-5", "<synthetic>"), JSON.stringify({ type: "assistant", uuid: "old", message: { model: "claude-fable-5-1" } }), "{not json", assistant(123, "claude-fable-5-1")]),
    hugeTail: file("huge-tail.jsonl", [...filler(3 * 1024 * 1024), assistant("claude-opus-5-5", "claude-fable-5-1")]),
    hugeHead: file("huge-head.jsonl", [assistant("claude-opus-5-5", "claude-fable-5-1"), ...filler(3 * 1024 * 1024)]),
    subagent: file("subagent.jsonl", [user(), assistant("claude-opus-5-5", "claude-sonnet-5-5", { isSidechain: true })]),
    unsafe: file("unsafe.jsonl", [user(), assistant("claude-opus-5-5", "x\"; Remove-Item C:\\ -Recurse; \"")]),
  };
  const stop = (transcript_path) => ({ session_id: "e2e-session", transcript_path, cwd: here, hook_event_name: "Stop", stop_hook_active: false });

  const cases = [
    { id: "C1-missing", stdin: stop(join(dir, "nope.jsonl")), out: null },
    { id: "C1-malformed-stdin", raw: "{oops", out: null },
    { id: "match", stdin: stop(T.match), out: null },
    { id: "mismatch", stdin: stop(T.mismatch), out: "[prueba] Claude: la sesión respondió con otro modelo: claude-opus-5-5 → claude-sonnet-5-5 (2 respuestas)" },
    { id: "C5-same-again", stdin: stop(T.mismatch), out: null },
    { id: "C6-spelling", stdin: stop(T.spelling), out: null },
    { id: "C3-C4-ignored", stdin: stop(T.ignored), out: null },
    { id: "C2-huge-tail", stdin: stop(T.hugeTail), out: "[prueba] Claude: la sesión respondió con otro modelo: claude-opus-5-5 → claude-fable-5-1 (1 respuesta)" },
    { id: "C2-beyond-tail", stdin: stop(T.hugeHead), out: null },
    { id: "C8-subagent", stdin: { ...stop(join(dir, "nope.jsonl")), hook_event_name: "SubagentStop", agent_transcript_path: T.subagent }, out: "[prueba] Claude: un subagente respondió con otro modelo: claude-opus-5-5 → claude-sonnet-5-5 (1 respuesta)" },
    { id: "C10-unsafe-id", stdin: stop(T.unsafe), out: "[prueba] Claude: la sesión respondió con otro modelo: claude-opus-5-5 → ? (1 respuesta)" },
    { id: "C7-corrupt-state", before: () => writeFileSync(state, "{corrupt"), stdin: stop(T.mismatch), out: "[prueba] Claude: la sesión respondió con otro modelo: claude-opus-5-5 → claude-sonnet-5-5 (2 respuestas)" },
  ];

  for (const c of cases) {
    c.before?.();
    const env = {
      ...process.env,
      MODEL_FALLBACK_NOTIFY_TEST: "1",
      MODEL_FALLBACK_STATE: state,
      MODEL_FALLBACK_LOG: log,
      PATH: dirname(process.execPath),
    };
    const started = Date.now();
    const run = spawnSync(process.execPath, [hook], { input: c.raw ?? JSON.stringify(c.stdin), env, encoding: "utf8", timeout: 10000 });
    const ms = Date.now() - started;
    let out = null;
    if (run.stdout.trim()) {
      try { out = JSON.parse(run.stdout).systemMessage ?? "(no systemMessage)"; } catch { out = "(stdout not JSON)"; }
    }
    const ok = run.status === 0 && out === c.out && ms < 2000 && !run.stderr.trim(); // C9
    results.push({ id: c.id, ok, exit: run.status, ms, out, stderr: run.stderr.trim() || undefined });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const summary = { hook, node: process.version, ranAt: new Date().toISOString(), passed: results.filter((r) => r.ok).length, total: results.length, results };
if (process.env.MODEL_FALLBACK_RESULT_PATH) {
  writeFileSync(process.env.MODEL_FALLBACK_RESULT_PATH, JSON.stringify(summary, null, 2) + "\n");
}
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.id} exit=${r.exit} ${r.ms}ms out=${JSON.stringify(r.out)}${r.stderr ? " stderr=" + r.stderr : ""}`);
console.log(`${summary.passed}/${summary.total} passed`);
process.exit(summary.passed === summary.total ? 0 : 1);
