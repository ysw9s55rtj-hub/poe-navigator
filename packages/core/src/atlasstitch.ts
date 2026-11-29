// Lines up overlapping screenshots of the endgame atlas into one big map.
//
// The atlas is a 3D scene seen through a tilted camera, and shots can be taken at different zoom
// levels, so two shots of the same ground differ by more than a shift: they differ by a
// perspective transform (a homography). We find it the classic way: corner points at several
// sizes, a binary descriptor of the texture around each, nearest-neighbour matching, and RANSAC
// to keep only matches that agree on one transform. Then every shot is placed through its most
// trusted links. The game's HUD stays put on screen while the map moves, so it is masked out.
// Pure code on raw RGBA pixels, so it runs in a browser worker, in Node and in tests.

import type { RgbaImage } from "./stashscan.ts";

import { ATLAS_HUD, onMap, type MaskRect } from "./atlashud.ts";
import { featureGuesses, shotFeatures, type Features } from "./atlasfeat.ts";

// ---- 3×3 transforms (row-major, mapping [x, y, 1]) ----

export type Mat3 = number[];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function apply(m: Mat3, x: number, y: number): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

export function mul(a: Mat3, b: Mat3): Mat3 {
  const o = new Array(9).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
  return o;
}

export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** Rough zoom factor of a transform near a point (square root of the local area change). */
export function localScale(m: Mat3, x: number, y: number): number {
  const [x0, y0] = apply(m, x, y), [x1, y1] = apply(m, x + 1, y), [x2, y2] = apply(m, x, y + 1);
  return Math.sqrt(Math.abs((x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)));
}

/** Solve the n×n linear system A·x = b (Gaussian elimination with partial pivoting). */
function solve(A: number[][], b: number[]): number[] | undefined {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return undefined;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

interface Pt { x: number; y: number }

/** Least-squares affine transform taking `src` points onto `dst`. */
function fitAffine(src: Pt[], dst: Pt[]): Mat3 | undefined {
  // normal equations for [a b c] and [d e f] share the same matrix
  let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0;
  let bx = [0, 0, 0], by = [0, 0, 0];
  for (let i = 0; i < src.length; i++) {
    const { x, y } = src[i], u = dst[i].x, v = dst[i].y;
    sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y;
    bx = [bx[0] + x * u, bx[1] + y * u, bx[2] + u];
    by = [by[0] + x * v, by[1] + y * v, by[2] + v];
  }
  const N = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, src.length]];
  const p = solve(N, bx), q = solve(N, by);
  if (!p || !q) return undefined;
  return [p[0], p[1], p[2], q[0], q[1], q[2], 0, 0, 1];
}

/** Least-squares homography taking `src` onto `dst` (normalised DLT with h33 = 1). */
function fitHomography(src: Pt[], dst: Pt[]): Mat3 | undefined {
  if (src.length < 6) return undefined;
  const norm = (ps: Pt[]) => {
    const mx = ps.reduce((s, p) => s + p.x, 0) / ps.length, my = ps.reduce((s, p) => s + p.y, 0) / ps.length;
    const d = ps.reduce((s, p) => s + Math.hypot(p.x - mx, p.y - my), 0) / ps.length || 1;
    const k = Math.SQRT2 / d;
    return { T: [k, 0, -k * mx, 0, k, -k * my, 0, 0, 1] as Mat3, ps: ps.map((p) => ({ x: (p.x - mx) * k, y: (p.y - my) * k })) };
  };
  const a = norm(src), b = norm(dst);
  const AtA = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const Atb = new Array(8).fill(0);
  const add = (row: number[], rhs: number) => {
    for (let i = 0; i < 8; i++) {
      Atb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) AtA[i][j] += row[i] * row[j];
    }
  };
  for (let i = 0; i < src.length; i++) {
    const { x, y } = a.ps[i], { x: u, y: v } = b.ps[i];
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const h = solve(AtA, Atb);
  if (!h) return undefined;
  const Hn: Mat3 = [...h, 1];
  return mul(invert(b.T), mul(Hn, a.T));
}

// ---- feature points ----

// ---- small greyscale copies ----

interface Level {
  w: number;
  h: number;
  /** local contrast (brightness minus its blurred surroundings) */
  v: Float32Array;
  /** 1 where the map shows, 0 under the HUD */
  m: Uint8Array;
  /** shot pixels per pixel of this copy */
  k: number;
}

/** Copies used: fine matching at 1/2 size, checking guesses at 1/8. */
const FACTORS = [2, 8];

function level(img: RgbaImage, f: number, mask: MaskRect[]): Level {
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
      // a pixel counts as map only if its whole block is map
      m[y * w + x] = onMap(x * f, y * f, img.width, img.height, mask) && onMap(x * f + f - 1, y * f + f - 1, img.width, img.height, mask) ? 1 : 0;
    }
  }
  // local contrast: slow lighting changes (cloud shadows, fog, the dark Corruption) count for
  // little, edges and textures for a lot
  const r = Math.max(2, Math.round(20 / f));
  const I = integral(v, w, h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      out[y * w + x] = v[y * w + x] - box(I, w, x0, y0, x1, y1) / ((y1 - y0) * (x1 - x0));
    }
  }
  return { w, h, v: out, m, k: f };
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

/** Bilinear sample; NaN off the picture or under the HUD. */
function sample(L: Level, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= L.w - 1 || y0 >= L.h - 1) return NaN;
  const i = y0 * L.w + x0;
  if (!L.m[i] || !L.m[i + 1] || !L.m[i + L.w] || !L.m[i + L.w + 1]) return NaN;
  const fx = x - x0, fy = y - y0;
  return (L.v[i] * (1 - fx) + L.v[i + 1] * fx) * (1 - fy) + (L.v[i + L.w] * (1 - fx) + L.v[i + L.w + 1] * fx) * fy;
}

/** One shot, prepared once for matching against others. */
export interface ShotPrep {
  width: number;
  height: number;
  levels: Level[];
  features: Features;
}

export function prepareShot(img: RgbaImage, mask: MaskRect[] = ATLAS_HUD): ShotPrep {
  return { width: img.width, height: img.height, levels: FACTORS.map((f) => level(img, f, mask)), features: shotFeatures(img, mask) };
}

/**
 * Fine matching: a is warped into b's frame with the current guess, then little patches of b
 * are looked for within R pixels of where they should be. Returns the patch centres (b) and
 * where they were found (a), in shot pixels.
 */
function patchMatches(a: ShotPrep, b: ShotPrep, h: Mat3, R: number, li = 0): { src: Pt[]; dst: Pt[] } {
  const A = a.levels[li], B = b.levels[li];
  const W = B.w, H = B.h;
  const wv = new Float32Array(W * H), wm = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const [u, v] = apply(h, (x + 0.5) * B.k, (y + 0.5) * B.k);
      const val = sample(A, u / A.k - 0.5, v / A.k - 0.5);
      if (!Number.isNaN(val)) { wv[y * W + x] = val; wm[y * W + x] = 1; }
    }
  }
  const P = li ? 5 : 10, STRIDE = li ? 6 : 30;
  const n = (2 * P + 1) * (2 * P + 1);
  const tv = new Float64Array(n);
  const src: Pt[] = [], dst: Pt[] = [];
  const side = 2 * R + 1;
  const scores = new Float64Array(side * side);
  for (let cy = P + R; cy < H - P - R; cy += STRIDE) {
    for (let cx = P + R; cx < W - P - R; cx += STRIDE) {
      let k = 0, ok = true, tm = 0;
      for (let y = -P; y <= P && ok; y++) for (let x = -P; x <= P; x++) {
        const i = (cy + y) * W + cx + x;
        if (!B.m[i]) { ok = false; break; }
        tv[k++] = B.v[i]; tm += B.v[i];
      }
      if (!ok) continue;
      tm /= n;
      let tvar = 0;
      for (let i = 0; i < n; i++) { tv[i] -= tm; tvar += tv[i] * tv[i]; }
      if (tvar / n < (li ? 9 : 25)) continue;
      let best = -2, bo = 0;
      for (let oy = -R; oy <= R; oy++) {
        for (let ox = -R; ox <= R; ox++) {
          let sm = 0, s2 = 0, cov = 0, bad = false, q = 0;
          for (let y = -P; y <= P && !bad; y++) {
            const row = (cy + oy + y) * W + cx + ox;
            for (let x = -P; x <= P; x++, q++) {
              if (!wm[row + x]) { bad = true; break; }
              const val = wv[row + x];
              sm += val; s2 += val * val; cov += val * tv[q];
            }
          }
          const si = (oy + R) * side + ox + R;
          if (bad) { scores[si] = -2; continue; }
          const svar = s2 - (sm * sm) / n;
          const r = svar > 0 ? cov / Math.sqrt(svar * tvar) : -1;
          scores[si] = r;
          if (r > best) { best = r; bo = si; }
        }
      }
      if (best < 0.5) continue;
      // the best spot must stand out from everything not right next to it
      const bx = (bo % side) - R, by = Math.floor(bo / side) - R;
      let second = -2;
      for (let i = 0; i < scores.length; i++) {
        const ox = (i % side) - R, oy = Math.floor(i / side) - R;
        if (Math.abs(ox - bx) > 2 || Math.abs(oy - by) > 2) second = Math.max(second, scores[i]);
      }
      if (second > best - 0.08) continue;
      src.push({ x: (cx + 0.5) * B.k, y: (cy + 0.5) * B.k });
      const [u, v] = apply(h, (cx + bx + 0.5) * B.k, (cy + by + 0.5) * B.k);
      dst.push({ x: u, y: v });
    }
  }
  return { src, dst };
}

export interface PairMatch {
  /** maps shot b's pixels onto shot a's pixels */
  h: Mat3;
  /** patches that agree with h */
  inliers: number;
  /** mean distance (shot pixels) between patches after mapping */
  error: number;
}

/** Fewer agreeing patches than this and two shots are treated as not overlapping. */
export const MIN_INLIERS = 24;

function ransac(src: Pt[], dst: Pt[], tol: number, seed: number): number[] {
  let s = seed >>> 0 || 1;
  const rnd = (n: number) => ((s = (s * 1664525 + 1013904223) >>> 0) % n);
  const inliersOf = (h: Mat3) => {
    const out: number[] = [];
    for (let i = 0; i < src.length; i++) {
      const [x, y] = apply(h, src[i].x, src[i].y);
      if (Math.hypot(x - dst[i].x, y - dst[i].y) < tol) out.push(i);
    }
    return out;
  };
  let best: number[] = [];
  for (let it = 0; it < 400; it++) {
    const i = rnd(src.length), j = rnd(src.length), k = rnd(src.length);
    if (i === j || j === k || i === k) continue;
    const h = fitAffine([src[i], src[j], src[k]], [dst[i], dst[j], dst[k]]);
    if (!h) continue;
    const det = h[0] * h[4] - h[1] * h[3];
    if (h[0] <= 0 || h[4] <= 0 || det < 0.2 || det > 5) continue;
    const inl = inliersOf(h);
    if (inl.length > best.length) best = inl;
  }
  return best;
}

/** Where shot `b` sits relative to shot `a`, or undefined if they don't share enough of the map. */
export function matchPair(a: ShotPrep, b: ShotPrep): PairMatch | undefined {
  // check the coarse guesses with patch matching at 1/8 size, keep the one most patches agree on
  let h: Mat3 | undefined, bestN = 0;
  const guesses = featureGuesses(a.features, b.features, 6);
  for (const g of guesses) {
    const h0: Mat3 = [g.s, 0, g.tx, 0, g.s, g.ty, 0, 0, 1];
    const { src, dst } = patchMatches(a, b, h0, 7, 1);
    if (src.length < MIN_INLIERS) continue;
    const inl = ransac(src, dst, 1.5 * a.levels[1].k, 3);
    if (inl.length > bestN) {
      bestN = inl.length;
      h = fitAffine(inl.map((i) => src[i]), inl.map((i) => dst[i]));
    }
    // a clear winner: no need to try the rest
    if (bestN >= 80) break;
  }
  if (!h || bestN < MIN_INLIERS) return undefined;
  let inl: number[] = [];
  let src: Pt[] = [], dst: Pt[] = [];
  for (const R of [5, 2]) {
    ({ src, dst } = patchMatches(a, b, h, R));
    if (src.length < MIN_INLIERS) return undefined;
    inl = ransac(src, dst, 3 * a.levels[0].k, 7);
    if (inl.length < MIN_INLIERS) return undefined;
    const S = inl.map((i) => src[i]), D = inl.map((i) => dst[i]);
    h = (inl.length >= 16 ? fitHomography(S, D) : undefined) ?? fitAffine(S, D) ?? h;
  }
  let err = 0, n = 0;
  for (let i = 0; i < src.length; i++) {
    const [x, y] = apply(h, src[i].x, src[i].y);
    const e = Math.hypot(x - dst[i].x, y - dst[i].y);
    if (e < 3 * a.levels[0].k) { err += e; n++; }
  }
  if (n < MIN_INLIERS) return undefined;
  return { h, inliers: n, error: err / n };
}

export interface Placement {
  /** maps the shot's pixels onto atlas pixels (the reference shot's pixels) */
  h: Mat3;
  /** agreeing patches on the link that placed this shot (Infinity for the reference shot) */
  inliers: number;
}

/**
 * Places every shot from pairwise matches, measured in the pixels of shot `ref`: start there and
 * add shots through their strongest link to an already placed shot (a maximum spanning tree).
 * Shots that link to nothing stay unplaced (undefined).
 */
export function placeShots(n: number, pairs: { a: number; b: number; m: PairMatch }[], ref = 0): (Placement | undefined)[] {
  const out: (Placement | undefined)[] = new Array(n).fill(undefined);
  if (ref < 0 || ref >= n) return out;
  out[ref] = { h: IDENTITY, inliers: Infinity };
  for (;;) {
    let pick: { to: number; h: Mat3; s: number } | undefined;
    for (const p of pairs) {
      const pa = out[p.a], pb = out[p.b];
      // h maps b → a, so b's placement is a's placement after h, and the other way round
      if (pa && !pb && (!pick || p.m.inliers > pick.s)) pick = { to: p.b, h: mul(pa.h, p.m.h), s: p.m.inliers };
      if (pb && !pa && (!pick || p.m.inliers > pick.s)) pick = { to: p.a, h: mul(pb.h, invert(p.m.h)), s: p.m.inliers };
    }
    if (!pick) break;
    out[pick.to] = { h: pick.h, inliers: pick.s };
  }
  return out;
}

const corners = (s: { width: number; height: number }): [number, number][] => [[0, 0], [s.width, 0], [0, s.height], [s.width, s.height]];

/** Bounding box of the placed shots, in atlas pixels. */
export function atlasBounds(sizes: { width: number; height: number }[], places: (Placement | undefined)[]): { x: number; y: number; width: number; height: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  places.forEach((p, i) => {
    if (!p) return;
    for (const [x, y] of corners(sizes[i])) {
      const [u, v] = apply(p.h, x, y);
      x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v);
    }
  });
  if (x0 === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: Math.floor(x0), y: Math.floor(y0), width: Math.ceil(x1 - x0), height: Math.ceil(y1 - y0) };
}

/**
 * Paints shots one at a time into one picture of the atlas region `bounds`, at `scale` (0.5 =
 * half size), so only one full-size shot needs to be in memory at once. Where shots overlap,
 * each pixel comes from the shot it is nearest the middle of (HUD pixels never count), so seams
 * fall between shot centres; on a tie the shot painted later wins.
 */
export class AtlasCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly bounds: { x: number; y: number; width: number; height: number };
  readonly scale: number;
  private best: Float32Array;

  constructor(bounds: { x: number; y: number; width: number; height: number }, scale: number) {
    this.bounds = bounds;
    this.scale = scale;
    this.width = Math.max(1, Math.ceil(bounds.width * scale));
    this.height = Math.max(1, Math.ceil(bounds.height * scale));
    this.data = new Uint8ClampedArray(this.width * this.height * 4);
    this.best = new Float32Array(this.width * this.height).fill(Infinity);
  }

  paint(s: RgbaImage, h: Mat3, mask: MaskRect[] = ATLAS_HUD) {
    const { width: ow, height: oh, scale, bounds } = this;
    const inv = invert(h);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of corners(s)) {
      const [u, v] = apply(h, x, y);
      x0 = Math.min(x0, u); y0 = Math.min(y0, v); x1 = Math.max(x1, u); y1 = Math.max(y1, v);
    }
    const cx = s.width / 2, cy = s.height * 0.42;
    const oy0 = Math.max(0, Math.floor((y0 - bounds.y) * scale)), oy1 = Math.min(oh, Math.ceil((y1 - bounds.y) * scale));
    const ox0 = Math.max(0, Math.floor((x0 - bounds.x) * scale)), ox1 = Math.min(ow, Math.ceil((x1 - bounds.x) * scale));
    for (let oy = oy0; oy < oy1; oy++) {
      for (let ox = ox0; ox < ox1; ox++) {
        const [fx, fy] = apply(inv, (ox + 0.5) / scale + bounds.x, (oy + 0.5) / scale + bounds.y);
        const sx = Math.floor(fx), sy = Math.floor(fy);
        if (sx < 0 || sy < 0 || sx >= s.width || sy >= s.height) continue;
        if (!onMap(sx, sy, s.width, s.height, mask)) continue;
        const d = Math.max(Math.abs(sx - cx) / s.width, Math.abs(sy - cy) / s.height);
        const o = oy * ow + ox;
        if (d > this.best[o] + 0.002) continue;
        this.best[o] = d;
        const si = (sy * s.width + sx) * 4, di = o * 4;
        this.data[di] = s.data[si]; this.data[di + 1] = s.data[si + 1]; this.data[di + 2] = s.data[si + 2]; this.data[di + 3] = 255;
      }
    }
  }
}

/** Scale that keeps the atlas picture within `maxSide` pixels a side and `maxPixels` in all. */
export function atlasScale(bounds: { width: number; height: number }, maxSide = 8192, maxPixels = 36e6): number {
  if (!bounds.width || !bounds.height) return 1;
  return Math.min(1, maxSide / bounds.width, maxSide / bounds.height, Math.sqrt(maxPixels / (bounds.width * bounds.height)));
}
