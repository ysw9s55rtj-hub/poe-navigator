// The atlas map model: turns what was found on each screenshot (content icons, node markers,
// tooltips) into one list of map nodes in atlas coordinates, merges repeat sightings across
// shots (newest wins), and searches them together with your own names, notes and bookmarks.

import { apply, invert, localScale, type Mat3 } from "./atlasstitch.ts";
import type { Badge, NodeMark } from "./atlasdetect.ts";

// ---- content icon kinds ----

export interface IconKind {
  id: string;
  label: string;
  /** colour signature (see badgeFeature) of a typical icon of this kind */
  f: number[];
}

/**
 * Icon kinds learned from real atlas screenshots. Delirium, Corruption and the map boss were
 * confirmed from node tooltips; the rest are named by how they look until you rename them.
 */
export const ICON_KINDS: IconKind[] = [
  { id: "delirium", label: "Delirium", f: [0.58, 0.48, 0.37, 0.52, 0.4, 0.33, 0.37, 0.33, 0.27, 1.48, 1.29, 0.92, 1.05, 0.97, 0.77, 1.23, 1.0, 0.68, 1.8, 1.62, 1.09, 1.83, 1.72, 1.19, 1.78, 1.61, 1.07, 0.4, 0.36, 0.26] },
  { id: "corruption", label: "Corruption", f: [1.09, 0.42, 0.43, 1.51, 0.57, 0.6, 1.38, 0.47, 0.5, 1.88, 0.64, 0.73, 2.35, 0.86, 0.97, 1.87, 0.67, 0.74, 1.45, 0.47, 0.54, 1.65, 0.54, 0.64, 1.58, 0.55, 0.64, 0.36, 0.13, 0.14] },
  { id: "corruption", label: "Corruption", f: [1.31, 0.23, 0.21, 2.25, 0.31, 0.33, 2.0, 0.28, 0.29, 1.93, 0.4, 0.46, 2.98, 0.57, 0.64, 2.46, 0.43, 0.49, 1.49, 0.34, 0.39, 1.98, 0.48, 0.55, 1.98, 0.44, 0.48, 0.42, 0.08, 0.09] },
  { id: "boss", label: "Map boss", f: [0.87, 0.9, 0.94, 1.06, 1.08, 1.17, 1.27, 1.28, 1.29, 0.78, 0.81, 0.86, 1.32, 1.34, 1.4, 0.94, 0.96, 0.99, 0.78, 0.79, 0.83, 0.82, 0.83, 0.84, 0.81, 0.82, 0.86, 0.58, 0.59, 0.61] },
  { id: "blue-orb", label: "Blue orb", f: [0.57, 0.77, 1.17, 0.88, 1.18, 1.69, 0.61, 0.86, 1.4, 0.47, 0.73, 1.06, 1.37, 1.89, 2.07, 0.55, 0.91, 1.34, 0.28, 0.48, 0.69, 0.48, 0.82, 1.08, 0.38, 0.62, 0.93, 0.29, 0.42, 0.57] },
  { id: "blue-claws", label: "Blue claws", f: [0.54, 0.75, 0.9, 0.68, 1.19, 1.38, 0.57, 0.76, 0.95, 0.62, 1.0, 1.21, 0.97, 1.55, 1.86, 0.67, 1.18, 1.4, 0.56, 0.84, 1.25, 0.58, 0.79, 0.98, 0.65, 0.92, 1.08, 0.28, 0.44, 0.53] },
  { id: "purple-orb", label: "Purple orb", f: [1.4, 0.67, 1.58, 1.56, 1.0, 1.65, 1.4, 0.69, 1.55, 0.97, 0.37, 1.26, 1.55, 1.08, 1.66, 1.19, 0.53, 1.34, 0.56, 0.14, 0.93, 0.66, 0.24, 0.94, 0.39, 0.08, 0.52, 0.65, 0.33, 0.76] },
  { id: "crystal", label: "Crystal", f: [0.28, 0.45, 0.77, 0.84, 0.97, 1.07, 0.31, 0.35, 0.44, 0.55, 0.75, 1.14, 1.1, 1.34, 1.5, 0.55, 0.62, 0.74, 1.39, 1.75, 2.07, 1.27, 1.47, 1.72, 0.59, 0.7, 0.89, 0.33, 0.4, 0.48] },
  { id: "cube", label: "Stone cube", f: [1.56, 1.41, 1.18, 1.72, 1.58, 1.4, 1.2, 1.07, 0.89, 1.18, 1.06, 0.91, 1.21, 1.1, 0.96, 1.06, 0.91, 0.74, 0.78, 0.68, 0.55, 0.67, 0.58, 0.47, 0.65, 0.56, 0.44, 0.39, 0.35, 0.29] },
  { id: "runes", label: "Orange runes", f: [1.32, 0.98, 0.6, 1.45, 0.89, 0.55, 1.39, 0.97, 0.63, 1.35, 0.95, 0.56, 1.05, 0.71, 0.47, 1.39, 1.1, 0.88, 1.55, 1.11, 0.71, 1.53, 1.02, 0.59, 1.56, 1.22, 0.9, 0.44, 0.31, 0.2] },
  { id: "figures", label: "Two figures", f: [1.99, 0.86, 0.03, 2.35, 1.15, 0.27, 2.09, 1.26, 0.3, 1.74, 0.62, 0.06, 2.76, 1.73, 0.41, 1.23, 0.62, 0.15, 0.72, 0.22, 0.03, 1.45, 0.56, 0.15, 1.95, 1.26, 0.53, 0.38, 0.19, 0.04] },
  { id: "red-beast", label: "Red beast", f: [0.7, 0.36, 0.35, 0.7, 0.29, 0.34, 0.51, 0.3, 0.27, 1.7, 0.89, 0.78, 1.12, 0.81, 0.74, 1.4, 0.61, 0.57, 2.3, 1.33, 1.04, 2.21, 1.55, 1.2, 2.52, 1.48, 1.07, 0.42, 0.25, 0.21] },
  { id: "pale", label: "Pale stripes", f: [1.46, 1.15, 0.78, 1.45, 1.21, 0.9, 0.8, 0.69, 0.53, 1.51, 1.24, 0.88, 1.34, 1.16, 0.86, 0.93, 0.86, 0.7, 1.3, 1.08, 0.83, 1.1, 1.03, 0.84, 0.5, 0.5, 0.41, 0.47, 0.4, 0.3] },
];

/** An icon you named yourself; used alongside the built-in kinds from then on. */
export interface IconExample {
  kind: string;
  f: number[];
}

/** Icons further than this from every known kind are "unknown". */
export const ICON_UNKNOWN = 1.0;

const dist = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
};

/** The kind of a content icon from its colour signature: nearest example, built-in or yours. */
export function classifyIcon(f: number[], examples: IconExample[] = []): { kind: string; d: number } {
  let best = { kind: "unknown", d: Infinity };
  for (const k of ICON_KINDS) {
    const d = dist(f, k.f);
    if (d < best.d) best = { kind: k.id, d };
  }
  // your own examples count a little more, so a correction sticks
  for (const e of examples) {
    const d = dist(f, e.f) * 0.85;
    if (d <= best.d) best = { kind: e.kind, d };
  }
  return best.d > ICON_UNKNOWN ? { kind: "unknown", d: best.d } : best;
}

export function iconLabel(kind: string, names: Record<string, string> = {}): string {
  return names[kind] ?? ICON_KINDS.find((k) => k.id === kind)?.label ?? (kind === "unknown" ? "Unknown icon" : kind);
}

// ---- nodes on one shot ----

export type NodeStatus = "completed" | "available" | "unknown";

/** A map node on one shot, in shot pixels. */
export interface ShotNode {
  x: number;
  y: number;
  status: NodeStatus;
  icons: { kind: string; f: number[] }[];
}

/**
 * Groups icons with the node marker under them. Icons float in a row above their node (about
 * two icon radii up, centred over it); icons with no visible marker under them still make a
 * node, placed where the marker would be.
 */
export function shotNodes(badges: Badge[], marks: NodeMark[], r: number, examples: IconExample[] = []): ShotNode[] {
  const out: ShotNode[] = marks.map((m) => ({ x: m.x, y: m.y, status: m.kind, icons: [] }));
  // markers sitting inside an icon are the icon's own colours, not a node
  for (let i = out.length - 1; i >= 0; i--) if (badges.some((b) => Math.hypot(b.x - out[i].x, b.y - out[i].y) < b.r * 1.1)) out.splice(i, 1);
  const rows = [...badges].sort((a, b) => a.x - b.x);
  const used = new Set<Badge>();
  for (const b of rows) {
    if (used.has(b)) continue;
    // icons of one node sit side by side, about 3 radii apart
    const row = [b];
    for (const o of rows) if (!used.has(o) && o !== b && Math.abs(o.y - b.y) < r * 0.6 && o.x > row[row.length - 1].x && o.x - row[row.length - 1].x < r * 3.6) row.push(o);
    for (const o of row) used.add(o);
    const cx = (row[0].x + row[row.length - 1].x) / 2, cy = row.reduce((s, o) => s + o.y, 0) / row.length;
    const icons = row.map((o) => ({ kind: classifyIcon(o.f, examples).kind, f: o.f }));
    let node: ShotNode | undefined, bd = Infinity;
    for (const n of out) {
      const dx = n.x - cx, dy = n.y - cy;
      if (Math.abs(dx) < r * 2 && dy > r * 0.8 && dy < r * 3.5 && Math.hypot(dx, dy) < bd) { node = n; bd = Math.hypot(dx, dy); }
    }
    if (node) node.icons.push(...icons);
    else out.push({ x: cx, y: cy + r * 2.2, status: "unknown", icons });
  }
  return out;
}

// ---- tooltips ----

export interface TooltipInfo {
  name: string;
  biome?: string;
  tier?: number;
  /** other lines: content ("Area contains a Mirror of Delirium"), flavour text */
  details: string[];
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (m) => m.toUpperCase()).trim();

/**
 * Reads a node tooltip from the text on screen (OCR lines, top to bottom): the map name sits
 * just above "Biome: …", and "Requires: Waystone (Tier N)" gives the tier.
 */
export function parseAtlasTooltip(lines: string[]): TooltipInfo | undefined {
  const i = lines.findIndex((l) => /^\s*biome\s*[:;.]?\s*\S/i.test(l));
  if (i < 1) return undefined;
  const name = lines[i - 1].replace(/[^\p{L}\p{N}' -]/gu, "").trim();
  if (!name || name.length > 40) return undefined;
  const biome = lines[i].replace(/^\s*biome\s*[:;.]?\s*/i, "").trim();
  let tier: number | undefined;
  const details: string[] = [];
  for (const l of lines.slice(i + 1, i + 8)) {
    const t = /waystone\s*\(?\s*tier\s*(\d+)/i.exec(l);
    if (t) { tier = Number(t[1]); break; }
    // stop at HUD text further down the screen
    if (/^(life|mana|spirit|shield|ward)\b/i.test(l)) break;
    if (l.trim().length > 3) details.push(l.trim());
  }
  return { name: titleCase(name), biome: biome ? titleCase(biome) : undefined, tier, details: details.slice(0, 4) };
}

// ---- the whole atlas ----

/** What one stored shot contributes. */
export interface ShotSighting {
  shot: string;
  takenAt: number;
  /** shot pixels → atlas pixels; undefined while the shot doesn't link to the others */
  h?: Mat3;
  /** icon rim radius on this shot, shot pixels */
  r: number;
  nodes: ShotNode[];
  /** the node under the mouse when the shot was taken, with its tooltip (desktop capture) */
  hovered?: { x: number; y: number; tip: TooltipInfo };
}

export interface MapNode {
  /** atlas pixels */
  x: number;
  y: number;
  status: NodeStatus;
  icons: string[];
  /** colour signatures, for teaching icon names */
  iconF: number[][];
  /** shot the latest sighting came from, and when */
  shot: string;
  seen: number;
  /** how close two sightings must be to count as the same node (atlas pixels) */
  tol: number;
  tip?: TooltipInfo;
}

/**
 * All nodes on the atlas. Shots are taken newest first, so a node's status and icons come from
 * the newest shot it was found on; tooltips are kept from whichever shot read one.
 */
export function mergeSightings(sightings: ShotSighting[]): MapNode[] {
  const out: MapNode[] = [];
  const order = [...sightings].filter((s) => s.h).sort((a, b) => b.takenAt - a.takenAt);
  for (const s of order) {
    const h = s.h!;
    for (const n of s.nodes) {
      const [x, y] = apply(h, n.x, n.y);
      const tol = s.r * 1.6 * localScale(h, n.x, n.y);
      const hit = out.find((o) => Math.hypot(o.x - x, o.y - y) < Math.max(tol, o.tol));
      if (hit) {
        // older sighting: only fill in what the newer ones lacked
        if (hit.status === "unknown" && n.status !== "unknown") hit.status = n.status;
        if (!hit.icons.length && n.icons.length) { hit.icons = n.icons.map((i) => i.kind); hit.iconF = n.icons.map((i) => i.f); }
        continue;
      }
      out.push({ x, y, status: n.status, icons: n.icons.map((i) => i.kind), iconF: n.icons.map((i) => i.f), shot: s.shot, seen: s.takenAt, tol });
    }
  }
  // tooltips read on any shot name the node under the mouse
  for (const s of order) {
    if (!s.hovered) continue;
    const [x, y] = apply(s.h!, s.hovered.x, s.hovered.y);
    let best: MapNode | undefined, bd = Infinity;
    for (const n of out) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < n.tol * 2.5 && d < bd) { best = n; bd = d; }
    }
    if (best && !best.tip) best.tip = s.hovered.tip;
  }
  return out;
}

/** Your own notes on a node (or a pin anywhere on the atlas), kept in atlas pixels. */
export interface NodeNote {
  id: string;
  x: number;
  y: number;
  name?: string;
  note?: string;
  starred?: boolean;
  tags?: string[];
  updated: number;
}

/** The note that belongs to a node: the nearest one within the node's reach. */
export function noteFor(n: MapNode, notes: NodeNote[]): NodeNote | undefined {
  let best: NodeNote | undefined, bd = Infinity;
  for (const o of notes) {
    const d = Math.hypot(o.x - n.x, o.y - n.y);
    if (d < n.tol * 1.5 && d < bd) { best = o; bd = d; }
  }
  return best;
}

/** One searchable entry: a node with its note, or a note pinned where no node was found. */
export interface AtlasEntry {
  x: number;
  y: number;
  node?: MapNode;
  note?: NodeNote;
  /** name to show: your name, else the tooltip's */
  name?: string;
}

export function atlasEntries(nodes: MapNode[], notes: NodeNote[]): AtlasEntry[] {
  const used = new Set<NodeNote>();
  const out: AtlasEntry[] = nodes.map((n) => {
    const note = noteFor(n, notes);
    if (note) used.add(note);
    return { x: n.x, y: n.y, node: n, note, name: note?.name || n.tip?.name };
  });
  for (const o of notes) if (!used.has(o)) out.push({ x: o.x, y: o.y, note: o, name: o.name });
  return out;
}

/**
 * Search: every word must match the name, biome, tier ("t15"), status, icon names, tags or
 * note. "starred" / "★" finds bookmarks.
 */
export function searchAtlas(entries: AtlasEntry[], query: string, iconNames: Record<string, string> = {}): AtlasEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((e) => {
    const hay = [
      e.name,
      e.node?.tip?.biome,
      e.node?.tip?.tier ? `t${e.node.tip.tier} tier ${e.node.tip.tier}` : "",
      ...(e.node?.tip?.details ?? []),
      e.node?.status,
      ...(e.node?.icons ?? []).map((k) => `${k} ${iconLabel(k, iconNames)}`),
      ...(e.note?.tags ?? []),
      e.note?.note,
      e.note?.starred ? "starred ★ bookmark" : "",
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * When the shot everything is measured from changes (it was removed), notes are carried over:
 * `from` maps the old reference frame onto the new one.
 */
export function moveNotes(notes: NodeNote[], from: Mat3): NodeNote[] {
  return notes.map((n) => {
    const [x, y] = apply(from, n.x, n.y);
    return { ...n, x, y };
  });
}

export { invert as invertMat };
