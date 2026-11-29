// Reads item labels off the screen with Windows' built-in text recognition (Windows.Media.Ocr),
// so nothing extra has to be installed or bundled. Optionally holds Alt while capturing, which
// makes the game show every label on the ground.

import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = String.raw`
param([string]$Out, [int]$HoldAlt = 0, [int]$Words = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class PoeNavScan {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
}
'@
[void][PoeNavScan]::SetProcessDPIAware()
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  if ($HoldAlt) { [PoeNavScan]::keybd_event(0x12, 0x38, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 300 }
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
} finally {
  if ($HoldAlt) { [PoeNavScan]::keybd_event(0x12, 0x38, 2, [UIntPtr]::Zero) }
}
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + "`" + String.raw`1'
})[0]
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  [void]$task.Wait(-1)
  $task.Result
}
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Out)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) { throw 'Windows text recognition is not available for your display language' }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$stream.Dispose()
foreach ($line in $result.Lines) {
  Write-Output ('line:' + $line.Text)
  if ($Words) { foreach ($w in $line.Words) { $r = $w.BoundingRect; Write-Output ('word:' + [int]$r.X + ',' + [int]$r.Y + ',' + [int]$r.Width + ',' + [int]$r.Height + ':' + $w.Text) } }
}
`;

export interface ScanResult {
  lines: string[];
  /** with words: every recognised word and where it is on the screen (pixels) */
  words?: { text: string; x: number; y: number; w: number; h: number; line: number }[];
  /** with words: the screenshot itself, as a PNG data URL */
  image?: string;
  error?: string;
}

export function scanScreen(holdAlt: boolean, withWords = false): Promise<ScanResult> {
  if (process.platform !== "win32") return Promise.resolve({ lines: [], error: "Scanning works on Windows only." });
  const dir = mkdtempSync(join(tmpdir(), "poenav-scan-"));
  const script = join(dir, "scan.ps1");
  writeFileSync(script, "﻿" + SCRIPT, "utf8");
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Out", join(dir, "screen.png"), "-HoldAlt", holdAlt ? "1" : "0", "-Words", withWords ? "1" : "0"],
      { windowsHide: true, timeout: 20_000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => {
        let image: string | undefined;
        if (withWords) {
          try {
            image = "data:image/png;base64," + readFileSync(join(dir, "screen.png")).toString("base64");
          } catch {
            /* no screenshot */
          }
        }
        rmSync(dir, { recursive: true, force: true });
        // words follow the line they belong to; remember which (counting non-empty lines)
        let line = -1;
        const words = withWords
          ? stdout.split(/\r?\n/).flatMap((l) => {
              if (l.startsWith("line:") && l.slice(5).trim()) line++;
              const m = /^word:(\d+),(\d+),(\d+),(\d+):(.*)$/.exec(l.trim());
              return m ? [{ x: +m[1], y: +m[2], w: +m[3], h: +m[4], text: m[5], line }] : [];
            })
          : undefined;
        const lines = stdout
          .split(/\r?\n/)
          .filter((l) => l.startsWith("line:"))
          .map((l) => l.slice(5).trim())
          .filter(Boolean);
        resolve({ lines, words, image, error: err ? (stderr.trim().split(/\r?\n/)[0] || err.message) : undefined });
      },
    );
  });
}
