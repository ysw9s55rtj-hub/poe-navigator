import { describe, expect, it } from "vitest";
import {
  apply,
  atlasEntries,
  atlasBounds,
  AtlasCanvas,
  classifyIcon,
  ICON_KINDS,
  matchPair,
  mergeSightings,
  parseAtlasTooltip,
  placeShots,
  prepareShot,
  searchAtlas,
  shotNodes,
  findBadges,
  findNodes,
  type Badge,
  type RgbaImage,
} from "../src/index.ts";

/** A big random "terrain" with blobs and edges at many sizes, seeded. */
function terrain(W: number, H: number, seed = 3): Float32Array {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const v = new Float32Array(W * H).fill(60);
  for (let k = 0; k < 900; k++) {
    const cx = rnd() * W, cy = rnd() * H, r = 4 + rnd() * 40, c = rnd() * 150 - 50;
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(H, cy + r); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(W, cx + r); x++)
        if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) v[y * W + x] += c * 0.5;
  }
  return v;
}

/** Cut a w×h view out of the terrain: view pixel (x, y) shows terrain point (ox + x/z, oy + y/z). */
function view(t: Float32Array, TW: number, ox: number, oy: number, z: number, w: number, h: number): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = t[Math.floor(oy + y / z) * TW + Math.floor(ox + x / z)];
      const i = (y * w + x) * 4;
      data[i] = v; data[i + 1] = v * 0.9; data[i + 2] = v * 0.7; data[i + 3] = 255;
    }
  return { width: w, height: h, data };
}

describe("atlas stitching", () => {
  const TW = 2400, TH = 1200;
  const t = terrain(TW, TH);
  const a = view(t, TW, 100, 100, 1, 1280, 540);
  const b = view(t, TW, 600, 300, 1, 1280, 540);
  const c = view(t, TW, 900, 150, 1.25, 1280, 540);

  it("finds the shift between two overlapping shots", () => {
    const m = matchPair(prepareShot(a, []), prepareShot(b, []))!;
    expect(m).toBeDefined();
    // b's (0,0) is terrain (600,300), which is a's (500,200)
    const [x, y] = apply(m.h, 0, 0);
    expect(x).toBeCloseTo(500, -1);
    expect(y).toBeCloseTo(200, -1);
  });

  it("copes with a different zoom", () => {
    const m = matchPair(prepareShot(a, []), prepareShot(c, []))!;
    expect(m).toBeDefined();
    // c's (400, 200) is terrain (1220, 310), which is a's (1120, 210)
    const [x, y] = apply(m.h, 400, 200);
    expect(Math.abs(x - 1120)).toBeLessThan(6);
    expect(Math.abs(y - 210)).toBeLessThan(6);
  });

  it("says no for shots that don't overlap", () => {
    const far = view(t, TW, 1100, 650, 1, 1280, 540);
    expect(matchPair(prepareShot(a, []), prepareShot(far, []))).toBeUndefined();
  });

  it("places shots through their links and paints them", () => {
    const m = matchPair(prepareShot(a, []), prepareShot(b, []))!;
    const places = placeShots(3, [{ a: 0, b: 1, m }], 0);
    expect(places[0]!.inliers).toBe(Infinity);
    expect(places[1]).toBeDefined();
    expect(places[2]).toBeUndefined();
    const bounds = atlasBounds([a, b, c], places);
    expect(bounds.width).toBeGreaterThan(1700);
    const canvas = new AtlasCanvas(bounds, 0.25);
    canvas.paint(a, places[0]!.h, []);
    canvas.paint(b, places[1]!.h, []);
    expect(canvas.data[3]).toBe(255);
  });
});

/** Draw an icon: dark gap, bright metal rim, dark outline, coloured inside. */
function drawBadge(img: RgbaImage, cx: number, cy: number, r: number, rgb: [number, number, number]) {
  for (let y = cy - r - 4; y <= cy + r + 4; y++)
    for (let x = cx - r - 4; x <= cx + r + 4; x++) {
      const d = Math.hypot(x - cx, y - cy);
      const i = (y * img.width + x) * 4;
      let c: number[] | undefined;
      if (d < r - 4) c = rgb;
      else if (d < r - 1.5) c = [30, 30, 30];
      else if (d < r + 0.8) c = [170, 160, 140];
      else if (d < r + 3.2) c = [15, 15, 15];
      if (c) { img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; }
    }
}

describe("atlas detection", () => {
  const W = 1940, H = 970; // radius 10 at this height
  const img: RgbaImage = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
  for (let i = 0; i < W * H; i++) { img.data[i * 4] = 60; img.data[i * 4 + 1] = 70; img.data[i * 4 + 2] = 50; img.data[i * 4 + 3] = 255; }
  drawBadge(img, 800, 400, 10, [200, 40, 40]);
  drawBadge(img, 830, 400, 10, [220, 200, 120]);
  // green node marker under the pair of icons
  for (let y = 419; y <= 425; y++) for (let x = 812; x <= 818; x++) { const i = (y * W + x) * 4; img.data[i] = 40; img.data[i + 1] = 230; img.data[i + 2] = 60; }

  it("finds icons and markers and groups them into a node", () => {
    const badges = findBadges(img);
    expect(badges.map((b) => Math.round(b.x)).sort()).toEqual([800, 830]);
    const marks = findNodes(img);
    expect(marks).toHaveLength(1);
    expect(marks[0].kind).toBe("completed");
    const nodes = shotNodes(badges, marks, 10);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].icons).toHaveLength(2);
    expect(nodes[0].status).toBe("completed");
  });

  it("makes a node from icons with no marker under them", () => {
    const b: Badge = { x: 100, y: 100, r: 10, score: 1, f: ICON_KINDS[0].f };
    const nodes = shotNodes([b], [], 10);
    expect(nodes[0]).toMatchObject({ x: 100, y: 122, status: "unknown" });
    expect(nodes[0].icons[0].kind).toBe("delirium");
  });
});

describe("atlas model", () => {
  it("classifies icons, and your own examples win", () => {
    const boss = ICON_KINDS.find((k) => k.id === "boss")!.f;
    expect(classifyIcon(boss).kind).toBe("boss");
    expect(classifyIcon(boss, [{ kind: "breach", f: boss }]).kind).toBe("breach");
    expect(classifyIcon(new Array(30).fill(5)).kind).toBe("unknown");
  });

  it("reads a node tooltip", () => {
    const tip = parseAtlasTooltip(["WORLD", "Search here", "PLANTATION", "Biome: Grass", "Area contains a Mirror of Delirium", "A mad Thane rules over ruin.", "Requires: Waystone (Tier 6) or higher", "Life 1/1"]);
    expect(tip).toEqual({ name: "Plantation", biome: "Grass", tier: 6, details: ["Area contains a Mirror of Delirium", "A mad Thane rules over ruin."] });
    expect(parseAtlasTooltip(["Mana 697/697"])).toBeUndefined();
  });

  it("merges sightings (newest wins), names hovered nodes, and searches", () => {
    const id = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const shift = [1, 0, 100, 0, 1, 0, 0, 0, 1];
    const nodes = mergeSightings([
      { shot: "old", takenAt: 1, h: id, r: 10, nodes: [{ x: 200, y: 200, status: "available", icons: [{ kind: "delirium", f: [] }] }] },
      { shot: "new", takenAt: 2, h: shift, r: 10, nodes: [{ x: 101, y: 201, status: "completed", icons: [] }, { x: 400, y: 50, status: "available", icons: [] }], hovered: { x: 102, y: 205, tip: { name: "Crypt", biome: "Desert", tier: 15, details: [] } } },
      { shot: "lost", takenAt: 3, r: 10, nodes: [{ x: 0, y: 0, status: "completed", icons: [] }] },
    ]);
    expect(nodes).toHaveLength(2);
    const crypt = nodes.find((n) => n.tip)!;
    expect(crypt).toMatchObject({ status: "completed", icons: ["delirium"], shot: "new" });
    const entries = atlasEntries(nodes, [{ id: "n1", x: 202, y: 199, note: "juicy", starred: true, updated: 0 }, { id: "pin", x: 900, y: 900, name: "Citadel?", updated: 0 }]);
    expect(entries).toHaveLength(3);
    expect(searchAtlas(entries, "crypt t15").length).toBe(1);
    expect(searchAtlas(entries, "desert delirium juicy").length).toBe(1);
    expect(searchAtlas(entries, "starred").length).toBe(1);
    expect(searchAtlas(entries, "citadel").length).toBe(1);
    expect(searchAtlas(entries, "completed").length).toBe(1);
  });
});
