// Corner points with binary texture descriptors, used to come up with first guesses of how two
// atlas shots line up (any zoom, any shift). The guesses are then checked and refined by patch
// matching in atlasstitch.ts, so these only need to be right some of the time.

import type { RgbaImage } from "./stashscan.ts";
import { ATLAS_HUD, onMap, type MaskRect } from "./atlashud.ts";

interface Level {
  w: number;
  h: number;
  v: Float32Array;
  m: Uint8Array;
  /** shot pixels per pixel of this level */
  k: number;
}

const BASE = 2;
const STEP = 1.25;
const LEVELS = 5;
const PER_LEVEL = 500;
const PATCH = 15;

function baseLevel(img: RgbaImage, mask: MaskRect[]): Level {
  const f = BASE;
  const w = Math.floor(img.width / f), h = Math.floor(img.height / f);
  const v = new Float32Array(w * h), m = new Uint8Array(w * h);
  const d = img.data, W = img.width;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let yy = 0; yy < f; yy++) {
        let i = ((y * f + yy) * W + x * f) * 4;
        for (let xx = 0; xx < f; xx++, i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      }
      v[y * w + x] = s / (f * f);
      m[y * w + x] = onMap(x * f + f / 2, y * f + f / 2, img.width, img.height, mask) ? 1 : 0;
    }
  }
  return { w, h, v, m, k: f };
}

function downLevel(src: Level, s: number): Level {
  const w = Math.floor(src.w / s), h = Math.floor(src.h / s);
  const v = new Float32Array(w * h), m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = x * s, x1 = (x + 1) * s, y0 = y * s, y1 = (y + 1) * s;
      let t = 0, n = 0, ok = 1;
      for (let yy = Math.floor(y0); yy < Math.min(src.h, Math.ceil(y1)); yy++) {
        for (let xx = Math.floor(x0); xx < Math.min(src.w, Math.ceil(x1)); xx++) {
          t += src.v[yy * src.w + xx]; n++;
          if (!src.m[yy * src.w + xx]) ok = 0;
        }
      }
      v[y * w + x] = n ? t / n : 0;
      m[y * w + x] = ok;
    }
  }
  return { w, h, v, m, k: src.k * s };
}

function integral(v: Float32Array, w: number, h: number): Float64Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += v[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  return I;
}

const box = (I: Float64Array, w: number, x0: number, y0: number, x1: number, y1: number) =>
  I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];

/** Harris corner strength for every pixel. */
function harris(L: Level): Float32Array {
  const { w, h, v } = L;
  const xx = new Float32Array(w * h), yy = new Float32Array(w * h), xy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = v[i - w + 1] + 2 * v[i + 1] + v[i + w + 1] - v[i - w - 1] - 2 * v[i - 1] - v[i + w - 1];
      const gy = v[i + w - 1] + 2 * v[i + w] + v[i + w + 1] - v[i - w - 1] - 2 * v[i - w] - v[i - w + 1];
      xx[i] = gx * gx; yy[i] = gy * gy; xy[i] = gx * gy;
    }
  }
  const Ixx = integral(xx, w, h), Iyy = integral(yy, w, h), Ixy = integral(xy, w, h);
  const out = new Float32Array(w * h);
  const r = 2;
  for (let y = r + 1; y < h - r - 1; y++) {
    for (let x = r + 1; x < w - r - 1; x++) {
      const a = box(Ixx, w, x - r, y - r, x + r + 1, y + r + 1);
      const b = box(Iyy, w, x - r, y - r, x + r + 1, y + r + 1);
      const c = box(Ixy, w, x - r, y - r, x + r + 1, y + r + 1);
      out[y * w + x] = a * b - c * c - 0.05 * (a + b) * (a + b);
    }
  }
  return out;
}

/** Fixed pseudo-random pairs of patch offsets for the descriptor (the same every run). */
const PAIRS: Int8Array = (() => {
  let s = 0x2545f491;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  const g = () => {
    const t = (rnd() + rnd() + rnd() + rnd() - 2) * (PATCH / 1.6);
    return Math.max(-PATCH + 2, Math.min(PATCH - 2, Math.round(t)));
  };
  const p = new Int8Array(256 * 4);
  for (let i = 0; i < 256 * 4; i++) p[i] = g();
  return p;
})();

/** Corner points of one shot with descriptors. Coordinates are in shot pixels. */
export interface Features {
  x: Float32Array;
  y: Float32Array;
  /** 8 words (256 bits) per point */
  d: Uint32Array;
}

/** Finds corner points at several sizes and describes the texture around each. */
export function shotFeatures(img: RgbaImage, mask: MaskRect[] = ATLAS_HUD): Features {
  const levels: Level[] = [baseLevel(img, mask)];
  for (let i = 1; i < LEVELS; i++) levels.push(downLevel(levels[i - 1], STEP));
  const xs: number[] = [], ys: number[] = [], ds: number[] = [];
  for (const L of levels) {
    const R = harris(L);
    const I = integral(L.v, L.w, L.h);
    const cell = 24, m = PATCH + 3;
    const cand: { x: number; y: number; r: number }[] = [];
    for (let cy = m; cy < L.h - m; cy += cell) {
      for (let cx = m; cx < L.w - m; cx += cell) {
        const local: { x: number; y: number; r: number }[] = [];
        for (let y = cy; y < Math.min(cy + cell, L.h - m); y++) {
          for (let x = cx; x < Math.min(cx + cell, L.w - m); x++) {
            const r = R[y * L.w + x];
            if (r <= 0) continue;
            let max = true;
            for (let oy = -2; oy <= 2 && max; oy++) for (let ox = -2; ox <= 2; ox++) if ((ox || oy) && R[(y + oy) * L.w + x + ox] > r) { max = false; break; }
            if (!max) continue;
            const W = L.w;
            if (!L.m[(y - PATCH) * W + x - PATCH] || !L.m[(y - PATCH) * W + x + PATCH] || !L.m[(y + PATCH) * W + x - PATCH] || !L.m[(y + PATCH) * W + x + PATCH] || !L.m[y * W + x]) continue;
            local.push({ x, y, r });
          }
        }
        local.sort((a, b) => b.r - a.r);
        cand.push(...local.slice(0, 4));
      }
    }
    cand.sort((a, b) => b.r - a.r);
    for (const c of cand.slice(0, PER_LEVEL)) {
      const at = (dx: number, dy: number) => box(I, L.w, c.x + dx - 1, c.y + dy - 1, c.x + dx + 2, c.y + dy + 2);
      for (let wd = 0; wd < 8; wd++) {
        let bits = 0;
        for (let b = 0; b < 32; b++) {
          const p = (wd * 32 + b) * 4;
          if (at(PAIRS[p], PAIRS[p + 1]) < at(PAIRS[p + 2], PAIRS[p + 3])) bits |= 1 << b;
        }
        ds.push(bits >>> 0);
      }
      xs.push((c.x + 0.5) * L.k);
      ys.push((c.y + 0.5) * L.k);
    }
  }
  return { x: Float32Array.from(xs), y: Float32Array.from(ys), d: Uint32Array.from(ds) };
}

function popcount(n: number): number {
  n = n - ((n >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** For every point of `a`, its nearest point in `b` if clearly nearer than the runner-up. */
function matchFeatures(a: Features, b: Features): [number, number][] {
  const na = a.x.length, nb = b.x.length;
  const out: [number, number][] = [];
  for (let i = 0; i < na; i++) {
    let d1 = 999, d2 = 999, j1 = -1;
    const o = i * 8;
    for (let j = 0; j < nb; j++) {
      const q = j * 8;
      let d = 0;
      for (let k = 0; k < 8 && d < d2; k++) d += popcount(a.d[o + k] ^ b.d[q + k]);
      if (d < d1) { d2 = d1; d1 = d; j1 = j; } else if (d < d2) d2 = d;
    }
    if (j1 >= 0 && d1 < 90 && d1 < 0.92 * d2) out.push([i, j1]);
  }
  return out;
}

/**
 * Guesses of b → a as zoom + shift, from point matches that agree on one (a Hough vote over
 * zoom and shift). Best supported first.
 */
export function featureGuesses(a: Features, b: Features, keep: number): { s: number; tx: number; ty: number; votes: number }[] {
  const m = matchFeatures(a, b);
  if (m.length < 4) return [];
  // pairs of matches fix the zoom; a single match with that zoom fixes the shift
  const BIN = 64;
  const votes = new Map<string, { s: number; tx: number; ty: number; n: number }>();
  const zbin = (s: number) => Math.round(Math.log(s) / Math.log(1.1));
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1664525 + 1013904223) >>> 0) % n);
  const tries = Math.min(20000, m.length * m.length);
  for (let t = 0; t < tries; t++) {
    const [i1, j1] = m[rnd(m.length)], [i2, j2] = m[rnd(m.length)];
    const da = Math.hypot(a.x[i1] - a.x[i2], a.y[i1] - a.y[i2]), db = Math.hypot(b.x[j1] - b.x[j2], b.y[j1] - b.y[j2]);
    if (da < 80 || db < 80) continue;
    const s = da / db;
    if (s < 0.55 || s > 1.8) continue;
    const tx = (a.x[i1] + a.x[i2]) / 2 - s * (b.x[j1] + b.x[j2]) / 2;
    const ty = (a.y[i1] + a.y[i2]) / 2 - s * (b.y[j1] + b.y[j2]) / 2;
    const key = `${zbin(s)}:${Math.round(tx / BIN)}:${Math.round(ty / BIN)}`;
    const v = votes.get(key);
    if (v) { v.n++; v.s += s; v.tx += tx; v.ty += ty; } else votes.set(key, { s, tx, ty, n: 1 });
  }
  return [...votes.values()]
    .sort((u, v) => v.n - u.n)
    .slice(0, keep)
    .map((v) => ({ s: v.s / v.n, tx: v.tx / v.n, ty: v.ty / v.n, votes: v.n }));
}
