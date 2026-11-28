// Works out how a filter shows a given item, the way the game does: blocks are checked top to
// bottom, the first match wins, and "Continue" lets a match add its style and keep looking.
// Also lists every item a filter mentions, for an item-first editor.

import { conditionValues, getStyle, isAction, type BlockStyle, type FilterFile, type FilterLine, type Rgba, type Visibility } from "./lootfilter.ts";

export type FilterRarity = "Normal" | "Magic" | "Rare" | "Unique";

export interface FilterItem {
  /** BaseType as the filter sees it: the item name for currency, gems and stackables */
  baseType: string;
  itemClass?: string;
  rarity?: FilterRarity;
  stackSize?: number;
  itemLevel?: number;
  quality?: number;
  corrupted?: boolean;
  identified?: boolean;
}

export interface MatchContext {
  /** level of the area the item drops in */
  areaLevel?: number;
}

export interface FilterMatch {
  visibility: Visibility;
  style: BlockStyle;
  /** index of the block that decided the result (the last one, when Continue blocks were involved) */
  block?: number;
  label?: string;
  /** every block that matched, in order (more than one only with Continue) */
  blocks: number[];
}

const RARITIES: FilterRarity[] = ["Normal", "Magic", "Rare", "Unique"];
const OPS = /^(==|=|!=|!|<=|>=|<|>)$/;

function splitOp(l: FilterLine): { op: string; values: string[] } {
  const first = /^(==|!=|<=|>=|=|!|<|>)\s*/.exec(l.args);
  return { op: first ? first[1] : "", values: conditionValues(l).filter((v) => !OPS.test(v)) };
}

function compareNum(v: number, op: string, targets: number[]): boolean {
  switch (op) {
    case "<": return targets.some((t) => v < t);
    case "<=": return targets.some((t) => v <= t);
    case ">": return targets.some((t) => v > t);
    case ">=": return targets.some((t) => v >= t);
    case "!":
    case "!=": return targets.every((t) => v !== t);
    default: return targets.some((t) => v === t);
  }
}

function matchText(v: string | undefined, op: string, targets: string[]): boolean {
  if (v === undefined) return op === "!" || op === "!=";
  const lv = v.toLowerCase();
  const hit = op === "==" ? targets.some((t) => t.toLowerCase() === lv) : targets.some((t) => lv.includes(t.toLowerCase()));
  return op === "!" || op === "!=" ? !hit : hit;
}

const NUMERIC: Record<string, (i: FilterItem, c: MatchContext) => number> = {
  AreaLevel: (_, c) => c.areaLevel ?? 1,
  ItemLevel: (i, c) => i.itemLevel ?? c.areaLevel ?? 1,
  StackSize: (i) => i.stackSize ?? 1,
  Quality: (i) => i.quality ?? 0,
  Sockets: () => 0,
  DropLevel: () => 1,
  Height: () => 1,
  Width: () => 1,
  GemLevel: () => 1,
  WaystoneTier: () => 0,
  UnidentifiedItemTier: () => 0,
  BaseArmour: () => 0,
  BaseEvasion: () => 0,
  BaseEnergyShield: () => 0,
};

const BOOLEAN: Record<string, (i: FilterItem) => boolean> = {
  Corrupted: (i) => !!i.corrupted,
  Identified: (i) => !!i.identified,
  Mirrored: () => false,
  Fractured: () => false,
  Synthesised: () => false,
  AnyEnchantment: () => false,
  HasImplicitMod: () => false,
  TwiceCorrupted: () => false,
  Replica: () => false,
  ElderItem: () => false,
  ShaperItem: () => false,
};

/** Does one condition line hold for this item? Conditions we can't know about count as not matching. */
export function conditionHolds(l: FilterLine, item: FilterItem, ctx: MatchContext = {}): boolean {
  const { op, values } = splitOp(l);
  if (l.keyword === "BaseType") return matchText(item.baseType, op, values);
  // an item whose class we don't know gets the benefit of the doubt
  if (l.keyword === "Class") return item.itemClass === undefined ? true : matchText(item.itemClass, op, values);
  if (l.keyword === "Rarity") {
    const r = RARITIES.indexOf(item.rarity ?? "Normal");
    const t = values.map((v) => RARITIES.indexOf(v as FilterRarity)).filter((x) => x >= 0);
    return t.length > 0 && compareNum(r, op, t);
  }
  const num = NUMERIC[l.keyword];
  if (num) {
    const t = values.map(Number).filter(Number.isFinite);
    return t.length > 0 && compareNum(num(item, ctx), op, t);
  }
  const bool = BOOLEAN[l.keyword];
  if (bool) return bool(item) === /^true$/i.test(values[0] ?? "");
  return false;
}

function mergeStyle(a: BlockStyle, b: BlockStyle): BlockStyle {
  const out: BlockStyle = { ...a };
  for (const [k, v] of Object.entries(b)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

/** How the filter shows an item. With no matching block the game shows it with default colours. */
export function matchFilter(f: FilterFile, item: FilterItem, ctx: MatchContext = {}): FilterMatch {
  let res: FilterMatch = { visibility: "Show", style: {}, blocks: [] };
  for (let i = 0; i < f.blocks.length; i++) {
    const b = f.blocks[i];
    const conds = b.lines.filter((l) => !isAction(l.keyword));
    if (!conds.every((l) => conditionHolds(l, item, ctx))) continue;
    res = { visibility: b.visibility, style: mergeStyle(res.style, getStyle(b)), block: i, label: b.label, blocks: [...res.blocks, i] };
    if (!b.lines.some((l) => l.keyword === "Continue")) break;
  }
  return res;
}

/** The game's text colour for an item when the filter doesn't set one. */
export function defaultTextColor(item: FilterItem): Rgba {
  const c = (item.itemClass ?? "").toLowerCase();
  if (c.includes("currency") || c.includes("socketable") || c.includes("omen")) return { r: 170, g: 158, b: 130, a: 255 };
  if (c.includes("gem")) return { r: 27, g: 162, b: 155, a: 255 };
  switch (item.rarity) {
    case "Magic": return { r: 136, g: 136, b: 255, a: 255 };
    case "Rare": return { r: 255, g: 255, b: 119, a: 255 };
    case "Unique": return { r: 175, g: 96, b: 37, a: 255 };
    default: return { r: 200, g: 200, b: 200, a: 255 };
  }
}

export interface FilterCatalogItem {
  baseType: string;
  itemClass?: string;
}

/**
 * Every item name a filter lists by exact BaseType, with the item class the same block names
 * (when it names exactly one). Sorted by name.
 */
export function filterCatalog(f: FilterFile): FilterCatalogItem[] {
  const out = new Map<string, FilterCatalogItem>();
  for (const b of f.blocks) {
    const cls = b.lines.filter((l) => l.keyword === "Class").map(splitOp).find((c) => c.values.length === 1 && c.op !== "!" && c.op !== "!=");
    for (const l of b.lines) {
      if (l.keyword !== "BaseType") continue;
      const { op, values } = splitOp(l);
      if (op !== "==") continue;
      for (const v of values) {
        if (v.startsWith("__")) continue;
        const prev = out.get(v);
        if (!prev || (!prev.itemClass && cls)) out.set(v, { baseType: v, itemClass: cls?.values[0] ?? prev?.itemClass });
      }
    }
  }
  return [...out.values()].sort((a, b) => a.baseType.localeCompare(b.baseType));
}

/** Item classes a filter mentions, sorted. */
export function filterClasses(f: FilterFile): string[] {
  const s = new Set<string>();
  for (const b of f.blocks) for (const l of b.lines) if (l.keyword === "Class") for (const v of splitOp(l).values) s.add(v);
  return [...s].sort();
}

// ---- reading item names off a screenshot ----

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();

function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      best = Math.min(best, cur[j]);
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

export interface ScannedLabel {
  baseType: string;
  stackSize?: number;
  /** the OCR text it came from */
  text: string;
}

/**
 * Match text read off the screen (one string per line) against known item names.
 * Handles stack prefixes ("20x Chaos Orb"), several labels read as one line, and small OCR slips.
 */
export function matchScannedText(lines: string[], names: string[]): ScannedLabel[] {
  const known = names.map((n) => ({ n, k: norm(n) })).filter((x) => x.k.length >= 3).sort((a, b) => b.k.length - a.k.length);
  const exact = new Map(known.map((x) => [x.k, x.n]));
  const found: ScannedLabel[] = [];
  for (const raw of lines) {
    let line = ` ${norm(raw)} `;
    if (line.trim().length < 3) continue;
    // several labels side by side can come back as one line: take every known name it contains
    let hit = false;
    for (const { n, k } of known) {
      const at = line.indexOf(` ${k} `);
      if (at === -1) continue;
      const before = line.slice(0, at).trim().split(" ").pop() ?? "";
      const stack = /^(\d+)x$/.exec(before);
      found.push({ baseType: n, stackSize: stack ? Number(stack[1]) : undefined, text: raw });
      line = line.slice(0, at) + " " + line.slice(at + k.length + 2) + " ";
      hit = true;
    }
    if (hit) continue;
    // otherwise allow a couple of misread letters on the whole line
    const m = /^(\d+)\s*x\s+(.*)$/.exec(norm(raw));
    const body = m ? m[2] : norm(raw);
    if (exact.has(body)) continue;
    const max = body.length > 12 ? 2 : 1;
    let best: { n: string; d: number } | undefined;
    for (const { n, k } of known) {
      const d = levenshtein(body, k, max);
      if (d <= max && (!best || d < best.d)) best = { n, d };
    }
    if (best) found.push({ baseType: best.n, stackSize: m ? Number(m[1]) : undefined, text: raw });
  }
  return found;
}

// ---- reading the game's log ----

export interface AreaInfo {
  /** e.g. "Whakapanu Island" (from "You have entered …") */
  name?: string;
  /** internal area id, e.g. "G1_town" */
  id?: string;
  level?: number;
  /** the last character that levelled up in this log, e.g. { name: "Eren", class: "Monk", level: 12 } */
  character?: { name: string; class: string; level: number };
}

/** The current area (and the latest character level-up), from the tail of the game's Client.txt log. */
export function parseClientLog(text: string): AreaInfo {
  const info: AreaInfo = {};
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0 && (info.level === undefined || !info.character); i--) {
    const l = lines[i];
    if (!info.character) {
      const c = /: (\S+) \(([^)]+)\) is now level (\d+)/.exec(l);
      if (c) info.character = { name: c[1], class: c[2], level: Number(c[3]) };
    }
    if (info.level === undefined) {
      const g = /Generating level (\d+) area "([^"]+)"/.exec(l);
      if (g) {
        info.level = Number(g[1]);
        info.id = g[2];
        continue;
      }
      if (info.name === undefined) {
        const e = /: You have entered (.+?)\.?\s*$/.exec(l);
        if (e) info.name = e[1];
      }
    }
  }
  return info;
}
