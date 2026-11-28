// Self-update from the repo's GitHub releases. CI publishes every build of main as a release
// (v0.2.<run number>) with the installer attached; the app checks for a newer one, downloads the
// installer in the background, and runs it silently when you restart or quit.

import { app, net } from "electron";
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const REPO = "ysw9s55rtj-hub/poe-navigator";

export interface UpdateInfo {
  version: string;
  name: string;
  url: string;
  size: number;
  page: string;
}

/** a > b for dotted version numbers */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split(".").map((x) => parseInt(x, 10) || 0);
  const pb = b.split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  }
  return false;
}

export async function findUpdate(current = app.getVersion()): Promise<UpdateInfo | undefined> {
  const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "poe-navigator-updater" },
  });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const rel = (await r.json()) as { tag_name: string; html_url: string; assets: { name: string; browser_download_url: string; size: number }[] };
  const version = rel.tag_name.replace(/^v/, "");
  if (!isNewer(version, current)) return undefined;
  const asset = rel.assets.find((a) => /\.exe$/i.test(a.name));
  if (!asset) return undefined;
  return { version, name: asset.name, url: asset.browser_download_url, size: asset.size, page: rel.html_url };
}

/** Download the installer (once) and return its path. */
export async function download(u: UpdateInfo): Promise<string> {
  const dir = join(app.getPath("userData"), "updates");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `POE-Navigator-Setup-${u.version}.exe`);
  if (existsSync(path) && statSync(path).size === u.size) return path;
  const r = await net.fetch(u.url, { headers: { "User-Agent": "poe-navigator-updater" } });
  if (!r.ok || !r.body) throw new Error(`Download failed: ${r.status}`);
  const part = path + ".part";
  await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), createWriteStream(part));
  if (statSync(part).size !== u.size) {
    rmSync(part, { force: true });
    throw new Error("Download was incomplete");
  }
  rmSync(path, { force: true });
  await import("node:fs/promises").then((fs) => fs.rename(part, path));
  return path;
}

/** Run the installer silently; it replaces the app in place. `relaunch` starts the new version after. */
export function runInstaller(path: string, relaunch: boolean) {
  const args = ["/S", ...(relaunch ? ["--force-run"] : [])];
  spawn(path, args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
