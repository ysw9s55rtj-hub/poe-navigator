// Crafting helpers on top of the engine: the full mod table for an item (what can roll, at which
// tier and how likely), odds of reaching a goal with each currency, editing mods by hand, and
// reading an item copied from the game.

import { Crafter, MAX_AFFIX, actionCurrency, hasTarget, modText, rollValues, seededRng, type Action, type CraftItem, type CraftModDef, type PoolMod, type Rng, type Target } from "./crafting.ts";
import { parseItemText } from "./itemtext.ts";

// ---- the mod table ----

export interface ModTier {
  pool: PoolMod;
  /** chance this exact tier is the next mod added (by an Exalted Orb, say), 0 when it can't roll now */
  chance: number;
}

export interface ModGroupRow {
  key: string;
  affix: "P" | "S";
  group: string;
  /** stat text with the numbers replaced by # */
  label: string;
  tags: string[];
  tiers: ModTier[];
  /** chance the next added mod is from this group */
  chance: number;
  /** share of all mods of this affix on a fresh rare, ignoring what's on the item */
  baseShare: number;
  status: "on-item" | "blocked" | "open";
  /** tier currently on the item, if any */
  current?: number;
}

export const groupLabel = (def: CraftModDef) => def.x.map((l) => l.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, "#").replace(/(?<![\w#])-?\d+(\.\d+)?/g, "#")).join(" / ");

/** Every mod group that can roll on the item, with tiers and the chance of each being added next. */
export function modTable(c: Crafter, item: CraftItem): ModGroupRow[] {
  const pool = c.pool(item);
  const asRare: CraftItem = { ...item, rarity: item.rarity === "Normal" ? "Rare" : item.rarity };
  const cands = new Set(c.candidates(asRare).map((p) => p.def.id));
  const candTotal = pool.filter((p) => cands.has(p.def.id)).reduce((a, p) => a + p.weight, 0);
  const affixTotal = { P: 0, S: 0 };
  for (const p of pool) affixTotal[p.def.t!] += p.weight;
  const onItem = new Map<string, string>();
  for (const m of item.mods) {
    const d = c.byId.get(m.id);
    if (d) onItem.set(`${d.t}:${d.g}`, d.id);
  }
  const groups = new Map<string, PoolMod[]>();
  for (const p of pool) {
    const k = `${p.def.t}:${p.def.g}`;
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const rows: ModGroupRow[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.tier - b.tier);
    const d = list[0].def;
    const tiers = list.map((p) => ({ pool: p, chance: cands.has(p.def.id) && candTotal ? p.weight / candTotal : 0 }));
    const cur = onItem.get(key);
    const full = c.count(asRare, d.t!) >= MAX_AFFIX[asRare.rarity];
    rows.push({
      key,
      affix: d.t!,
      group: d.g,
      label: groupLabel(d),
      tags: d.tg ?? [],
      tiers,
      chance: tiers.reduce((a, t) => a + t.chance, 0),
      baseShare: list.reduce((a, p) => a + p.weight, 0) / (affixTotal[d.t!] || 1),
      status: cur ? "on-item" : full || [...onItem.keys()].some((k) => k.endsWith(`:${d.g}`)) ? "blocked" : "open",
      current: cur ? list.find((p) => p.def.id === cur)?.tier : undefined,
    });
  }
  return rows.sort((a, b) => a.affix.localeCompare(b.affix) || b.baseShare - a.baseShare);
}

// ---- editing by hand ----

/** Put a mod on the item (replacing its group if it's there), making the item rare if it needs room. */
export function withMod(c: Crafter, item: CraftItem, id: string, rng: Rng = seededRng(Date.now() % 1e9), values?: number[]): CraftItem {
  const def = c.byId.get(id);
  if (!def) return item;
  const mods = item.mods.filter((m) => c.byId.get(m.id)?.g !== def.g || c.byId.get(m.id)?.t !== def.t);
  const next: CraftItem = { ...item, mods: [...mods, { id, values: values ?? rollValues(def, rng) }] };
  const n = Math.max(c.count(next, "P"), c.count(next, "S"));
  const total = next.mods.length;
  if (next.rarity === "Normal" || (next.rarity === "Magic" && (n > 1 || total > 2))) next.rarity = total <= 2 && n <= 1 ? "Magic" : "Rare";
  return next;
}

export function withoutMod(item: CraftItem, index: number): CraftItem {
  const mods = item.mods.filter((_, i) => i !== index);
  return { ...item, mods, rarity: mods.length ? item.rarity : item.rarity === "Rare" ? "Rare" : "Normal" };
}

export function toggleFracture(item: CraftItem, index: number): CraftItem {
  // an item can only have one fractured mod
  const on = !item.mods[index]?.fractured;
  return { ...item, mods: item.mods.map((m, i) => ({ ...m, fractured: i === index ? on || undefined : undefined })) };
}

// ---- goals and odds ----

export interface Goal {
  targets: Target[];
  /** how many of the targets must be on the item (default: all) */
  need?: number;
}

export const goalHits = (c: Crafter, item: CraftItem, g: Goal) => g.targets.filter((t) => hasTarget(c, item, t)).length;
export const goalMet = (c: Crafter, item: CraftItem, g: Goal) => g.targets.length > 0 && goalHits(c, item, g) >= Math.min(g.need ?? g.targets.length, g.targets.length);

export interface ActionOdds {
  action: Action;
  label: string;
  /** chance one use reaches the goal */
  p: number;
  /** chance one use gets closer (hits at least one more target) */
  closer: number;
  /** chance one use loses a target the item had */
  loses: number;
  /** price of one use, in divines, when known */
  price?: number;
  /** price / p: what reaching the goal costs on average if you could keep trying from here */
  costPerHit?: number;
  /** price / closer: average cost of getting one wanted mod closer */
  costPerStep?: number;
  reason?: string;
}

/** Try each action many times from the current item and measure how often the goal is reached. */
export function actionOdds(c: Crafter, item: CraftItem, goal: Goal, actions: Action[], prices: Record<string, number> = {}, trials = 2000, seed = 7): ActionOdds[] {
  const before = goalHits(c, item, goal);
  const out: ActionOdds[] = [];
  for (const a of actions) {
    const rng = seededRng(seed);
    const probe = c.apply(item, a, rng);
    const cur = actionCurrency(a);
    const price = [cur, ...(a.omens ?? [])].reduce<number | undefined>((sum, k) => (k === undefined ? sum : prices[k] === undefined ? sum : (sum ?? 0) + prices[k]), undefined);
    const label = cur ?? a.kind;
    if (!probe.ok) {
      out.push({ action: a, label, p: 0, closer: 0, loses: 0, price, reason: probe.reason });
      continue;
    }
    let hit = 0, closer = 0, loses = 0;
    for (let i = 0; i < trials; i++) {
      const r = c.apply(item, a, rng);
      if (!r.ok) continue;
      let res = r.item;
      if (r.choices?.length) {
        // reveal: pick the choice that helps most
        const best = r.choices.map((id) => c.reveal(res, id, rng)).sort((x, y) => goalHits(c, y, goal) - goalHits(c, x, goal))[0];
        res = best;
      }
      const h = goalHits(c, res, goal);
      if (goalMet(c, res, goal)) hit++;
      if (h > before) closer++;
      if (goal.targets.some((t) => hasTarget(c, item, t) && !hasTarget(c, res, t))) loses++;
    }
    const p = hit / trials;
    out.push({ action: a, label, p, closer: closer / trials, loses: loses / trials, price, costPerHit: price !== undefined && p > 0 ? price / p : undefined, costPerStep: price !== undefined && closer > 0 ? price / (closer / trials) : undefined });
  }
  return out.sort((x, y) => (y.p > 0 ? 1 : 0) - (x.p > 0 ? 1 : 0) || (x.costPerHit ?? Infinity) - (y.costPerHit ?? Infinity) || y.p - x.p || (x.costPerStep ?? Infinity) - (y.costPerStep ?? Infinity) || y.closer - x.closer);
}

// ---- reading an item copied from the game ----

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function lineMatcher(line: string): { re: RegExp; ranges: [number, number][] } {
  const ranges: [number, number][] = [];
  let src = "";
  let last = 0;
  for (const m of line.matchAll(/\((-?[\d.]+)-(-?[\d.]+)\)|(-?\d+(?:\.\d+)?)/g)) {
    src += escapeRe(line.slice(last, m.index));
    if (m[1] !== undefined) {
      ranges.push([Number(m[1]), Number(m[2])]);
      src += "([+-]?\\d+(?:\\.\\d+)?)";
    } else {
      src += escapeRe(m[0]);
    }
    last = m.index! + m[0].length;
  }
  src += escapeRe(line.slice(last));
  // the game writes "+-5" as "-5" and drops the sign on some lines
  src = src.replace(/\\\+\(/g, "\\+?(");
  return { re: new RegExp(`^${src}$`, "i"), ranges };
}

export interface ParsedCraft {
  item: CraftItem;
  /** mod lines we couldn't place */
  unknown: string[];
}

/** Turn Ctrl+C item text into a craftable item: base, item level, rarity and the mods on it. */
export function parseCraftItem(c: Crafter, text: string): ParsedCraft | undefined {
  const p = parseItemText(text);
  if (!p) return undefined;
  const names = [p.baseType, p.name].filter(Boolean);
  let base = names.map((n) => c.bases.get(n)).find(Boolean);
  if (!base) {
    // magic items: "Hale Gold Ring of the Brute"
    const all = [...c.bases.values()].sort((a, b) => b.name.length - a.name.length);
    base = all.find((b) => names.some((n) => n.includes(b.name)));
  }
  if (!base) return undefined;
  const rarity = p.rarity === "Magic" || p.rarity === "Rare" ? p.rarity : "Normal";
  const ilvl = p.itemLevel ?? 82;
  const item: CraftItem = { base: base.name, ilvl, rarity, mods: [], corrupted: p.corrupted };
  const pool = c.pool({ ...item, ilvl: 100 });
  const defs = [...pool.map((x) => x.def), ...c.data.desecrated, ...c.data.essenceMods];
  const matchers = new Map(defs.map((d) => [d.id, d.x.map(lineMatcher)]));
  const lines = p.mods.filter((m) => m.kind !== "implicit" && m.kind !== "rune" && m.kind !== "enchant");
  const unknown: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let best: { def: CraftModDef; values: number[]; inRange: boolean; span: number } | undefined;
    for (const d of defs) {
      const ms = matchers.get(d.id)!;
      if (i + ms.length > lines.length) continue;
      const values: number[] = [];
      let ok = true, inRange = true;
      for (let k = 0; k < ms.length && ok; k++) {
        const got = ms[k].re.exec(lines[i + k].text);
        if (!got) { ok = false; break; }
        got.slice(1).forEach((v, j) => {
          const n = Number(v);
          values.push(n);
          const [lo, hi] = ms[k].ranges[j] ?? [n, n];
          if (n < Math.min(lo, hi) || n > Math.max(lo, hi)) inRange = false;
        });
      }
      if (!ok) continue;
      if (c.byId.get(d.id) && item.mods.some((m) => c.byId.get(m.id)?.g === d.g && c.byId.get(m.id)?.t === d.t)) continue;
      const better = !best || (inRange && !best.inRange) || (inRange === best.inRange && ms.length > best.span);
      if (better) best = { def: d, values, inRange, span: ms.length };
    }
    if (!best) { unknown.push(lines[i].text); continue; }
    item.mods.push({
      id: best.def.id,
      values: best.values,
      fractured: lines[i].kind === "fractured" || undefined,
      desecrated: lines[i].kind === "desecrated" || c.data.desecrated.includes(best.def) || undefined,
    });
    i += best.span - 1;
  }
  return { item, unknown };
}

export { modText };
