// Sends keystrokes to the focused window (the game) on Windows, without native modules.
// One PowerShell process is kept alive and fed commands over stdin, so each send takes a few
// milliseconds instead of the ~300 ms PowerShell needs to start.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

let ps: ChildProcessWithoutNullStreams | undefined;
let seq = 0;
const waiting = new Map<number, () => void>();

function shell(): ChildProcessWithoutNullStreams | undefined {
  if (process.platform !== "win32") return undefined;
  if (ps && !ps.killed) return ps;
  ps = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "-"], { windowsHide: true });
  ps.stdin.write("Add-Type -AssemblyName System.Windows.Forms\n");
  let buf = "";
  ps.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const m = /^done:(\d+)$/.exec(line);
      if (m) waiting.get(Number(m[1]))?.();
    }
  });
  ps.on("exit", () => (ps = undefined));
  return ps;
}

/**
 * Send keys in .NET SendKeys notation: ^ = Ctrl, + = Shift, % = Alt, {ENTER}, {ESC} …
 * Resolves once the keys are sent (or straight away on other platforms).
 */
export function sendKeys(keys: string): Promise<void> {
  const p = shell();
  if (!p) return Promise.resolve();
  const id = ++seq;
  const escaped = keys.replace(/'/g, "''");
  return new Promise((resolve) => {
    const t = setTimeout(() => (waiting.delete(id), resolve()), 1500);
    waiting.set(id, () => (clearTimeout(t), waiting.delete(id), resolve()));
    p.stdin.write(`[System.Windows.Forms.SendKeys]::SendWait('${escaped}'); Write-Output 'done:${id}'\n`);
  });
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function stopKeys() {
  ps?.kill();
}
