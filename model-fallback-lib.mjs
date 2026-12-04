// Shared by model-fallback-notify.mjs (PostModelSwitch) and model-fallback-check.mjs
// (Stop / SubagentStop): one log line, one Windows balloon, one in-session message.
import { appendFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HOOK_DIR = dirname(fileURLToPath(import.meta.url));
const LOG = process.env.MODEL_FALLBACK_LOG || join(HOOK_DIR, "model-fallback.log");
export const TEST = process.env.MODEL_FALLBACK_NOTIFY_TEST === "1";

// Model ids and sources are short tokens; anything else becomes "?".
export const safe = (value) =>
  typeof value === "string" && /^[A-Za-z0-9._:\[\]\/-]{1,80}$/.test(value) ? value : "?";

export function readStdin() {
  return new Promise((resolve) => {
    let text = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      if (text.length < 65536) text += chunk;
    });
    process.stdin.on("end", () => resolve(text));
    process.stdin.on("error", () => resolve(""));
  });
}

function notifyWindows(title, text) {
  if (process.platform !== "win32") return;
  const script = [
    "Add-Type -AssemblyName System.Windows.Forms",
    "Add-Type -AssemblyName System.Drawing",
    "$n = New-Object System.Windows.Forms.NotifyIcon",
    "$n.Icon = [System.Drawing.SystemIcons]::Warning",
    "$n.BalloonTipTitle = $env:MODEL_FALLBACK_TITLE",
    "$n.BalloonTipText = $env:MODEL_FALLBACK_TEXT",
    "$n.Visible = $true",
    "$n.ShowBalloonTip(15000)",
    "Start-Sleep -Seconds 16",
    "$n.Dispose()",
  ].join("; ");
  try {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: { ...process.env, MODEL_FALLBACK_TITLE: title, MODEL_FALLBACK_TEXT: text },
      },
    );
    child.on("error", () => {}); // no notification; the log and the message still happen
    child.unref(); // the hook returns at once
  } catch {
    // same as above
  }
}

/** Logs, notifies and prints the in-session message. `fields` are already safe. */
export function report({ kind, title, text, fields }) {
  const prefix = TEST ? "[prueba] " : "";
  try {
    appendFileSync(LOG, [new Date().toISOString(), TEST ? "test" : "live", kind, ...fields].join("\t") + "\n");
  } catch {
    // an unwritable log never fails the hook
  }
  notifyWindows(prefix + title, text);
  process.stdout.write(JSON.stringify({ systemMessage: `${prefix}${title}: ${text}` }) + "\n");
}
