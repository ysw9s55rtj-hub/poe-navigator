// Talks to Windows without native modules: sends keystrokes to the focused window and reports
// which program is in front. One PowerShell process is kept alive and fed commands over stdin,
// so each call takes a few milliseconds instead of the ~300 ms PowerShell needs to start.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

let ps: ChildProcessWithoutNullStreams | undefined;
let seq = 0;
const waiting = new Map<number, (value: string) => void>();

const FOREGROUND_TYPE =
  "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class PoeNavFg { " +
  '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); ' +
  '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid); }\'';

// Copies the hovered item the way a person does: waits for the hotkey's own keys to be let go (so
// the game doesn't see Ctrl+D+C), lets go of Shift and Alt, then presses Ctrl+C with real scan codes.
const COPY_TYPE =
  "Add-Type -TypeDefinition 'using System; using System.Threading; using System.Runtime.InteropServices; public static class PoeNavKeys { " +
  '[DllImport("user32.dll")] static extern short GetAsyncKeyState(int k); ' +
  '[DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra); ' +
  "static bool Down(int k) { return (GetAsyncKeyState(k) & 0x8000) != 0; } " +
  "static void Key(byte vk, byte scan, bool up) { keybd_event(vk, scan, up ? 2u : 0u, UIntPtr.Zero); } " +
  "public static int Copy() { int waited = 0; " +
  "while (waited < 600) { bool held = false; for (int k = 0x30; k <= 0x5A && !held; k++) held = Down(k); for (int k = 0x70; k <= 0x7B && !held; k++) held = Down(k); if (!held) break; Thread.Sleep(10); waited += 10; } " +
  "if (Down(0x10)) { Key(0xA0, 0x2A, true); Key(0xA1, 0x36, true); } if (Down(0x12)) { Key(0xA4, 0x38, true); Key(0xA5, 0x38, true); } " +
  "Key(0xA2, 0x1D, false); Thread.Sleep(10); Key(0x43, 0x2E, false); Thread.Sleep(20); Key(0x43, 0x2E, true); Thread.Sleep(10); Key(0xA2, 0x1D, true); " +
  "return waited; } }'";

function shell(): ChildProcessWithoutNullStreams | undefined {
  if (process.platform !== "win32") return undefined;
  if (ps && !ps.killed) return ps;
  ps = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "-"], { windowsHide: true });
  ps.stdin.write("Add-Type -AssemblyName System.Windows.Forms\n");
  ps.stdin.write(FOREGROUND_TYPE + "\n");
  ps.stdin.write(COPY_TYPE + "\n");
  let buf = "";
  ps.stdout.on("data", (d: Buffer) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const m = /^done:(\d+):?(.*)$/.exec(line);
      if (m) waiting.get(Number(m[1]))?.(m[2]);
    }
  });
  ps.on("exit", () => (ps = undefined));
  return ps;
}

/** Run one PowerShell line; `$r` set by the line is returned as text. */
function run(line: string, fallback = ""): Promise<string> {
  const p = shell();
  if (!p) return Promise.resolve(fallback);
  const id = ++seq;
  return new Promise((resolve) => {
    const t = setTimeout(() => (waiting.delete(id), resolve(fallback)), 1500);
    waiting.set(id, (v) => (clearTimeout(t), waiting.delete(id), resolve(v)));
    p.stdin.write(`$r=''; try { ${line} } catch { $r='' }; Write-Output ('done:${id}:' + $r)\n`);
  });
}

/**
 * Send keys in .NET SendKeys notation: ^ = Ctrl, + = Shift, % = Alt, {ENTER}, {ESC} …
 * Resolves once the keys are sent (or straight away on other platforms).
 */
export async function sendKeys(keys: string): Promise<void> {
  await run(`[System.Windows.Forms.SendKeys]::SendWait('${keys.replace(/'/g, "''")}')`);
}

/** Press Ctrl+C in the game once the hotkey's keys are released. */
export async function copyItem(): Promise<void> {
  const ok = await run("$r=[PoeNavKeys]::Copy()");
  if (ok === "") await sendKeys("^c"); // the helper didn't load: fall back to SendKeys
}

/** Start PowerShell early, so the first price check isn't slow. */
export function warmKeys() {
  void run("$r='ok'");
}

/** Process name of the window in front, e.g. "PathOfExileSteam". Empty if unknown. */
export function foregroundProcess(): Promise<string> {
  return run(
    "$p=[uint32]0; [void][PoeNavFg]::GetWindowThreadProcessId([PoeNavFg]::GetForegroundWindow(), [ref]$p); $r=(Get-Process -Id $p).ProcessName",
  );
}

/** Full path of the running game's .exe, if the game is running. */
export function gameExePath(): Promise<string> {
  return run("$r=(Get-Process | Where-Object { $_.ProcessName -like 'PathOfExile*' } | Select-Object -First 1).Path");
}

/** Path of Exile 2 runs as PathOfExile.exe, PathOfExileSteam.exe, PathOfExile_x64*.exe … */
export const isGameProcess = (name: string) => /^pathofexile/i.test(name);

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function stopKeys() {
  ps?.kill();
}
