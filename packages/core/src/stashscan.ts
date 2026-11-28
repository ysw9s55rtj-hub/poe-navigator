// Reads a stash tab off a screenshot: finds the filled slots (they have a dark navy background),
// recognises each item by comparing it with poe.ninja's item pictures, and reads the stack count
// in the slot's top-left corner. Pure code on raw RGBA pixels, so it runs anywhere.

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes per pixel, row by row */
  data: Uint8ClampedArray | Uint8Array;
}

export interface Slot {
  x: number;
  y: number;
  /** slots are square: 1x1 items or 2x2 items */
  size: number;
}

const isNavy = (r: number, g: number, b: number) => b >= 12 && b < 60 && b - Math.max(r, g) >= 8 && r < 30 && g < 30;

function navyIntegral(img: RgbaImage): Float64Array {
  const { width: W, height: H, data } = img;
  const I = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      row += isNavy(data[i], data[i + 1], data[i + 2]) ? 1 : 0;
      I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row;
    }
  }
  return I;
}

function boxSum(I: Float64Array, W: number, x0: number, y0: number, x1: number, y1: number): number {
  const w = W + 1;
  return I[y1 * w + x1] - I[y0 * w + x1] - I[y1 * w + x0] + I[y0 * w + x0];
}

/** Connected navy regions, as bounding boxes (used only to learn the slot size). */
function navyBlobs(img: RgbaImage): { x: number; y: number; w: number; h: number }[] {
  const { width: W, height: H, data } = img;
  const seen = new Uint8Array(W * H);
  const navy = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) navy[p] = isNavy(data[p * 4], data[p * 4 + 1], data[p * 4 + 2]) ? 1 : 0;
  const out: { x: number; y: number; w: number; h: number }[] = [];
  const stack: number[] = [];
  for (let p = 0; p < W * H; p++) {
    if (!navy[p] || seen[p]) continue;
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    stack.push(p);
    seen[p] = 1;
    while (stack.length) {
      const q = stack.pop()!;
      const x = q % W, y = (q - x) / W;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && navy[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
      if (x < W - 1 && navy[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
      if (y > 0 && navy[q - W] && !seen[q - W]) { seen[q - W] = 1; stack.push(q - W); }
      if (y < H - 1 && navy[q + W] && !seen[q + W]) { seen[q + W] = 1; stack.push(q + W); }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w >= 30 && h >= 30) out.push({ x: x0, y: y0, w, h });
  }
  return out;
}

/** The usual size of a 1x1 slot in this screenshot, in pixels. */
export function slotSize(img: RgbaImage): number | undefined {
  const sq = navyBlobs(img).filter((b) => Math.abs(b.w - b.h) < 0.15 * Math.max(b.w, b.h)).map((b) => Math.min(b.w, b.h)).sort((a, b) => a - b);
  return sq.length ? sq[Math.floor(sq.length / 2)] : undefined;
}

/**
 * Every filled slot. A filled slot is a square whose inner border is mostly navy on all four
 * sides, with its frame (not more navy) just outside. 2x2 slots are found first.
 */
export function findSlots(img: RgbaImage, size = slotSize(img)): Slot[] {
  if (!size) return [];
  const S = size;
  const { width: W, height: H } = img;
  const I = navyIntegral(img);
  const sum = (x0: number, y0: number, x1: number, y1: number) => boxSum(I, W, x0, y0, x1, y1);
  const frac = (x0: number, y0: number, x1: number, y1: number) => sum(x0, y0, x1, y1) / Math.max(1, (x1 - x0) * (y1 - y0));
  const sizes = [...new Set([2 * S + Math.floor(S / 10), 2 * S + Math.floor(S / 20), 2 * S, S])];
  const found: (Slot & { score: number })[] = [];
  for (const size of sizes) {
    const big = size !== S;
    const a = 3, t = Math.max(6, Math.floor(size / 9)), o = big ? 4 : 2;
    const ringArea = (size - 2 * a) ** 2 - (size - 2 * a - 2 * t) ** 2;
    const cands: (Slot & { score: number })[] = [];
    for (let y = 0; y + size < H; y += 2) {
      for (let x = 0; x + size < W; x += 2) {
        const outer = sum(x + a, y + a, x + size - a, y + size - a);
        const inner = sum(x + a + t, y + a + t, x + size - a - t, y + size - a - t);
        const ring = (outer - inner) / ringArea;
        if (ring <= 0.42) continue;
        const sides = Math.min(
          frac(x + a, y + a, x + size - a, y + a + t), frac(x + a, y + size - a - t, x + size - a, y + size - a),
          frac(x + a, y + a, x + a + t, y + size - a), frac(x + size - a - t, y + a, x + size - a, y + size - a),
        );
        if (sides <= 0.12) continue;
        const xo0 = Math.max(0, x - o), yo0 = Math.max(0, y - o), xo1 = Math.min(W, x + size + o), yo1 = Math.min(H, y + size + o);
        const band = (sum(xo0, yo0, xo1, yo1) - sum(x, y, x + size, y + size)) / Math.max(1, (xo1 - xo0) * (yo1 - yo0) - size * size);
        if (band >= (big ? 0.08 : 0.3)) continue;
        if (big) {
          // a block of four small slots has gaps across its middle; a real 2x2 slot doesn't
          const m = Math.floor(size / 2), g = 3;
          const mids = [frac(x + m - g, y + a, x + m + g, y + a + t), frac(x + m - g, y + size - a - t, x + m + g, y + size - a),
            frac(x + a, y + m - g, x + a + t, y + m + g), frac(x + size - a - t, y + m - g, x + size - a, y + m + g)];
          if (mids.filter((v) => v > 0.3).length < 2) continue;
        }
        cands.push({ x, y, size, score: ring - band });
      }
    }
    cands.sort((p, q) => q.score - p.score);
    for (const c of cands) {
      if (found.some((f) => f.size === c.size && f.x + 6 < c.x + c.size && c.x + 6 < f.x + f.size && f.y + 6 < c.y + c.size && c.y + 6 < f.y + f.size)) continue;
      found.push(c);
    }
  }
  const inter = (p: Slot, q: Slot) => Math.max(0, Math.min(p.x + p.size, q.x + q.size) - Math.max(p.x, q.x)) * Math.max(0, Math.min(p.y + p.size, q.y + q.size) - Math.max(p.y, q.y));
  const bigs: Slot[] = [];
  for (const b of found.filter((f) => f.size !== S).sort((p, q) => q.score - p.score)) if (!bigs.some((k) => inter(b, k) > 0)) bigs.push(b);
  const smalls = found.filter((f) => f.size === S && !bigs.some((k) => inter(f, k) > 0.3 * S * S));
  return [...smalls, ...bigs]
    .map(({ x, y, size }) => ({ x, y, size }))
    .sort((p, q) => Math.floor(p.y / 20) - Math.floor(q.y / 20) || p.x - q.x);
}

// ---- recognising the item ----

export const FEATURE = 32;

/** Bilinear resize of an RGB(A) region to FEATURE x FEATURE, as floats (RGB). */
function resizeRegion(img: RgbaImage, x0: number, y0: number, w: number, h: number, bg?: [number, number, number]): Float32Array {
  const out = new Float32Array(FEATURE * FEATURE * 3);
  const { width: W, data } = img;
  for (let j = 0; j < FEATURE; j++) {
    for (let i = 0; i < FEATURE; i++) {
      const sx = x0 + ((i + 0.5) * w) / FEATURE - 0.5;
      const sy = y0 + ((j + 0.5) * h) / FEATURE - 0.5;
      const xa = Math.max(x0, Math.min(x0 + w - 1, Math.floor(sx))), ya = Math.max(y0, Math.min(y0 + h - 1, Math.floor(sy)));
      const xb = Math.min(x0 + w - 1, xa + 1), yb = Math.min(y0 + h - 1, ya + 1);
      const fx = Math.max(0, Math.min(1, sx - xa)), fy = Math.max(0, Math.min(1, sy - ya));
      for (let c = 0; c < 3; c++) {
        const px = (xx: number, yy: number) => {
          const k = (yy * W + xx) * 4;
          if (!bg) return data[k + c];
          const al = data[k + 3] / 255;
          return data[k + c] * al + bg[c] * (1 - al);
        };
        const v = px(xa, ya) * (1 - fx) * (1 - fy) + px(xb, ya) * fx * (1 - fy) + px(xa, yb) * (1 - fx) * fy + px(xb, yb) * fx * fy;
        out[(j * FEATURE + i) * 3 + c] = v;
      }
    }
  }
  return out;
}

/** What a slot looks like, small, for comparing with item pictures. */
export function slotFeature(img: RgbaImage, s: Slot): Float32Array {
  const p = Math.max(2, Math.floor(s.size / 30));
  return resizeRegion(img, s.x + p, s.y + p, s.size - 2 * p, s.size - 2 * p);
}

const SLOT_BG: [number, number, number] = [6, 4, 26];

/** What an item picture (RGBA, transparent background) looks like in a slot. */
export function iconFeature(icon: RgbaImage): Float32Array {
  // pad to a square, centred, the way the game draws it
  const m = Math.max(icon.width, icon.height);
  const sq = { width: m, height: m, data: new Uint8ClampedArray(m * m * 4) };
  const ox = Math.floor((m - icon.width) / 2), oy = Math.floor((m - icon.height) / 2);
  for (let y = 0; y < icon.height; y++) {
    sq.data.set(icon.data.subarray(y * icon.width * 4, (y + 1) * icon.width * 4), ((y + oy) * m + ox) * 4);
  }
  return resizeRegion(sq, 0, 0, m, m, SLOT_BG);
}

// the stack number sits in the top-left; it counts for little when comparing pictures
const WEIGHTS = (() => {
  const w = new Float32Array(FEATURE * FEATURE);
  for (let j = 0; j < FEATURE; j++) for (let i = 0; i < FEATURE; i++) w[j * FEATURE + i] = j < (FEATURE * 2) / 5 && i < FEATURE / 2 ? 0.15 : 1;
  return w;
})();
const WEIGHT_SUM = WEIGHTS.reduce((a, b) => a + b, 0);

export function featureDistance(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let p = 0; p < FEATURE * FEATURE; p++) {
    const k = p * 3;
    const dr = a[k] - b[k], dg = a[k + 1] - b[k + 1], db = a[k + 2] - b[k + 2];
    d += (dr * dr + dg * dg + db * db) * WEIGHTS[p];
  }
  return d / WEIGHT_SUM;
}

export interface IconRef {
  name: string;
  feature: Float32Array;
  /** a picture the user confirmed for this exact slot look: trusted more */
  learned?: boolean;
}

export interface Guess {
  name: string;
  distance: number;
}

/** Best matches for a slot, closest first. Learned pictures win ties. */
export function matchSlot(f: Float32Array, refs: IconRef[], k = 5): Guess[] {
  const best = new Map<string, number>();
  for (const r of refs) {
    const d = featureDistance(f, r.feature) * (r.learned ? 0.7 : 1);
    if (d < (best.get(r.name) ?? Infinity)) best.set(r.name, d);
  }
  return [...best].map(([name, distance]) => ({ name, distance })).sort((a, b) => a.distance - b.distance).slice(0, k);
}

/** How sure a match is: "sure" when it is close and clearly ahead of the runner-up. */
export function confidence(g: Guess[]): "sure" | "likely" | "unsure" {
  if (!g.length) return "unsure";
  const [a, b] = g;
  if (a.distance < 1500 && (!b || b.distance > a.distance * 1.4)) return "sure";
  if (a.distance < 3000) return "likely";
  return "unsure";
}

// ---- reading the stack count ----

export interface DigitTemplates {
  size: [number, number];
  glyphs: { d: string; p: number[] }[];
}

/** Read the number in a slot's top-left corner, or undefined when there isn't one we can read. */
export function readCount(img: RgbaImage, s: Slot, t: DigitTemplates): number | undefined {
  const { width: W, data } = img;
  const x0 = s.x + 1, y0 = s.y + 1;
  const w = Math.floor(s.size * 0.62), h = Math.floor(s.size * 0.36);
  // light grey/white pixels, relative to the brightest grey in the corner
  const mn = new Float32Array(w * h), grey = new Uint8Array(w * h);
  const greys: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = ((y0 + y) * W + x0 + x) * 4;
    const r = data[k], g = data[k + 1], b = data[k + 2];
    const lo = Math.min(r, g, b), hi = Math.max(r, g, b);
    mn[y * w + x] = lo;
    if (hi - lo < 45) { grey[y * w + x] = 1; greys.push(lo); }
  }
  if (!greys.length) return undefined;
  greys.sort((a, b) => a - b);
  const top = greys[Math.floor(greys.length * 0.99)];
  const cut = Math.max(85, 0.72 * top);
  const on = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) on[p] = grey[p] && mn[p] > cut ? 1 : 0;
  // connected pieces
  const lab = new Int32Array(w * h);
  const boxes: { x0: number; y0: number; x1: number; y1: number; id: number }[] = [];
  let id = 0;
  for (let p = 0; p < w * h; p++) {
    if (!on[p] || lab[p]) continue;
    id++;
    const st = [p];
    lab[p] = id;
    const bx = { x0: w, y0: h, x1: 0, y1: 0, id };
    while (st.length) {
      const q = st.pop()!;
      const x = q % w, y = (q - x) / w;
      bx.x0 = Math.min(bx.x0, x); bx.x1 = Math.max(bx.x1, x); bx.y0 = Math.min(bx.y0, y); bx.y1 = Math.max(bx.y1, y);
      for (const n of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, y > 0 ? q - w : -1, y < h - 1 ? q + w : -1]) {
        if (n >= 0 && on[n] && !lab[n]) { lab[n] = id; st.push(n); }
      }
    }
    boxes.push(bx);
  }
  let parts = boxes.filter((b) => {
    const bh = b.y1 - b.y0 + 1, bw = b.x1 - b.x0 + 1;
    return bh >= s.size * 0.12 && bh <= s.size * 0.3 && bw <= s.size * 0.25;
  });
  if (!parts.length) return undefined;
  const H = Math.max(...parts.map((b) => b.y1 - b.y0 + 1));
  parts = parts.filter((b) => b.y1 - b.y0 + 1 > 0.6 * H).sort((a, b) => a.x0 - b.x0);
  const run = [parts[0]];
  for (const b of parts.slice(1)) {
    if (b.x0 - run[run.length - 1].x1 < s.size * 0.08) run.push(b);
    else break;
  }
  const [tw, th] = t.size;
  let text = "";
  for (const b of run) {
    // scale the piece to the template size
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
    const g = new Float32Array(tw * th);
    for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) {
      // area sample
      let acc = 0, n = 0;
      const sx0 = b.x0 + (i * bw) / tw, sx1 = b.x0 + ((i + 1) * bw) / tw, sy0 = b.y0 + (j * bh) / th, sy1 = b.y0 + ((j + 1) * bh) / th;
      for (let y = Math.floor(sy0); y < Math.max(Math.floor(sy0) + 1, Math.ceil(sy1)); y++) for (let x = Math.floor(sx0); x < Math.max(Math.floor(sx0) + 1, Math.ceil(sx1)); x++) {
        acc += lab[y * w + x] === b.id ? 1 : 0;
        n++;
      }
      g[j * tw + i] = n ? acc / n : 0;
    }
    let best = "", bd = Infinity;
    for (const tpl of t.glyphs) {
      let d = 0;
      for (let k = 0; k < g.length; k++) d += (g[k] - tpl.p[k]) ** 2;
      if (d < bd) { bd = d; best = tpl.d; }
    }
    text += best;
  }
  const n = Number(text);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** The number Windows' text recognition read inside a slot's top-left corner, if any. */
export function countFromWords(words: { text: string; x: number; y: number; w: number; h: number }[], s: Slot): number | undefined {
  const inCorner = words.filter((wd) => {
    const cx = wd.x + wd.w / 2, cy = wd.y + wd.h / 2;
    return cx > s.x && cx < s.x + s.size * 0.7 && cy > s.y && cy < s.y + s.size * 0.4 && /^\d[\d,.]*$/.test(wd.text.replace(/[oO]/g, "0").replace(/[lI|]/g, "1"));
  });
  if (!inCorner.length) return undefined;
  const t = inCorner.sort((a, b) => a.x - b.x)[0].text.replace(/[oO]/g, "0").replace(/[lI|]/g, "1").replace(/[,.]/g, "");
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * The tier mark the game draws in a slot's bottom-right corner: II for Greater, III for Perfect.
 * The item pictures are the same for every tier, so this is the only way to tell them apart.
 * Returns 2 or 3, or 0 when there is no mark.
 */
export function tierMark(img: RgbaImage, s: Slot): 0 | 2 | 3 {
  const x0 = Math.round(s.x + s.size * 0.6), x1 = Math.min(img.width, Math.round(s.x + s.size * 0.96));
  const y0 = Math.round(s.y + s.size * 0.6), y1 = Math.min(img.height, Math.round(s.y + s.size * 0.95));
  const h = y1 - y0;
  if (h < 4 || x1 - x0 < 4) return 0;
  const runs: [number, number][] = [];
  let start = -1;
  for (let x = x0; x <= x1; x++) {
    let n = 0;
    if (x < x1)
      for (let y = y0; y < y1; y++) {
        const i = (y * img.width + x) * 4;
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mx > 105 && mx - mn < 35) n++;
      }
    const bar = n >= h * 0.3;
    if (bar && start < 0) start = x;
    if (!bar && start >= 0) { runs.push([start, x]); start = -1; }
  }
  // numeral strokes: thin, not touching the left edge of the corner, close together
  const strokes = runs.filter(([a, b]) => a > x0 + 2 && b - a >= 2 && b - a <= s.size * 0.08);
  if (strokes.length !== runs.length) return 0;
  if (strokes.length === 2 || strokes.length === 3) {
    const span = strokes[strokes.length - 1][1] - strokes[0][0];
    if (span <= s.size * 0.3) return strokes.length as 2 | 3;
  }
  return 0;
}

const TIER_WORD = /^(Lesser|Greater|Perfect) /;

/** The name of the same item at the tier the slot shows, when that variant exists in `names`. */
export function withTier(name: string, tier: 0 | 2 | 3, names: Set<string>): string {
  const base = name.replace(TIER_WORD, "");
  // no mark: the plain item, unless the family has no plain one (Lesser/Greater Jeweller's have their own pictures)
  const options = tier === 2 ? [`Greater ${base}`] : tier === 3 ? [`Perfect ${base}`] : [base];
  const hasFamily = names.has(`Greater ${base}`) || names.has(`Perfect ${base}`);
  if (!hasFamily) return name;
  return options.find((n) => names.has(n)) ?? name;
}
