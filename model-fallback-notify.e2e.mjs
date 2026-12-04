// E2E for model-fallback-notify.mjs: pipes the PostModelSwitch payloads Claude Code
// sends (from_model, to_model, requested_model, source in command|picker|sdk|auto|resume)
// into the hook as Claude Code runs it, and checks stdout, exit code, duration and
// the log line for each failure mode. Runs hermetically with an isolated temp log.
// Set MODEL_FALLBACK_RESULT_PATH to also write a JSON report file.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const hook = join(here, "model-fallback-notify.mjs");
const dir = mkdtempSync(join(tmpdir(), "model-fallback-notify-"));
const log = join(dir, "model-fallback.log");
const base = { session_id: "e2e-session", transcript_path: "x", cwd: here, hook_event_name: "PostModelSwitch" };
const noPowershellPath = dirname(process.execPath); // node only

const cases = [
  { id: "F1-picker", stdin: { ...base, source: "picker", from_model: "claude-opus-5-5", to_model: "claude-sonnet-5-5", requested_model: "claude-sonnet-5-5" }, expect: { out: null, logged: false } },
  { id: "F1-command", stdin: { ...base, source: "command", from_model: "claude-opus-5-5", to_model: "claude-fable-5-1", requested_model: "claude-fable-5-1" }, expect: { out: null, logged: false } },
  { id: "F1-resume", stdin: { ...base, source: "resume", from_model: "claude-opus-5-5", to_model: "claude-opus-5-5", requested_model: "claude-opus-5-5" }, expect: { out: null, logged: false } },
  { id: "F2-empty", raw: "", expect: { out: null, logged: false } },
  { id: "F2-malformed", raw: "{not json", expect: { out: null, logged: false } },
  { id: "F2-no-source", stdin: { ...base, from_model: "a", to_model: "b" }, expect: { out: null, logged: false } },
  { id: "auto-fallback", stdin: { ...base, source: "auto", from_model: "claude-opus-5-5", to_model: "claude-sonnet-5-5", requested_model: "claude-opus-5-5" }, expect: { out: "[prueba] Claude: cambio automático de modelo: claude-opus-5-5 → claude-sonnet-5-5 (pedido: claude-opus-5-5)", logged: true } },
  { id: "F7-back-to-requested", stdin: { ...base, source: "auto", from_model: "claude-sonnet-5-5", to_model: "claude-opus-5-5", requested_model: "claude-opus-5-5" }, expect: { out: "[prueba] Claude: volvió al modelo pedido: claude-sonnet-5-5 → claude-opus-5-5", logged: true } },
  { id: "auto-null-requested", stdin: { ...base, source: "auto", from_model: "claude-opus-5-5", to_model: "claude-sonnet-5-5", requested_model: null }, expect: { out: "[prueba] Claude: cambio automático de modelo: claude-opus-5-5 → claude-sonnet-5-5", logged: true } },
  { id: "F6-unsafe-ids", stdin: { ...base, source: "auto", from_model: "x\"; Remove-Item C:\\ -Recurse; \"", to_model: "a b\nc", requested_model: "$(evil)" }, expect: { out: "[prueba] Claude: cambio automático de modelo: ? → ?", logged: true } },
  { id: "F4-detached-return", live: !process.env.CI, stdin: { ...base, source: "auto", from_model: "claude-opus-5-5", to_model: "claude-sonnet-5-5", requested_model: "claude-opus-5-5" }, expect: { out: "[prueba] Claude: cambio automático de modelo: claude-opus-5-5 → claude-sonnet-5-5 (pedido: claude-opus-5-5)", logged: true } },
];

const lineCount = () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean).length : 0);
const results = [];
try {
  for (const c of cases) {
    const before = lineCount();
    const env = { ...process.env, MODEL_FALLBACK_NOTIFY_TEST: "1", MODEL_FALLBACK_LOG: log };
    if (!c.live) env.PATH = noPowershellPath;
    const started = Date.now();
    const run = spawnSync(process.execPath, [hook], { input: c.raw ?? JSON.stringify(c.stdin), env, encoding: "utf8", timeout: 10000 });
    const ms = Date.now() - started;
    let out = null;
    if (run.stdout.trim()) {
      try { out = JSON.parse(run.stdout).systemMessage ?? "(no systemMessage)"; } catch { out = "(stdout not JSON)"; }
    }
    const logged = lineCount() === before + 1;
    const ok = run.status === 0 && out === c.expect.out && logged === c.expect.logged && ms < 3000 && !run.stderr.trim();
    results.push({ id: c.id, ok, exit: run.status, ms, out, logged, stderr: run.stderr.trim() || undefined });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const summary = { hook, node: process.version, ranAt: new Date().toISOString(), passed: results.filter((r) => r.ok).length, total: results.length, results };
if (process.env.MODEL_FALLBACK_RESULT_PATH) {
  writeFileSync(process.env.MODEL_FALLBACK_RESULT_PATH, JSON.stringify(summary, null, 2) + "\n");
}
for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"} ${r.id} exit=${r.exit} ${r.ms}ms logged=${r.logged} out=${JSON.stringify(r.out)}${r.stderr ? " stderr=" + r.stderr : ""}`);
console.log(`${summary.passed}/${summary.total} passed`);
process.exit(summary.passed === summary.total ? 0 : 1);
