// Saved zone layouts for the campaign guide: a picture of your map (Tab) taken when you reach a
// zone's exit, kept per zone so next time you can tell which layout you're in.
// Pictures are stored as JPEGs under the app's data folder, newest first, at most 8 per zone.

import { app, desktopCapturer, screen } from "electron";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MAX_PER_ZONE = 8;
const dir = (zone: string) => join(app.getPath("userData"), "layouts", zone.replace(/[^a-z0-9-]/gi, "_"));

export interface LayoutShot {
  name: string;
  /** JPEG data URL */
  image: string;
  at: number;
}

/**
 * Screenshot of the primary display, cropped to the middle where the game draws its map overlay,
 * and saved for the zone. The caller hides our own windows first.
 */
export async function snapLayout(zone: string): Promise<LayoutShot> {
  const d = screen.getPrimaryDisplay();
  const w = Math.round(d.size.width * d.scaleFactor), h = Math.round(d.size.height * d.scaleFactor);
  const scale = Math.min(1, 1600 / w);
  const [src] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: Math.round(w * scale), height: Math.round(h * scale) } });
  if (!src) throw new Error("Couldn't capture the screen.");
  const img = src.thumbnail;
  const size = img.getSize();
  // the map overlay sits in the middle; leave out the edges (HUD, flasks, skill bar, minimap)
  const crop = { x: Math.round(size.width * 0.14), y: Math.round(size.height * 0.06), width: Math.round(size.width * 0.72), height: Math.round(size.height * 0.78) };
  const cut = img.crop(crop).resize({ width: 900, quality: "good" });
  const at = Date.now();
  const folder = dir(zone);
  mkdirSync(folder, { recursive: true });
  const name = `${at}.jpg`;
  writeFileSync(join(folder, name), cut.toJPEG(78));
  // keep the newest few
  const all = readdirSync(folder).filter((f) => f.endsWith(".jpg")).sort().reverse();
  for (const old of all.slice(MAX_PER_ZONE)) rmSync(join(folder, old), { force: true });
  return { name, at, image: `data:image/jpeg;base64,${cut.toJPEG(78).toString("base64")}` };
}

export function listLayouts(zone: string): LayoutShot[] {
  const folder = dir(zone);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((f) => f.endsWith(".jpg"))
    .sort()
    .reverse()
    .map((name) => ({ name, at: Number(name.replace(/\.jpg$/, "")) || 0, image: `data:image/jpeg;base64,${readFileSync(join(folder, name)).toString("base64")}` }));
}

export function deleteLayout(zone: string, name: string) {
  if (!/^\d+\.jpg$/.test(name)) return;
  rmSync(join(dir(zone), name), { force: true });
}

/** Save a picture the user picked themselves (data URL), e.g. from the web page. */
export function addLayoutImage(zone: string, dataUrl: string): LayoutShot | undefined {
  const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(dataUrl);
  if (!m) return undefined;
  const at = Date.now();
  const folder = dir(zone);
  mkdirSync(folder, { recursive: true });
  const name = `${at}.jpg`;
  writeFileSync(join(folder, name), Buffer.from(m[2], "base64"));
  return { name, at, image: dataUrl };
}
