// Crafting engine for PoE2 gear: which modifiers can roll on a base, what each currency and omen
// does, and Monte Carlo simulation of a whole recipe to estimate what it costs.
//
// Game data comes from Path of Building's exports (see scripts/build-craft-data.mjs). Those exports
// say which mods can roll where and from which item level, but not how likely each one is: GGG
// doesn't ship real spawn weights. Weights here are an estimate (see WeightModel) and every result
// that depends on them is labelled as an estimate in the UI.

export interface CraftModDef {
  id: string;
  /** P = prefix, S = suffix */
  t?: "P" | "S";
  /** affix name, e.g. "of the Brute" */
  a?: string;
  /** stat lines with ranges, e.g. "+(5-8) to Strength" */
  x: string[];
  /** minimum item level */
  l: number;
  /** mods in the same group can't be on one item together */
  g: string;
  /** spawn weights by tag: the first tag the item has decides */
  w: [string, number][];
  tg?: string[];
  /** desecrated mods: which Abyssal lord they belong to */
  lord?: "Amanamu" | "Kurgal" | "Ulaman";
}

export interface CraftBaseDef {
  name: string;
  /** item class, e.g. "Boots", "Body Armour", "Warstaff" */
  cls: string;
  sub?: string;
  tags: string[];
  lvl: number;
}

export interface EssenceDef {
  name: string;
  /** 1 lesser, 2 normal, 3 greater, 4 perfect, 5 special (Hysteria, Abyss…) */
  tier: number;
  /** item class -> mod id */
  mods: Record<string, string>;
}

export interface CraftData {
  source: string;
  built: string;
  bases: CraftBaseDef[];
  mods: CraftModDef[];
  essenceMods: CraftModDef[];
  essences: EssenceDef[];
  desecrated: CraftModDef[];
}

export type CraftRarity = "Normal" | "Magic" | "Rare";

export interface ItemMod {
  id: string;
  values: number[];
  fractured?: boolean;
  desecrated?: boolean;
  /** desecrated but not yet revealed at the Well of Souls */
  unrevealed?: boolean;
  /** which lord an unrevealed mod will come from (set by omens) */
  lord?: CraftModDef["lord"];
  /** unrevealed: prefix or suffix slot it takes */
  affix?: "P" | "S";
  /** unrevealed: minimum level of the revealed mod (Ancient bones) */
  minLevel?: number;
  essence?: boolean;
}

export interface CraftItem {
  base: string;
  ilvl: number;
  rarity: CraftRarity;
  mods: ItemMod[];
  corrupted?: boolean;
}

/** One random-number source per simulation, so runs can be repeated with a seed. */
export type Rng = () => number;
export function seededRng(seed: number): Rng {
  let s = seed >>> 0 || 1;
  return () => {
    // mulberry32
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- weights ----

export interface WeightModel {
  /**
   * Each tier down from the best is this many times as common as the one above it. With 0.7, the
   * lowest of 8 tiers is about 12x as common as the best. 1 makes every tier equally likely.
   */
  tierFalloff: number;
}
export const DEFAULT_WEIGHTS: WeightModel = { tierFalloff: 0.7 };

export function rawWeight(m: CraftModDef, tags: ReadonlySet<string>): number {
  for (const [k, v] of m.w) if (tags.has(k) || k === "default") return v;
  return 0;
}

export interface PoolMod {
  def: CraftModDef;
  /** 1 = best tier of its group on this base */
  tier: number;
  tiers: number;
  weight: number;
}

/** All mods that can roll on a base at an item level, with tiers and estimated weights. */
export function modPool(defs: CraftModDef[], base: CraftBaseDef, ilvl: number, wm: WeightModel = DEFAULT_WEIGHTS): PoolMod[] {
  const tags = new Set(base.tags);
  const byGroup = new Map<string, CraftModDef[]>();
  for (const d of defs) {
    if (!d.t || rawWeight(d, tags) <= 0) continue;
    const key = `${d.t}:${d.g}`;
    byGroup.set(key, [...(byGroup.get(key) ?? []), d]);
  }
  const pool: PoolMod[] = [];
  for (const list of byGroup.values()) {
    list.sort((a, b) => b.l - a.l);
    list.forEach((def, i) => {
      if (def.l > ilvl) return;
      const fromBottom = list.length - 1 - i;
      pool.push({ def, tier: i + 1, tiers: list.length, weight: 1000 * Math.pow(wm.tierFalloff, fromBottom) });
    });
  }
  return pool;
}

// ---- rolling values and text ----

const RANGE = /\((-?[\d.]+)-(-?[\d.]+)\)/g;

export function rollValues(def: CraftModDef, rng: Rng): number[] {
  const out: number[] = [];
  for (const line of def.x) {
    for (const m of line.matchAll(RANGE)) {
      const lo = Number(m[1]);
      const hi = Number(m[2]);
      const dec = (m[1].split(".")[1] ?? m[2].split(".")[1] ?? "").length;
      const f = Math.pow(10, dec);
      out.push(Math.round((lo + rng() * (hi - lo)) * f) / f);
    }
  }
  return out;
}

export function modText(def: CraftModDef, values?: number[]): string[] {
  if (!values) return def.x;
  let k = 0;
  return def.x.map((line) => line.replace(RANGE, () => String(values[k++] ?? "?")));
}

// ---- the crafting bench ----

export const MAX_AFFIX: Record<CraftRarity, number> = { Normal: 0, Magic: 1, Rare: 3 };

export type CurrencyTier = "" | "Greater" | "Perfect";

export type ActionKind =
  | "transmute" | "augment" | "regal" | "alchemy" | "exalt" | "chaos" | "annul" | "divine" | "fracture"
  | "essence" | "desecrate" | "reveal";

export interface Action {
  kind: ActionKind;
  tier?: CurrencyTier;
  /** essence name, or bone name for desecrate */
  item?: string;
  omens?: string[];
}

/** Omens the engine understands, by the action they change. */
export const OMENS: Record<string, { action: ActionKind; text: string }> = {
  "Omen of Sinistral Exaltation": { action: "exalt", text: "Exalted Orb adds a prefix" },
  "Omen of Dextral Exaltation": { action: "exalt", text: "Exalted Orb adds a suffix" },
  "Omen of Greater Exaltation": { action: "exalt", text: "Exalted Orb adds two mods" },
  "Omen of Homogenising Exaltation": { action: "exalt", text: "Exalted Orb adds a mod sharing a tag with one already there" },
  "Omen of Sinistral Coronation": { action: "regal", text: "Regal Orb adds a prefix" },
  "Omen of Dextral Coronation": { action: "regal", text: "Regal Orb adds a suffix" },
  "Omen of Homogenising Coronation": { action: "regal", text: "Regal Orb adds a mod sharing a tag with one already there" },
  "Omen of Sinistral Alchemy": { action: "alchemy", text: "Orb of Alchemy gives as many prefixes as possible" },
  "Omen of Dextral Alchemy": { action: "alchemy", text: "Orb of Alchemy gives as many suffixes as possible" },
  "Omen of Whittling": { action: "chaos", text: "Chaos Orb removes the lowest-level mod" },
  "Omen of Sinistral Erasure": { action: "chaos", text: "Chaos Orb removes a prefix" },
  "Omen of Dextral Erasure": { action: "chaos", text: "Chaos Orb removes a suffix" },
  "Omen of Sinistral Annulment": { action: "annul", text: "Orb of Annulment removes a prefix" },
  "Omen of Dextral Annulment": { action: "annul", text: "Orb of Annulment removes a suffix" },
  "Omen of Greater Annulment": { action: "annul", text: "Orb of Annulment removes two mods" },
  "Omen of Light": { action: "annul", text: "Orb of Annulment removes only desecrated mods" },
  "Omen of Sinistral Crystallisation": { action: "essence", text: "Perfect essence replaces a prefix" },
  "Omen of Dextral Crystallisation": { action: "essence", text: "Perfect essence replaces a suffix" },
  "Omen of Sinistral Necromancy": { action: "desecrate", text: "Bone adds a desecrated prefix" },
  "Omen of Dextral Necromancy": { action: "desecrate", text: "Bone adds a desecrated suffix" },
  "Omen of the Liege": { action: "desecrate", text: "Desecrated mod comes from Amanamu" },
  "Omen of the Blackblooded": { action: "desecrate", text: "Desecrated mod comes from Kurgal" },
  "Omen of the Sovereign": { action: "desecrate", text: "Desecrated mod comes from Ulaman" },
  "Omen of Abyssal Echoes": { action: "reveal", text: "Reroll the three reveal choices once" },
};

export const BONES: Record<string, { slots: string[]; minLevel?: number; maxIlvl?: number }> = {
  "Gnawed Jawbone": { slots: ["weapon", "quiver"], maxIlvl: 64 },
  "Preserved Jawbone": { slots: ["weapon", "quiver"] },
  "Ancient Jawbone": { slots: ["weapon", "quiver"], minLevel: 40 },
  "Gnawed Rib": { slots: ["armour"], maxIlvl: 64 },
  "Preserved Rib": { slots: ["armour"] },
  "Ancient Rib": { slots: ["armour"], minLevel: 40 },
  "Gnawed Collarbone": { slots: ["jewellery"], maxIlvl: 64 },
  "Preserved Collarbone": { slots: ["jewellery"] },
  "Ancient Collarbone": { slots: ["jewellery"], minLevel: 40 },
};

/** Minimum mod level for Greater / Perfect currency. */
const MIN_LEVEL: Partial<Record<ActionKind, [number, number]>> = {
  transmute: [55, 70],
  augment: [55, 70],
  regal: [35, 50],
  exalt: [35, 50],
  chaos: [35, 50],
};

/** The currency an action uses, as poe.ninja names it (for pricing). */
export function actionCurrency(a: Action): string | undefined {
  const t = a.tier ? `${a.tier} ` : "";
  switch (a.kind) {
    case "transmute": return `${t}Orb of Transmutation`;
    case "augment": return `${t}Orb of Augmentation`;
    case "regal": return `${t}Regal Orb`;
    case "alchemy": return "Orb of Alchemy";
    case "exalt": return `${t}Exalted Orb`;
    case "chaos": return `${t}Chaos Orb`;
    case "annul": return "Orb of Annulment";
    case "divine": return "Divine Orb";
    case "fracture": return "Fracturing Orb";
    case "essence": case "desecrate": return a.item;
    case "reveal": return undefined;
  }
}

export function actionLabel(a: Action): string {
  const base = a.kind === "reveal" ? "Reveal at the Well of Souls" : actionCurrency(a) ?? a.kind;
  return a.omens?.length ? `${base} + ${a.omens.map((o) => o.replace(/^Omen of (the )?/, "")).join(", ")}` : base;
}

const slotOf = (cls: string) =>
  /Ring|Amulet|Belt/.test(cls) ? "jewellery"
  : /Body Armour|Helmet|Gloves|Boots|Shield|Buckler|Focus/.test(cls) ? "armour"
  : cls === "Quiver" ? "quiver" : "weapon";

export interface ActionResult {
  item: CraftItem;
  ok: boolean;
  /** why the action did nothing */
  reason?: string;
  /** for desecrated reveals: the choices offered */
  choices?: string[];
}

export class Crafter {
  readonly byId = new Map<string, CraftModDef>();
  readonly bases = new Map<string, CraftBaseDef>();
  private pools = new Map<string, PoolMod[]>();
  private dpools = new Map<string, PoolMod[]>();

  constructor(readonly data: CraftData, readonly weights: WeightModel = DEFAULT_WEIGHTS) {
    for (const m of [...data.mods, ...data.essenceMods, ...data.desecrated]) this.byId.set(m.id, m);
    for (const b of data.bases) this.bases.set(b.name, b);
  }

  base(item: CraftItem): CraftBaseDef {
    const b = this.bases.get(item.base);
    if (!b) throw new Error(`Unknown base ${item.base}`);
    return b;
  }

  pool(item: CraftItem): PoolMod[] {
    const key = `${item.base}@${item.ilvl}`;
    let p = this.pools.get(key);
    if (!p) this.pools.set(key, (p = modPool(this.data.mods, this.base(item), item.ilvl, this.weights)));
    return p;
  }

  desecratedPool(item: CraftItem): PoolMod[] {
    const key = `${item.base}@${item.ilvl}`;
    let p = this.dpools.get(key);
    if (!p) this.dpools.set(key, (p = modPool(this.data.desecrated, this.base(item), item.ilvl, { tierFalloff: 1 })));
    return p;
  }

  /** tier of a mod on this item's base (1 = best), if it's a normal pool mod */
  tierOf(item: CraftItem, id: string): PoolMod | undefined {
    return this.pool(item).find((p) => p.def.id === id) ?? this.desecratedPool(item).find((p) => p.def.id === id);
  }

  count(item: CraftItem, t: "P" | "S"): number {
    return item.mods.filter((m) => this.affixOf(m) === t).length;
  }

  affixOf(m: ItemMod): "P" | "S" | undefined {
    if (m.unrevealed) return m.affix;
    return this.byId.get(m.id)?.t;
  }

  /** Mods that could be added right now, with their weights. */
  candidates(item: CraftItem, opts: { affix?: "P" | "S"; minLevel?: number; shareTagWith?: boolean } = {}): PoolMod[] {
    const max = MAX_AFFIX[item.rarity];
    const groups = new Set(item.mods.map((m) => this.byId.get(m.id)?.g).filter(Boolean));
    const free = { P: this.count(item, "P") < max, S: this.count(item, "S") < max };
    const tags = opts.shareTagWith ? new Set(item.mods.flatMap((m) => this.byId.get(m.id)?.tg ?? [])) : undefined;
    return this.pool(item).filter((p) => {
      const t = p.def.t!;
      if (!free[t] || (opts.affix && opts.affix !== t)) return false;
      if (groups.has(p.def.g)) return false;
      if (opts.minLevel && p.def.l < opts.minLevel) return false;
      if (tags && !(p.def.tg ?? []).some((x) => tags.has(x))) return false;
      return true;
    });
  }

  private pick(list: PoolMod[], rng: Rng): PoolMod | undefined {
    const total = list.reduce((a, p) => a + p.weight, 0);
    if (total <= 0) return undefined;
    let r = rng() * total;
    for (const p of list) if ((r -= p.weight) < 0) return p;
    return list[list.length - 1];
  }

  private add(item: CraftItem, rng: Rng, opts: Parameters<Crafter["candidates"]>[1] = {}): boolean {
    const p = this.pick(this.candidates(item, opts), rng);
    if (!p) return false;
    item.mods.push({ id: p.def.id, values: rollValues(p.def, rng) });
    return true;
  }

  private removeRandom(item: CraftItem, rng: Rng, filter: (m: ItemMod) => boolean): ItemMod | undefined {
    const list = item.mods.filter((m) => !m.fractured && filter(m));
    if (!list.length) return undefined;
    const m = list[Math.floor(rng() * list.length)];
    item.mods = item.mods.filter((x) => x !== m);
    return m;
  }

  /** Apply one action to a copy of the item. */
  apply(input: CraftItem, a: Action, rng: Rng): ActionResult {
    const item: CraftItem = { ...input, mods: input.mods.map((m) => ({ ...m })) };
    const fail = (reason: string): ActionResult => ({ item: input, ok: false, reason });
    if (item.corrupted) return fail("Corrupted items can't be changed.");
    const omens = new Set(a.omens ?? []);
    const lvl = a.tier && MIN_LEVEL[a.kind] ? MIN_LEVEL[a.kind]![a.tier === "Greater" ? 0 : 1] : undefined;
    const sideOmen = (sin: string, dex: string): "P" | "S" | undefined => (omens.has(sin) ? "P" : omens.has(dex) ? "S" : undefined);
    switch (a.kind) {
      case "transmute":
        if (item.rarity !== "Normal") return fail("Needs a normal item.");
        item.rarity = "Magic";
        if (!this.add(item, rng, { minLevel: lvl })) return fail("No mod can roll at that level.");
        return { item, ok: true };
      case "augment":
        if (item.rarity !== "Magic" || item.mods.length >= 2) return fail("Needs a magic item with an open affix.");
        if (!this.add(item, rng, { minLevel: lvl })) return fail("No mod can roll there.");
        return { item, ok: true };
      case "regal":
        if (item.rarity !== "Magic") return fail("Needs a magic item.");
        item.rarity = "Rare";
        if (!this.add(item, rng, { minLevel: lvl, affix: sideOmen("Omen of Sinistral Coronation", "Omen of Dextral Coronation"), shareTagWith: omens.has("Omen of Homogenising Coronation") }))
          return fail("No mod fits.");
        return { item, ok: true };
      case "alchemy": {
        if (item.rarity !== "Normal") return fail("Needs a normal item.");
        item.rarity = "Rare";
        const side = sideOmen("Omen of Sinistral Alchemy", "Omen of Dextral Alchemy");
        for (let i = 0; i < 4; i++) {
          const prefer = side && this.count(item, side) < 3 ? side : undefined;
          if (!this.add(item, rng, { affix: prefer })) break;
        }
        return { item, ok: true };
      }
      case "exalt": {
        if (item.rarity !== "Rare") return fail("Needs a rare item.");
        const n = omens.has("Omen of Greater Exaltation") ? 2 : 1;
        let added = 0;
        for (let i = 0; i < n; i++) {
          if (this.add(item, rng, { minLevel: lvl, affix: sideOmen("Omen of Sinistral Exaltation", "Omen of Dextral Exaltation"), shareTagWith: omens.has("Omen of Homogenising Exaltation") })) added++;
        }
        if (!added) return fail("No open affix for that.");
        return { item, ok: true };
      }
      case "chaos": {
        if (item.rarity !== "Rare") return fail("Needs a rare item.");
        let removed: ItemMod | undefined;
        if (omens.has("Omen of Whittling")) {
          const list = item.mods.filter((m) => !m.fractured);
          const low = list.sort((x, y) => (this.byId.get(x.id)?.l ?? 0) - (this.byId.get(y.id)?.l ?? 0))[0];
          if (low) { item.mods = item.mods.filter((m) => m !== low); removed = low; }
        } else {
          const side = sideOmen("Omen of Sinistral Erasure", "Omen of Dextral Erasure");
          removed = this.removeRandom(item, rng, (m) => !side || this.affixOf(m) === side);
        }
        if (!removed) return fail("Nothing it can remove.");
        this.add(item, rng, { minLevel: lvl });
        return { item, ok: true };
      }
      case "annul": {
        if (item.rarity === "Normal") return fail("Needs a magic or rare item.");
        const side = sideOmen("Omen of Sinistral Annulment", "Omen of Dextral Annulment");
        const n = omens.has("Omen of Greater Annulment") ? 2 : 1;
        let removed = 0;
        for (let i = 0; i < n; i++) {
          if (this.removeRandom(item, rng, (m) => (!side || this.affixOf(m) === side) && (!omens.has("Omen of Light") || !!m.desecrated))) removed++;
        }
        if (!removed) return fail("Nothing it can remove.");
        return { item, ok: true };
      }
      case "divine":
        if (!item.mods.length) return fail("No mods to reroll.");
        item.mods = item.mods.map((m) => (m.unrevealed ? m : { ...m, values: rollValues(this.byId.get(m.id)!, rng) }));
        return { item, ok: true };
      case "fracture": {
        if (item.rarity !== "Rare" || item.mods.length < 4) return fail("Needs a rare item with at least 4 mods.");
        if (item.mods.some((m) => m.fractured)) return fail("Already has a fractured mod.");
        const list = item.mods.filter((m) => !m.unrevealed);
        list[Math.floor(rng() * list.length)].fractured = true;
        return { item, ok: true };
      }
      case "essence": {
        const ess = this.data.essences.find((e) => e.name === a.item);
        const b = this.base(item);
        const id = ess && (ess.mods[b.cls] ?? (b.sub ? ess.mods[b.sub] : undefined));
        const def = id ? this.byId.get(id) : undefined;
        if (!ess || !def) return fail("That essence does nothing on this item type.");
        if (ess.tier <= 3) {
          if (item.rarity !== "Magic") return fail("Needs a magic item.");
          if (item.mods.some((m) => this.byId.get(m.id)?.g === def.g)) return fail("The item already has that kind of mod.");
          item.rarity = "Rare";
        } else {
          if (item.rarity !== "Rare") return fail("Needs a rare item.");
          const side = sideOmen("Omen of Sinistral Crystallisation", "Omen of Dextral Crystallisation") ?? (def.t && this.count(item, def.t) >= 3 ? def.t : undefined);
          const removed = this.removeRandom(item, rng, (m) => !side || this.affixOf(m) === side);
          if (!removed) return fail("Nothing it can replace.");
          if (item.mods.some((m) => this.byId.get(m.id)?.g === def.g)) return fail("The item already has that kind of mod.");
        }
        if (def.t && this.count(item, def.t) >= 3) return fail("No room for that mod.");
        item.mods.push({ id: def.id, values: rollValues(def, rng), essence: true });
        return { item, ok: true };
      }
      case "desecrate": {
        const bone = a.item ? BONES[a.item] : undefined;
        const b = this.base(item);
        if (!bone) return fail("Pick a bone.");
        if (!bone.slots.includes(slotOf(b.cls))) return fail(`${a.item} doesn't work on ${b.cls}.`);
        if (bone.maxIlvl && item.ilvl > bone.maxIlvl) return fail(`${a.item} only works up to item level ${bone.maxIlvl}.`);
        if (item.rarity !== "Rare") return fail("Needs a rare item.");
        if (item.mods.some((m) => m.desecrated)) return fail("Already has a desecrated mod.");
        const forced = sideOmen("Omen of Sinistral Necromancy", "Omen of Dextral Necromancy");
        const lord = omens.has("Omen of the Liege") ? "Amanamu" : omens.has("Omen of the Blackblooded") ? "Kurgal" : omens.has("Omen of the Sovereign") ? "Ulaman" : undefined;
        // some item types only have desecrated suffixes (or prefixes); a side with nothing to reveal can't be picked
        const dpool = this.desecratedPool(item).filter((p) => (!lord || p.def.lord === lord) && (!bone.minLevel || p.def.l >= bone.minLevel));
        const open = (["P", "S"] as const).filter((t) => this.count(item, t) < 3 && (!forced || forced === t) && dpool.some((p) => p.def.t === t));
        if (!open.length) return fail("No desecrated mod can go in the open affixes.");
        const affix = open[Math.floor(rng() * open.length)];
        item.mods.push({ id: `unrevealed:${affix}`, values: [], desecrated: true, unrevealed: true, lord, affix, minLevel: bone.minLevel });
        return { item, ok: true };
      }
      case "reveal": {
        const u = item.mods.find((m) => m.unrevealed);
        if (!u) return fail("Nothing to reveal.");
        return { item: input, ok: true, choices: this.revealChoices(item, u, rng) };
      }
    }
  }

  /** Three desecrated mods to choose from for an unrevealed one. */
  revealChoices(item: CraftItem, u: ItemMod, rng: Rng): string[] {
    const affix = this.affixOf(u);
    const minLevel = u.minLevel ?? 0;
    const groups = new Set(item.mods.filter((m) => m !== u).map((m) => this.byId.get(m.id)?.g));
    let list = this.desecratedPool(item).filter((p) => p.def.t === affix && !groups.has(p.def.g) && p.def.l >= minLevel && (!u.lord || p.def.lord === u.lord));
    const out: string[] = [];
    for (let i = 0; i < 3 && list.length; i++) {
      const p = this.pick(list, rng)!;
      out.push(p.def.id);
      list = list.filter((x) => x.def.g !== p.def.g);
    }
    return out;
  }

  /** Replace the unrevealed mod with the chosen one. */
  reveal(input: CraftItem, id: string, rng: Rng): CraftItem {
    const def = this.byId.get(id)!;
    return { ...input, mods: input.mods.map((m) => (m.unrevealed ? { id, values: rollValues(def, rng), desecrated: true } : m)) };
  }
}

// ---- targets and odds ----

export interface Target {
  /** mod group, e.g. "IncreasedLife" */
  group: string;
  affix: "P" | "S";
  /** worst acceptable tier (1 = best) */
  maxTier: number;
}

export function hasTarget(c: Crafter, item: CraftItem, t: Target): boolean {
  return item.mods.some((m) => {
    if (m.unrevealed) return false;
    const def = c.byId.get(m.id);
    if (!def || def.g !== t.group || def.t !== t.affix) return false;
    const p = c.tierOf(item, m.id);
    return !p || p.tier <= t.maxTier;
  });
}

export const targetsMet = (c: Crafter, item: CraftItem, ts: Target[]) => ts.every((t) => hasTarget(c, item, t));

/** Exact chance that one more random mod (from these candidates) is one of the targets still missing. */
export function hitChance(c: Crafter, item: CraftItem, ts: Target[], cands: PoolMod[]): number {
  const total = cands.reduce((a, p) => a + p.weight, 0);
  if (!total) return 0;
  const missing = ts.filter((t) => !hasTarget(c, item, t));
  const hit = cands.filter((p) => missing.some((t) => t.group === p.def.g && t.affix === p.def.t && p.tier <= t.maxTier)).reduce((a, p) => a + p.weight, 0);
  return hit / total;
}

// ---- recipes and simulation ----

export interface RecipeStep {
  action: Action;
  /** targets (by index) the item should have after this step */
  check?: number[];
  /** what to do when the check fails */
  onFail?: "continue" | "repeat" | "restart";
}

export interface Recipe {
  base: string;
  ilvl: number;
  targets: Target[];
  /** how many targets must be hit (default: all) */
  need?: number;
  steps: RecipeStep[];
  /** price of a fresh base item, in divines */
  baseCost?: number;
}

export interface SimRun {
  success: boolean;
  cost: number;
  used: Record<string, number>;
  actions: number;
  bases: number;
}

export interface SimSummary {
  runs: number;
  successRate: number;
  /** cost percentiles of successful runs, in divines */
  p10: number;
  p50: number;
  p75: number;
  p90: number;
  mean: number;
  /** average count of each currency per successful craft */
  avgUsed: Record<string, number>;
  avgActions: number;
  avgBases: number;
  /** costs of successful runs, sorted, for a histogram */
  costs: number[];
  unpriced: string[];
}

export interface SimOptions {
  runs?: number;
  seed?: number;
  /** price in divines by currency name; missing ones count as 0 and are reported */
  prices?: Record<string, number>;
  maxActions?: number;
  maxBases?: number;
}

function check(c: Crafter, item: CraftItem, r: Recipe, s: RecipeStep): boolean {
  return !s.check?.length || s.check.every((i) => r.targets[i] && hasTarget(c, item, r.targets[i]));
}

/** One attempt at a recipe, from a fresh base. */
export function simulateOnce(c: Crafter, r: Recipe, rng: Rng, opts: SimOptions = {}): SimRun {
  const maxActions = opts.maxActions ?? 5000;
  const maxBases = opts.maxBases ?? 2000;
  const used: Record<string, number> = {};
  const fresh = (): CraftItem => ({ base: r.base, ilvl: r.ilvl, rarity: "Normal", mods: [] });
  let item = fresh();
  let bases = 1;
  let actions = 0;
  let i = 0;
  const spend = (a: Action) => {
    const cur = actionCurrency(a);
    if (cur) used[cur] = (used[cur] ?? 0) + 1;
    for (const o of a.omens ?? []) used[o] = (used[o] ?? 0) + 1;
  };
  while (i < r.steps.length && actions < maxActions) {
    const s = r.steps[i];
    actions++;
    if (s.action.kind === "reveal") {
      const res = c.apply(item, s.action, rng);
      if (res.choices?.length) {
        // take a choice that hits a missing target, else the first
        const want = res.choices.find((id) => r.targets.some((t) => !hasTarget(c, item, t) && c.byId.get(id)?.g === t.group)) ?? res.choices[0];
        item = c.reveal(item, want, rng);
      }
    } else {
      const res = c.apply(item, s.action, rng);
      if (res.ok) {
        spend(s.action);
        item = res.item;
      }
    }
    if (check(c, item, r, s)) {
      i++;
      continue;
    }
    const onFail = s.onFail ?? "continue";
    if (onFail === "repeat") continue;
    if (onFail === "restart") {
      if (bases >= maxBases) break;
      item = fresh();
      bases++;
      i = 0;
      continue;
    }
    i++;
  }
  const success = r.need && r.need < r.targets.length ? r.targets.filter((t) => hasTarget(c, item, t)).length >= r.need : targetsMet(c, item, r.targets);
  let cost = (r.baseCost ?? 0) * bases;
  for (const [k, n] of Object.entries(used)) cost += (opts.prices?.[k] ?? 0) * n;
  return { success, cost, used, actions, bases };
}

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);

export function simulate(c: Crafter, r: Recipe, opts: SimOptions = {}): SimSummary {
  const n = opts.runs ?? 1000;
  const rng = seededRng(opts.seed ?? 1);
  const runs: SimRun[] = [];
  for (let k = 0; k < n; k++) runs.push(simulateOnce(c, r, rng, opts));
  return summarise(runs, opts.prices);
}

export function summarise(runs: SimRun[], prices?: Record<string, number>): SimSummary {
  const ok = runs.filter((x) => x.success);
  const costs = ok.map((x) => x.cost).sort((a, b) => a - b);
  const avgUsed: Record<string, number> = {};
  for (const x of ok) for (const [k, v] of Object.entries(x.used)) avgUsed[k] = (avgUsed[k] ?? 0) + v / ok.length;
  const all = new Set(runs.flatMap((x) => Object.keys(x.used)));
  return {
    runs: runs.length,
    successRate: runs.length ? ok.length / runs.length : 0,
    p10: pct(costs, 0.1),
    p50: pct(costs, 0.5),
    p75: pct(costs, 0.75),
    p90: pct(costs, 0.9),
    mean: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : 0,
    avgUsed,
    avgActions: ok.length ? ok.reduce((a, x) => a + x.actions, 0) / ok.length : 0,
    avgBases: ok.length ? ok.reduce((a, x) => a + x.bases, 0) / ok.length : 0,
    costs,
    unpriced: [...all].filter((k) => !prices || prices[k] === undefined),
  };
}
