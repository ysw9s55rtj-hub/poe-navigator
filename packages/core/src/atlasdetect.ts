// Finds things on an atlas screenshot: the round content icons that float over map nodes (boss,
// Delirium, Corruption and so on), and the coloured node markers (green for completed maps, blue
// for ones you can run). Pure code on raw RGBA pixels.

import type { RgbaImage } from "./stashscan.ts";
import { ATLAS_HUD, onMap, type MaskRect } from "./atlashud.ts";

/** A round content icon found on a shot. */
export interface Badge {
  /** centre, shot pixels */
  x: number;
  y: number;
  /** radius of the icon's metal rim, shot pixels */
  r: number;
  /** how ring-like it is, 0–1 */
  score: number;
  /** colour signature of the picture inside the rim (see badgeFeature) */
  f: number[];
}

const ANGLES = 24;
const COS = Array.from({ length: ANGLES }, (_, i) => Math.cos((i * 2 * Math.PI) / ANGLES));
const SIN = Array.from({ length: ANGLES }, (_, i) => Math.sin((i * 2 * Math.PI) / ANGLES));

function luminance(img: RgbaImage): Float32Array {
  const n = img.width * img.height, d = img.data;
  const L = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) L[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return L;
}

/**
 * How much a circle of radius r at (x, y) looks like an icon rim: a bright ring with a dark gap
 * inside it and darkness just outside, all the way round. Returns the share of directions that
 * fit (0–1) and the mean contrast.
 */
function ringAt(L: Float32Array, W: number, H: number, x: number, y: number, r: number): { frac: number; contrast: number } {
  const ri = r - 2.5, ro = r + 2;
  if (x - ro - 2 < 0 || y - ro - 2 < 0 || x + ro + 2 >= W || y + ro + 2 >= H) return { frac: 0, contrast: 0 };
  let ok = 0, c = 0;
  for (let k = 0; k < ANGLES; k++) {
    const rim = Math.max(L[Math.round(y + r * SIN[k]) * W + Math.round(x + r * COS[k])], L[Math.round(y + (r - 1) * SIN[k]) * W + Math.round(x + (r - 1) * COS[k])]);
    const inn = L[Math.round(y + ri * SIN[k]) * W + Math.round(x + ri * COS[k])];
    // the dark outline right outside the rim (one or two pixels further out depending on size)
    const out = Math.min(L[Math.round(y + ro * SIN[k]) * W + Math.round(x + ro * COS[k])], L[Math.round(y + (ro + 1) * SIN[k]) * W + Math.round(x + (ro + 1) * COS[k])]);
    // fog dims everything, so compare relative to the rim's own brightness
    if (rim > out * 1.3 + 6 && rim > inn * 1.1 + 2) ok++;
    c += (rim - out) / (rim + 20);
  }
  return { frac: ok / ANGLES, contrast: c / ANGLES };
}

/** Quick test in 4 directions before the full ring test. */
function quick(L: Float32Array, W: number, x: number, y: number, r: number): boolean {
  const ro = r + 2;
  let ok = 0;
  for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
    const rim = Math.max(L[(y + dy * r) * W + x + dx * r], L[(y + dy * (r - 1)) * W + x + dx * (r - 1)]);
    const out = Math.min(L[(y + dy * ro) * W + x + dx * ro], L[(y + dy * (ro + 1)) * W + x + dx * (ro + 1)]);
    if (rim > out * 1.2 + 5) ok++;
  }
  return ok >= 3;
}

/** Ring-shaped spots for one radius: local maxima of the ring score. */
function ringsFor(L: Float32Array, img: RgbaImage, r: number, mask: MaskRect[], step: number): { x: number; y: number; r: number; score: number }[] {
  const W = img.width, H = img.height;
  const m = r + 5;
  const hits: { x: number; y: number; r: number; score: number }[] = [];
  for (let y = m; y < H - m; y += step) {
    for (let x = m; x < W - m; x += step) {
      if (!quick(L, W, x, y, r)) continue;
      if (!onMap(x, y, W, H, mask)) continue;
      const { frac, contrast } = ringAt(L, W, H, x, y, r);
      if (frac < 0.7 || contrast < 0.25) continue;
      hits.push({ x, y, r, score: frac * Math.min(1, contrast / 0.5) });
    }
  }
  return hits;
}

/** Keep the best of hits that are closer than `d` to each other. */
function suppress<T extends { x: number; y: number; score: number }>(hits: T[], d: number): T[] {
  hits.sort((a, b) => b.score - a.score);
  const out: T[] = [];
  for (const h of hits) if (!out.some((o) => Math.hypot(o.x - h.x, o.y - h.y) < d)) out.push(h);
  return out;
}

/**
 * The rim radius of content icons on this shot (it depends on screen size and zoom), found by
 * trying sizes and keeping the one that finds the most clear rings.
 */
export function badgeRadius(img: RgbaImage, mask: MaskRect[] = ATLAS_HUD, L = luminance(img)): number | undefined {
  const base = img.height / 97; // about 14 px on a 1354 px tall shot at default zoom
  let best: { r: number; n: number } | undefined;
  for (let r = Math.max(6, Math.round(base * 0.55)); r <= Math.round(base * 1.8); r++) {
    const hits = suppress(ringsFor(L, img, r, mask, 2), r * 1.5).filter((h) => h.score > 0.6);
    if (!best || hits.length > best.n * 1.15) best = { r, n: hits.length };
  }
  return best && best.n >= 3 ? best.r : undefined;
}

/**
 * Colour signature of an icon: the average colour in a 3×3 grid over the picture inside the rim,
 * plus the overall average, brightness-normalised so lighting matters less. 30 numbers.
 */
export function badgeFeature(img: RgbaImage, x: number, y: number, r: number): number[] {
  const W = img.width, d = img.data;
  const R = r * 0.72;
  const cells = Array.from({ length: 10 }, () => [0, 0, 0, 0]);
  for (let yy = Math.floor(y - R); yy <= Math.ceil(y + R); yy++) {
    for (let xx = Math.floor(x - R); xx <= Math.ceil(x + R); xx++) {
      const dx = xx - x, dy = yy - y;
      if (dx * dx + dy * dy > R * R || xx < 0 || yy < 0 || xx >= W || yy >= img.height) continue;
      const i = (yy * W + xx) * 4;
      const cx = Math.min(2, Math.floor(((dx + R) / (2 * R)) * 3)), cy = Math.min(2, Math.floor(((dy + R) / (2 * R)) * 3));
      for (const c of [cells[cy * 3 + cx], cells[9]]) { c[0] += d[i]; c[1] += d[i + 1]; c[2] += d[i + 2]; c[3]++; }
    }
  }
  const all = cells[9];
  const norm = Math.max(30, (all[0] + all[1] + all[2]) / Math.max(1, all[3]) / 3);
  const f: number[] = [];
  for (const c of cells) {
    const n = Math.max(1, c[3]);
    f.push(c[0] / n / norm, c[1] / n / norm, c[2] / n / norm);
  }
  // overall brightness matters a little too (white boss icons vs dark ones)
  f[27] = (all[0] / Math.max(1, all[3])) / 255;
  f[28] = (all[1] / Math.max(1, all[3])) / 255;
  f[29] = (all[2] / Math.max(1, all[3])) / 255;
  return f;
}

/**
 * How smooth the rim is going round (mean step between neighbouring samples, relative to its
 * brightness). An icon's metal rim is even; a ring-like patch of trees or rocks is not.
 */
function rimRoughness(L: Float32Array, W: number, x: number, y: number, r: number): number {
  const N = 48;
  let prev = 0, first = 0, sum = 0, d = 0;
  for (let k = 0; k <= N; k++) {
    const a = (k * 2 * Math.PI) / N;
    const v = Math.max(L[Math.round(y + r * Math.sin(a)) * W + Math.round(x + r * Math.cos(a))], L[Math.round(y + (r - 1) * Math.sin(a)) * W + Math.round(x + (r - 1) * Math.cos(a))]);
    if (k === 0) first = v;
    else d += Math.abs(v - prev);
    if (k < N) sum += v;
    prev = k === N ? first : v;
  }
  return d / N / Math.max(1, sum / N);
}

/** Finds the round content icons on a shot. */
export function findBadges(img: RgbaImage, mask: MaskRect[] = ATLAS_HUD, radius?: number): Badge[] {
  const L = luminance(img);
  // icons are drawn at a fixed screen size, so the rim radius follows the screen height
  const r0 = radius ?? Math.round(img.height / 97);
  // rough pass every 2nd pixel, then a fine search around each hit
  const rough = suppress(ringsFor(L, img, r0, mask, 2), r0);
  const fine: { x: number; y: number; r: number; score: number }[] = [];
  for (const h of rough) {
    let best = h;
    for (let r = r0 - 1; r <= r0 + 1; r++) {
      for (let y = h.y - 2; y <= h.y + 2; y++) {
        for (let x = h.x - 2; x <= h.x + 2; x++) {
          const { frac, contrast } = ringAt(L, img.width, img.height, x, y, r);
          const score = frac * Math.min(1, contrast / 0.5);
          if (score > best.score) best = { x, y, r, score };
        }
      }
    }
    fine.push(best);
  }
  return suppress(fine, r0 * 1.6)
    .filter((h) => h.score > 0.5 && rimRoughness(L, img.width, h.x, h.y, h.r) < 0.3)
    .map((h) => ({ ...h, f: badgeFeature(img, h.x, h.y, h.r) }));
}

/** A coloured map-node marker found on a shot. */
export interface NodeMark {
  x: number;
  y: number;
  /** green = completed, blue = can be run now */
  kind: "completed" | "available";
  /** pixels in the glow */
  area: number;
}

const isGreen = (r: number, g: number, b: number) => g > 110 && g > r * 1.6 + 10 && g > b * 1.25 + 10;
const isBlue = (r: number, g: number, b: number) => b > 150 && b > r * 1.35 + 30 && b > g * 1.05;

/**
 * Finds the glowing node markers: bright green rings on completed maps and blue-white glows on
 * maps you can run. Blobs much bigger than a node (towers, crystals) are skipped.
 */
export function findNodes(img: RgbaImage, mask: MaskRect[] = ATLAS_HUD): NodeMark[] {
  const W = img.width, H = img.height, d = img.data;
  const r0 = img.height / 97;
  const minA = Math.max(4, r0 * r0 * 0.08), maxA = r0 * r0 * 2.2;
  const kind = new Uint8Array(W * H);
  for (let p = 0, i = 0; p < W * H; p++, i += 4) {
    if (isGreen(d[i], d[i + 1], d[i + 2])) kind[p] = 1;
    else if (isBlue(d[i], d[i + 1], d[i + 2])) kind[p] = 2;
  }
  const seen = new Uint8Array(W * H);
  const out: NodeMark[] = [];
  const stack: number[] = [];
  for (let p = 0; p < W * H; p++) {
    const k = kind[p];
    if (!k || seen[p]) continue;
    let n = 0, sx = 0, sy = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
    stack.push(p);
    seen[p] = 1;
    while (stack.length) {
      const q = stack.pop()!;
      const x = q % W, y = (q - x) / W;
      n++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      // 8-connected, with a one-pixel gap allowed (rings are thin and broken up)
      for (let oy = -2; oy <= 2; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const xx = x + ox, yy = y + oy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          const nq = yy * W + xx;
          if (kind[nq] === k && !seen[nq]) { seen[nq] = 1; stack.push(nq); }
        }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (n < minA || n > maxA || bw > r0 * 2.6 || bh > r0 * 2.6) continue;
    const cx = sx / n, cy = sy / n;
    if (!onMap(cx, cy, W, H, mask)) continue;
    out.push({ x: cx, y: cy, kind: k === 1 ? "completed" : "available", area: n });
  }
  // a node's glow can break into pieces: merge pieces closer than a node
  const merged: NodeMark[] = [];
  for (const m of out.sort((a, b) => b.area - a.area)) {
    const near = merged.find((o) => o.kind === m.kind && Math.hypot(o.x - m.x, o.y - m.y) < r0 * 1.2);
    if (near) {
      const t = near.area + m.area;
      near.x = (near.x * near.area + m.x * m.area) / t;
      near.y = (near.y * near.area + m.y * m.area) / t;
      near.area = t;
    } else merged.push({ ...m });
  }
  return merged;
}
