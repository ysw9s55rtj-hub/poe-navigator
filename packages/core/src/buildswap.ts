// "What if I wear this instead?": compares an item against what a Path of Building build has in
// the same slot, and shows every stat that changes.
//
// How the numbers are made (all in the open, so you can check them):
// - The item's own armour, evasion, energy shield, spirit and weapon damage come from its tooltip
//   when you copied it from the game, or from the base item plus its local mods for PoB gear.
// - Build totals start from the numbers PoB saved with the build (life, resistances, DPS …) and
//   add the difference. "% increased" from the passive tree (PoB saves it) scales flat life, mana,
//   energy shield, armour and evasion; other multipliers on gear or skills aren't known here, so
//   those totals are marked as estimates. Resistances use the build's real cap and overcap.
// - Anything we don't model (damage, crit, skill levels …) still shows in the mod list, so no
//   change is hidden. For exact DPS and EHP, PoB remains the reference.

import type { ParsedItem } from "./itemtext.ts";
import type { PobBuild } from "./pob.ts";

export interface BaseInfo {
  cls: string;
  armour?: { Armour?: number; Evasion?: number; EnergyShield?: number; BlockChance?: number; MovementPenalty?: number };
  weapon?: {
    PhysicalMin?: number; PhysicalMax?: number; FireMin?: number; FireMax?: number; ColdMin?: number; ColdMax?: number;
    LightningMin?: number; LightningMax?: number; ChaosMin?: number; ChaosMax?: number; CritChanceBase?: number; AttackRateBase?: number;
  };
  req?: { level?: number; str?: number; dex?: number; int?: number };
  implicit?: string;
  spirit?: number;
}
export type BaseTable = Record<string, BaseInfo>;

export interface WeaponStats {
  phys: [number, number];
  /** fire, cold, lightning */
  ele: [number, number][];
  chaos: [number, number];
  aps: number;
  crit: number;
}

/** One item, from the game's clipboard text or from a PoB export, in one shape. */
export interface GearItem {
  name: string;
  baseType: string;
  rarity: string;
  /** base item class as PoB names it: "Body Armour", "Ring", "One Hand Mace" … */
  cls: string;
  quality: number;
  /** every mod line, numbers resolved (implicits, runes and explicits) */
  mods: string[];
  armour: number;
  evasion: number;
  es: number;
  spirit: number;
  weapon?: WeaponStats;
  req: { level: number; str: number; dex: number; int: number };
  corrupted: boolean;
}

// ---- finding the base and class ----

/** The base item a name is (or contains, for magic items like "Glowing Iron Ring of the Fox"). */
export function findBase(name: string, bases: BaseTable): [string, BaseInfo] | undefined {
  if (bases[name]) return [name, bases[name]];
  let best: [string, BaseInfo] | undefined;
  for (const [n, b] of Object.entries(bases)) if (name.includes(n) && (!best || n.length > best[0].length)) best = [n, b];
  return best;
}

// the game's "Item Class:" line (plural) to PoB's class names
const CLASS_FROM_GAME: Record<string, string> = {
  "Body Armours": "Body Armour", Helmets: "Helmet", Gloves: "Gloves", Boots: "Boots", Amulets: "Amulet", Rings: "Ring", Belts: "Belt",
  Shields: "Shield", Bucklers: "Shield", Foci: "Focus", Quivers: "Quiver", Wands: "Wand", Sceptres: "Sceptre", Staves: "Staff",
  Quarterstaves: "Staff", Bows: "Bow", Crossbows: "Crossbow", Claws: "Claw", Daggers: "Dagger", Spears: "Spear", Flails: "Flail",
  Talismans: "Talisman", "One Hand Maces": "One Hand Mace", "Two Hand Maces": "Two Hand Mace", "One Hand Swords": "One Hand Sword",
  "Two Hand Swords": "Two Hand Sword", "One Hand Axes": "One Hand Axe", "Two Hand Axes": "Two Hand Axe", Charms: "Charm",
  "Life Flasks": "Flask", "Mana Flasks": "Flask", Jewels: "Jewel",
};

const OFFHAND = new Set(["Shield", "Focus", "Quiver", "Buckler"]);
const TWO_HAND = /^(Two Hand|Bow|Crossbow|Staff|Warstaff|Talisman)/;
export const isWeaponClass = (cls: string) => /Mace|Sword|Axe|Bow|Crossbow|Staff|Wand|Sceptre|Claw|Dagger|Spear|Flail|Talisman/.test(cls);

// ---- reading mod lines ----

const NUM = /[+-]?\d+(?:\.\d+)?/g;

/** Turn a PoB mod line ("{range:0.5}{crafted}+(10-20) to maximum Life") into plain text with numbers. */
export function resolvePobLine(line: string): string {
  const r = /\{range:([\d.]+)\}/.exec(line);
  const range = r ? Number(r[1]) : 0.5;
  const text = line.replace(/\{[^}]*\}/g, "");
  return text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_m, a: string, b: string) => {
    const lo = Number(a), hi = Number(b);
    const v = lo + (hi - lo) * range;
    const decimals = Math.max((a.split(".")[1] ?? "").length, (b.split(".")[1] ?? "").length);
    return decimals ? v.toFixed(decimals) : String(Math.round(v));
  });
}

/** Clipboard lines from Ctrl+Alt+C carry the roll range after the number: "+15(10-20) to …". */
const stripRanges = (line: string) => line.replace(/(\d)\((-?[\d.]+)-(-?[\d.]+)\)/g, "$1");

const sign = (word: string) => (/reduced|less/i.test(word) ? -1 : 1);

// ---- local mods (they change the item itself, not the character) ----

interface Locals {
  armourFlat: number; evasionFlat: number; esFlat: number;
  armourInc: number; evasionInc: number; esInc: number;
  physAdd: [number, number]; fireAdd: [number, number]; coldAdd: [number, number]; lightningAdd: [number, number]; chaosAdd: [number, number];
  physInc: number; asInc: number; critAdd: number; critInc: number; spiritInc: number;
}

const zeroLocals = (): Locals => ({
  armourFlat: 0, evasionFlat: 0, esFlat: 0, armourInc: 0, evasionInc: 0, esInc: 0,
  physAdd: [0, 0], fireAdd: [0, 0], coldAdd: [0, 0], lightningAdd: [0, 0], chaosAdd: [0, 0],
  physInc: 0, asInc: 0, critAdd: 0, critInc: 0, spiritInc: 0,
});

/** If a line is a local mod for this kind of item, add it to `l` and return true. */
function takeLocal(line: string, l: Locals, armourPiece: boolean, weapon: boolean): boolean {
  let m: RegExpExecArray | null;
  if (armourPiece) {
    if ((m = /^\+?(\d+) to Armour$/.exec(line))) return (l.armourFlat += +m[1]), true;
    if ((m = /^\+?(\d+) to Evasion Rating$/.exec(line))) return (l.evasionFlat += +m[1]), true;
    if ((m = /^\+?(\d+) to maximum Energy Shield$/.exec(line))) return (l.esFlat += +m[1]), true;
    if ((m = /^(\d+)% (increased|reduced) (Armour|Evasion Rating|Energy Shield|Armour and Evasion|Armour and Energy Shield|Evasion and Energy Shield|Armour, Evasion and Energy Shield)$/.exec(line))) {
      const v = +m[1] * sign(m[2]);
      if (/Armour/.test(m[3])) l.armourInc += v;
      if (/Evasion/.test(m[3])) l.evasionInc += v;
      if (/Energy Shield/.test(m[3])) l.esInc += v;
      return true;
    }
    if ((m = /^\+?(\d+) to Armour and Evasion( Rating)?$/.exec(line))) return (l.armourFlat += +m[1]), (l.evasionFlat += +m[1]), true;
  }
  if (weapon) {
    if ((m = /^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage$/.exec(line))) {
      const k = (m[3] === "Physical" ? "physAdd" : `${m[3].toLowerCase()}Add`) as "physAdd" | "fireAdd" | "coldAdd" | "lightningAdd" | "chaosAdd";
      l[k][0] += +m[1];
      l[k][1] += +m[2];
      return true;
    }
    if ((m = /^(\d+)% (increased|reduced) Physical Damage$/.exec(line))) return (l.physInc += +m[1] * sign(m[2])), true;
    if ((m = /^(\d+)% (increased|reduced) Attack Speed$/.exec(line))) return (l.asInc += +m[1] * sign(m[2])), true;
    if ((m = /^\+?(\d+(?:\.\d+)?)% to Critical Hit Chance$/.exec(line))) return (l.critAdd += +m[1]), true;
    if ((m = /^(\d+)% (increased|reduced) Critical Hit Chance$/.exec(line))) return (l.critInc += +m[1] * sign(m[2])), true;
  }
  if ((m = /^(\d+)% (increased|reduced) Spirit$/.exec(line))) return (l.spiritInc += +m[1] * sign(m[2])), true;
  return false;
}

const range = (s: string | undefined): [number, number] | undefined => {
  const m = /(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/.exec(s ?? "");
  return m ? [+m[1], +m[2]] : undefined;
};
const first = (s: string | undefined) => {
  const m = /-?\d+(?:\.\d+)?/.exec((s ?? "").replace(/,/g, ""));
  return m ? +m[0] : undefined;
};

function finishItem(
  head: { name: string; baseType: string; rarity: string; cls?: string; quality: number; corrupted: boolean },
  lines: string[],
  bases: BaseTable,
  tooltip?: Record<string, string>,
  reqIn?: Partial<GearItem["req"]>,
): GearItem {
  const found = findBase(head.baseType, bases) ?? findBase(head.name, bases);
  const base = found?.[1];
  const cls = base?.cls ?? head.cls ?? "";
  const weapon = isWeaponClass(cls) || !!base?.weapon;
  const armourPiece = !!base?.armour || !!(tooltip && ("Armour" in tooltip || "Evasion Rating" in tooltip || "Energy Shield" in tooltip));
  const l = zeroLocals();
  const mods: string[] = [];
  for (const line of lines) {
    if (!line) continue;
    mods.push(line);
    takeLocal(line, l, armourPiece, weapon);
  }
  const q = head.quality;
  const def = (b: number | undefined, flat: number, inc: number) => Math.round((Math.max(0, b ?? 0) + flat) * (1 + inc / 100) * (1 + q / 100));
  let armour = def(base?.armour?.Armour, l.armourFlat, l.armourInc);
  let evasion = def(base?.armour?.Evasion, l.evasionFlat, l.evasionInc);
  let es = def(base?.armour?.EnergyShield, l.esFlat, l.esInc);
  let spirit = Math.round((base?.spirit ?? 0) * (1 + l.spiritInc / 100));
  let w: WeaponStats | undefined;
  if (weapon) {
    const bw = base?.weapon ?? {};
    const physMul = 1 + (l.physInc + q) / 100;
    w = {
      phys: [Math.round(((bw.PhysicalMin ?? 0) + l.physAdd[0]) * physMul), Math.round(((bw.PhysicalMax ?? 0) + l.physAdd[1]) * physMul)],
      ele: [
        [(bw.FireMin ?? 0) + l.fireAdd[0], (bw.FireMax ?? 0) + l.fireAdd[1]],
        [(bw.ColdMin ?? 0) + l.coldAdd[0], (bw.ColdMax ?? 0) + l.coldAdd[1]],
        [(bw.LightningMin ?? 0) + l.lightningAdd[0], (bw.LightningMax ?? 0) + l.lightningAdd[1]],
      ],
      chaos: [(bw.ChaosMin ?? 0) + l.chaosAdd[0], (bw.ChaosMax ?? 0) + l.chaosAdd[1]],
      aps: +((bw.AttackRateBase ?? 0) * (1 + l.asInc / 100)).toFixed(2),
      crit: +(((bw.CritChanceBase ?? 0) + l.critAdd) * (1 + l.critInc / 100)).toFixed(2),
    };
  }
  // the game's tooltip already shows the final numbers: prefer them
  if (tooltip) {
    armour = first(tooltip["Armour"]) ?? armour;
    evasion = first(tooltip["Evasion Rating"]) ?? evasion;
    es = first(tooltip["Energy Shield"]) ?? es;
    spirit = first(tooltip["Spirit"]) ?? spirit;
    if (w) {
      w.phys = range(tooltip["Physical Damage"]) ?? (tooltip["Attacks per Second"] ? [0, 0] : w.phys);
      const ele = tooltip["Elemental Damage"];
      if (ele || tooltip["Fire Damage"] || tooltip["Cold Damage"] || tooltip["Lightning Damage"]) {
        const parts = (ele ?? "").split(",").map(range).filter((x): x is [number, number] => !!x);
        w.ele = [range(tooltip["Fire Damage"]) ?? [0, 0], range(tooltip["Cold Damage"]) ?? [0, 0], range(tooltip["Lightning Damage"]) ?? [0, 0], ...parts];
      } else if (tooltip["Attacks per Second"]) w.ele = [];
      w.chaos = range(tooltip["Chaos Damage"]) ?? (tooltip["Attacks per Second"] ? [0, 0] : w.chaos);
      w.aps = first(tooltip["Attacks per Second"]) ?? w.aps;
      w.crit = first(tooltip["Critical Hit Chance"]) ?? w.crit;
    }
  }
  const br = base?.req ?? {};
  return {
    name: head.name,
    baseType: found?.[0] ?? head.baseType,
    rarity: head.rarity,
    cls,
    quality: q,
    mods,
    armour,
    evasion,
    es,
    spirit,
    weapon: w,
    req: { level: reqIn?.level ?? br.level ?? 0, str: reqIn?.str ?? br.str ?? 0, dex: reqIn?.dex ?? br.dex ?? 0, int: reqIn?.int ?? br.int ?? 0 },
    corrupted: head.corrupted,
  };
}

/** An item copied from the game (Ctrl+C or Ctrl+Alt+C). */
export function gearFromClipboard(item: ParsedItem, bases: BaseTable): GearItem {
  const r = item.requirements;
  const n = (k: string, k2: string) => (r[k] ?? r[k2]) !== undefined ? Number(r[k] ?? r[k2]) : undefined;
  return finishItem(
    {
      name: item.name,
      baseType: item.baseType,
      rarity: item.rarity ?? "",
      cls: item.itemClass ? CLASS_FROM_GAME[item.itemClass] ?? item.itemClass : undefined,
      quality: item.quality ?? 0,
      corrupted: item.corrupted,
    },
    item.mods.map((m) => stripRanges(m.text)),
    bases,
    item.properties,
    { level: n("Level", "Level"), str: n("Str", "Strength"), dex: n("Dex", "Dexterity"), int: n("Int", "Intelligence") },
  );
}

/** An item from a PoB export (its raw text). */
export function gearFromPob(raw: string, bases: BaseTable): GearItem {
  const lines = raw.split("\n").map((l) => l.trim());
  const rarity = (/^Rarity:\s*(\w+)/i.exec(lines[0] ?? "")?.[1] ?? "").toLowerCase();
  const rar = rarity.charAt(0).toUpperCase() + rarity.slice(1);
  const twoLine = rarity === "rare" || rarity === "unique" || rarity === "relic";
  const name = lines[1] ?? "";
  const baseType = twoLine ? lines[2] ?? name : name;
  let i = twoLine ? 3 : 2;
  let quality = 0;
  let level: number | undefined;
  let implicits = 0;
  let variant: string | undefined;
  const mods: string[] = [];
  for (; i < lines.length; i++) {
    const l = lines[i];
    const m = /^([A-Za-z ]+):\s*(.*)$/.exec(l);
    if (m && m[1] === "Implicits") {
      implicits = Number(m[2]) || 0;
      i++;
      break;
    }
    if (m?.[1] === "Quality") quality = Number(m[2].replace(/[^\d]/g, "")) || 0;
    if (m?.[1] === "LevelReq") level = Number(m[2]) || undefined;
    if (m?.[1] === "Selected Variant") variant = m[2].trim();
  }
  let corrupted = false;
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l) continue;
    if (/^(Corrupted|Twice Corrupted)$/.test(l)) { corrupted = true; continue; }
    if (/^(Mirrored|Sanctified|Unidentified)$/.test(l)) continue;
    const v = /\{variant:([\d,]+)\}/.exec(l);
    if (v && variant && !v[1].split(",").includes(variant)) continue;
    if (/\{disabled\}/.test(l)) continue;
    mods.push(resolvePobLine(l));
  }
  void implicits;
  return finishItem({ name, baseType, rarity: rar, quality, corrupted }, mods, bases, undefined, { level });
}

export const weaponDps = (w: WeaponStats | undefined) => {
  if (!w) return { phys: 0, ele: 0, chaos: 0, total: 0 };
  const avg = (r: [number, number]) => (r[0] + r[1]) / 2;
  const phys = avg(w.phys) * w.aps;
  const ele = w.ele.reduce((s, r) => s + avg(r), 0) * w.aps;
  const chaos = avg(w.chaos) * w.aps;
  return { phys, ele, chaos, total: phys + ele + chaos };
};

// ---- character-wide stats from mod lines ----

export type StatKey =
  | "life" | "mana" | "es" | "armour" | "evasion" | "incLife" | "incMana" | "incEs" | "incArmour" | "incEvasion"
  | "str" | "dex" | "int" | "fire" | "cold" | "lightning" | "chaos" | "maxFire" | "maxCold" | "maxLightning" | "maxChaos"
  | "spirit" | "move";

type Totals = Partial<Record<StatKey, number>>;
const add = (t: Totals, k: StatKey, v: number) => (t[k] = (t[k] ?? 0) + v);

const ELE = { Fire: "fire", Cold: "cold", Lightning: "lightning" } as const;
const ATTR = { Strength: "str", Dexterity: "dex", Intelligence: "int" } as const;

/** Read one global mod line into totals. Returns false if we don't model it. */
function takeGlobal(line: string, t: Totals): boolean {
  let m: RegExpExecArray | null;
  if ((m = /^([+-]?\d+) to maximum (Life|Mana|Energy Shield)$/.exec(line))) return add(t, m[2] === "Life" ? "life" : m[2] === "Mana" ? "mana" : "es", +m[1]), true;
  if ((m = /^(\d+)% (increased|reduced) maximum (Life|Mana|Energy Shield)$/.exec(line))) return add(t, m[3] === "Life" ? "incLife" : m[3] === "Mana" ? "incMana" : "incEs", +m[1] * sign(m[2])), true;
  if ((m = /^([+-]?\d+) to (Armour|Evasion Rating)$/.exec(line))) return add(t, m[2] === "Armour" ? "armour" : "evasion", +m[1]), true;
  if ((m = /^(\d+)% (increased|reduced) (Armour|Evasion Rating)$/.exec(line))) return add(t, m[3] === "Armour" ? "incArmour" : "incEvasion", +m[1] * sign(m[2])), true;
  if ((m = /^([+-]?\d+) to (Strength|Dexterity|Intelligence)$/.exec(line))) return add(t, ATTR[m[2] as keyof typeof ATTR], +m[1]), true;
  if ((m = /^([+-]?\d+) to (Strength|Dexterity|Intelligence) and (Strength|Dexterity|Intelligence)$/.exec(line))) {
    add(t, ATTR[m[2] as keyof typeof ATTR], +m[1]);
    add(t, ATTR[m[3] as keyof typeof ATTR], +m[1]);
    return true;
  }
  if ((m = /^([+-]?\d+) to all Attributes$/.exec(line))) {
    for (const k of ["str", "dex", "int"] as const) add(t, k, +m[1]);
    return true;
  }
  if ((m = /^([+-]?\d+)% to (Fire|Cold|Lightning|Chaos) Resistance$/.exec(line))) return add(t, m[2] === "Chaos" ? "chaos" : ELE[m[2] as keyof typeof ELE], +m[1]), true;
  if ((m = /^([+-]?\d+)% to (Fire|Cold|Lightning) and (Fire|Cold|Lightning) Resistances$/.exec(line))) {
    add(t, ELE[m[2] as keyof typeof ELE], +m[1]);
    add(t, ELE[m[3] as keyof typeof ELE], +m[1]);
    return true;
  }
  if ((m = /^([+-]?\d+)% to all Elemental Resistances$/.exec(line))) {
    for (const k of ["fire", "cold", "lightning"] as const) add(t, k, +m[1]);
    return true;
  }
  if ((m = /^([+-]?\d+)% to Maximum (Fire|Cold|Lightning|Chaos) Resistance$/i.exec(line))) {
    const k = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
    return add(t, k === "Chaos" ? "maxChaos" : (`max${k}` as StatKey), +m[1]), true;
  }
  if ((m = /^([+-]?\d+)% to all Maximum Elemental Resistances$/i.exec(line))) {
    for (const k of ["maxFire", "maxCold", "maxLightning"] as const) add(t, k, +m[1]);
    return true;
  }
  if ((m = /^([+-]?\d+) to Spirit$/.exec(line))) return add(t, "spirit", +m[1]), true;
  if ((m = /^(\d+)% (increased|reduced) Movement Speed$/.exec(line))) return add(t, "move", +m[1] * sign(m[2])), true;
  return false;
}

/** Character-wide totals of an item, plus the lines we don't model (to show in the mod list). */
export function itemTotals(item: GearItem | undefined): { totals: Totals; other: string[] } {
  const totals: Totals = {};
  const other: string[] = [];
  if (!item) return { totals, other };
  const armourPiece = item.armour + item.evasion + item.es > 0 && !/Amulet|Ring|Belt/.test(item.cls);
  const weapon = !!item.weapon;
  const scratch = zeroLocals();
  for (const line of item.mods) {
    if (takeLocal(line, scratch, armourPiece, weapon)) continue;
    if (!takeGlobal(line, totals)) other.push(line);
  }
  // the item's own defences count towards the character's
  if (armourPiece) {
    add(totals, "armour", item.armour);
    add(totals, "evasion", item.evasion);
    add(totals, "es", item.es);
  }
  if (item.spirit) add(totals, "spirit", item.spirit);
  return { totals, other };
}

// ---- the swap ----

export interface SwapRow {
  key: string;
  label: string;
  before: number;
  after: number;
  /** "%" for resistances and speeds, "" otherwise */
  unit: "" | "%";
  /** true when higher is better (for colouring) */
  higherBetter: boolean;
  /** true when the total is our estimate rather than PoB's number plus a known difference */
  estimate: boolean;
  group: "offence" | "defence" | "attributes" | "other";
}

export interface ModChange {
  /** the line as it reads after the swap (or before, for a lost mod) */
  text: string;
  kind: "gained" | "lost" | "changed";
  /** the old line, for changed */
  was?: string;
}

export interface SwapResult {
  slot: string;
  /** slots this item could go in, to pick another */
  slots: string[];
  replaced: (GearItem & { slot: string })[];
  rows: SwapRow[];
  mods: ModChange[];
  warnings: string[];
  /** weapon DPS before and after, for weapons */
  weapon?: { before: ReturnType<typeof weaponDps>; after: ReturnType<typeof weaponDps>; beforeCrit: number; afterCrit: number; beforeAps: number; afterAps: number };
}

/** Slots an item class goes in, given what the build wears. */
export function slotsFor(cls: string, build: PobBuild): string[] {
  const sw = build.weaponSwap ? " Swap" : "";
  if (OFFHAND.has(cls)) return [`Weapon 2${sw}`];
  if (isWeaponClass(cls)) {
    const out = [`Weapon 1${sw}`];
    // dual wielding: a one-hander can replace the off-hand weapon too
    const off = build.slots[`Weapon 2${sw}`];
    if (!TWO_HAND.test(cls) && off) out.push(`Weapon 2${sw}`);
    return out;
  }
  const simple: Record<string, string> = { "Body Armour": "Body Armour", Helmet: "Helmet", Gloves: "Gloves", Boots: "Boots", Amulet: "Amulet", Belt: "Belt" };
  if (simple[cls]) return [simple[cls]];
  if (cls === "Ring") return ["Ring 1", "Ring 2", ...(build.slots["Ring 3"] ? ["Ring 3"] : [])];
  if (cls === "Charm") return ["Charm 1", "Charm 2", "Charm 3"].filter((s, n) => n === 0 || build.slots[s]);
  if (cls === "Flask") return ["Flask 1", "Flask 2"];
  return [];
}

const STAT = (b: PobBuild, k: string) => b.stats[k] ?? 0;

/** Sum the numbers of each line that reads the same apart from its numbers ("+# to maximum Life"). */
function groupLines(lines: string[]): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const l of lines) {
    const key = l.replace(/\d+(?:\.\d+)?/g, "#");
    const vals = (l.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    const old = out.get(key);
    out.set(key, old ? old.map((v, n) => v + (vals[n] ?? 0)) : vals);
  }
  return out;
}
const fill = (tpl: string, vals: number[]) => {
  let n = 0;
  return tpl.replace(/#/g, () => {
    const v = vals[n++] ?? 0;
    return String(Math.round(v * 100) / 100);
  });
};

export function diffMods(before: string[], after: string[]): ModChange[] {
  const a = groupLines(before), b = groupLines(after);
  const out: ModChange[] = [];
  for (const [k, v] of b) {
    const old = a.get(k);
    if (!old) out.push({ text: fill(k, v), kind: "gained" });
    else if (old.some((x, n) => x !== v[n])) out.push({ text: fill(k, v), kind: "changed", was: fill(k, old) });
  }
  for (const [k, v] of a) if (!b.has(k)) out.push({ text: fill(k, v), kind: "lost" });
  return out;
}

/**
 * Compare wearing `item` in `slot` (default: the first slot it fits) against the build as PoB saved it.
 * `bases` is the base item table (bases-poe2.json) so PoB gear gets its armour and weapon numbers.
 */
export function compareSwap(build: PobBuild, item: GearItem, bases: BaseTable, slot?: string): SwapResult {
  const slots = slotsFor(item.cls, build);
  const target = slot && slots.includes(slot) ? slot : slots[0] ?? "";
  const replaced: SwapResult["replaced"] = [];
  const take = (s: string) => {
    const id = build.slots[s];
    if (id && build.items[id]) replaced.push({ ...gearFromPob(build.items[id].raw, bases), slot: s });
  };
  if (target) take(target);
  // a two-hander (other than a bow with its quiver) also empties the off-hand
  if (/^Weapon 1/.test(target) && TWO_HAND.test(item.cls)) {
    const off = target.replace("1", "2");
    const offItem = build.slots[off] && build.items[build.slots[off]] ? gearFromPob(build.items[build.slots[off]].raw, bases) : undefined;
    if (offItem && !(item.cls === "Bow" && offItem.cls === "Quiver")) take(off);
  }
  // a shield or focus can't go with a two-hander
  if (/^Weapon 2/.test(target) && OFFHAND.has(item.cls) && item.cls !== "Quiver") {
    const main = build.slots[target.replace("2", "1")];
    const mainItem = main && build.items[main] ? gearFromPob(build.items[main].raw, bases) : undefined;
    if (mainItem && TWO_HAND.test(mainItem.cls)) {
      return { slot: target, slots, replaced: [], rows: [], mods: [], warnings: [`You're holding a two-handed ${mainItem.cls.toLowerCase()} (${mainItem.name}), so this can't go in your off hand.`] };
    }
  }

  const before: Totals = {};
  const otherBefore: string[] = [];
  for (const r of replaced) {
    const t = itemTotals(r);
    for (const [k, v] of Object.entries(t.totals)) add(before, k as StatKey, v);
    otherBefore.push(...t.other);
  }
  const { totals: after, other: otherAfter } = itemTotals(item);
  const d = (k: StatKey) => (after[k] ?? 0) - (before[k] ?? 0);

  const rows: SwapRow[] = [];
  const warnings: string[] = [];
  const row = (r: Omit<SwapRow, "unit" | "higherBetter" | "estimate" | "group"> & Partial<SwapRow>) =>
    rows.push({ unit: "", higherBetter: true, estimate: false, group: "defence", ...r });

  // attributes first: life and mana depend on them
  const attr = (k: "str" | "dex" | "int", stat: string, label: string) => {
    const b = STAT(build, stat);
    row({ key: k, label, before: b, after: b + d(k), group: "attributes" });
    return b + d(k);
  };
  const str = attr("str", "Str", "Strength");
  const dex = attr("dex", "Dex", "Dexterity");
  const int = attr("int", "Int", "Intelligence");

  // pools: (base + flat) × (1 + increased). PoB saves the tree's "% increased"; gear's we add.
  const pool = (stat: string, specInc: string, flat: number, incDelta: number, label: string, key: string) => {
    const now = STAT(build, stat);
    if (!now && !flat) return now;
    const inc = STAT(build, specInc) + (before[key === "life" ? "incLife" : key === "mana" ? "incMana" : "incEs"] ?? 0);
    const base = now / (1 + inc / 100);
    const next = Math.max(0, Math.round((base + flat) * (1 + (inc + incDelta) / 100)));
    row({ key, label, before: now, after: next, estimate: true });
    return next;
  };
  const life = pool("Life", "Spec:LifeInc", d("life") + 2 * d("str"), d("incLife"), "Life", "life");
  const es = pool("EnergyShield", "Spec:EnergyShieldInc", d("es"), d("incEs"), "Energy shield", "es");
  pool("Mana", "Spec:ManaInc", d("mana") + 2 * d("int"), d("incMana"), "Mana", "mana");

  const defence = (stat: string, specInc: string, flat: number, incDelta: number, label: string, key: string) => {
    const now = STAT(build, stat);
    if (!now && !flat) return;
    const inc = STAT(build, specInc);
    const base = now / (1 + inc / 100);
    row({ key, label, before: now, after: Math.max(0, Math.round((base + flat) * (1 + (inc + incDelta) / 100))), estimate: true });
  };
  defence("Armour", "Spec:ArmourInc", d("armour"), d("incArmour"), "Armour", "armour");
  defence("Evasion", "Spec:EvasionInc", d("evasion"), d("incEvasion"), "Evasion", "evasion");

  // resistances: the uncapped total moves; what counts is capped at the maximum
  const resRows: [string, StatKey, StatKey, string][] = [
    ["Fire", "fire", "maxFire", "Fire res"], ["Cold", "cold", "maxCold", "Cold res"], ["Lightning", "lightning", "maxLightning", "Lightning res"], ["Chaos", "chaos", "maxChaos", "Chaos res"],
  ];
  const resAfter: Record<string, [number, number]> = {};
  for (const [name, k, mk, label] of resRows) {
    const now = STAT(build, `${name}Resist`);
    const over = STAT(build, `${name}ResistOverCap`);
    const max = over > 0 ? now : Math.max(75, now);
    const uncapped = now + over;
    const nextMax = max + d(mk);
    const nextUncapped = uncapped + d(k);
    const next = Math.min(nextMax, nextUncapped);
    resAfter[name] = [now, next];
    row({ key: k, label, before: now, after: next, unit: "%" });
    if (d(mk)) row({ key: mk, label: `Max ${name.toLowerCase()} res`, before: max, after: nextMax, unit: "%" });
    if (name !== "Chaos" && now >= max && next < nextMax) warnings.push(`${name} resistance drops below the cap: ${Math.round(next)}% of ${nextMax}%.`);
    else if (name !== "Chaos" && over > 0 && d(k) < 0 && next >= nextMax) {
      const left = nextUncapped - nextMax;
      if (left < over) warnings.push(`${name} resistance stays capped, with ${Math.round(left)}% to spare (was ${Math.round(over)}%).`);
    }
  }

  // spirit: reservations must still fit
  const spirit = STAT(build, "Spirit");
  if (spirit || d("spirit")) {
    const reserved = spirit - (build.stats.SpiritUnreserved ?? spirit);
    const next = spirit + d("spirit");
    row({ key: "spirit", label: "Spirit", before: spirit, after: next, group: "other" });
    if (reserved > next) warnings.push(`Not enough spirit: your skills reserve ${reserved} and you'd have ${next}.`);
  }

  // movement speed (PoB saves it as a multiplier, 1.25 = +25%)
  const ms = build.stats.EffectiveMovementSpeedMod;
  if (ms !== undefined || d("move")) {
    const now = Math.round(((ms ?? 1) - 1) * 100);
    row({ key: "move", label: "Movement speed", before: now, after: now + d("move"), unit: "%", group: "other", estimate: true });
  }

  // defences that depend on the pools: scale PoB's numbers with the pool and resistance changes
  const lifeNow = STAT(build, "Life"), esNow = STAT(build, "EnergyShield");
  const poolRatio = lifeNow + esNow > 0 ? (life + es) / (lifeNow + esNow) : 1;
  const ehp = build.stats.TotalEHP;
  if (ehp) row({ key: "ehp", label: "Effective hit pool", before: ehp, after: Math.round(ehp * poolRatio), estimate: true });
  for (const name of ["Physical", "Fire", "Cold", "Lightning", "Chaos"]) {
    const now = build.stats[`${name}MaximumHitTaken`];
    if (!now) continue;
    const r = resAfter[name];
    const resRatio = r ? (100 - r[0]) / Math.max(1, 100 - r[1]) : 1;
    row({ key: `maxhit-${name}`, label: `${name} max hit`, before: now, after: Math.round(now * poolRatio * resRatio), estimate: true });
  }

  // offence: weapon DPS is exact for the item; the build's DPS is scaled by it
  let weapon: SwapResult["weapon"];
  const oldWeapon = replaced.find((r) => r.weapon && r.slot === target);
  if (item.weapon || oldWeapon?.weapon) {
    const b = weaponDps(oldWeapon?.weapon), a = weaponDps(item.weapon);
    weapon = { before: b, after: a, beforeCrit: oldWeapon?.weapon?.crit ?? 0, afterCrit: item.weapon?.crit ?? 0, beforeAps: oldWeapon?.weapon?.aps ?? 0, afterAps: item.weapon?.aps ?? 0 };
    row({ key: "wdps", label: "Weapon DPS", before: Math.round(b.total), after: Math.round(a.total), group: "offence" });
    const buildDps = build.stats.FullDPS || build.stats.CombinedDPS || build.stats.TotalDPS;
    if (buildDps && b.total > 0 && /^Weapon 1/.test(target)) {
      row({ key: "dps", label: "Build DPS (if your main skill attacks with this weapon)", before: Math.round(buildDps), after: Math.round(buildDps * (a.total / b.total)), group: "offence", estimate: true });
    }
  }

  // requirements
  const lvl = build.level;
  if (item.req.level > lvl) warnings.push(`Needs level ${item.req.level}; the build is level ${lvl}.`);
  for (const [k, v, label] of [["str", str, "Strength"], ["dex", dex, "Dexterity"], ["int", int, "Intelligence"]] as const) {
    if (item.req[k] > v) warnings.push(`Needs ${item.req[k]} ${label}; you'd have ${v}.`);
    const other = STAT(build, `Req${label.slice(0, 3)}`);
    if (other > v && other > item.req[k]) warnings.push(`Something else in the build needs ${other} ${label}; you'd have ${v}.`);
  }
  if (!target) warnings.push(item.cls === "Jewel" ? "Jewels go in the passive tree; compare them in Path of Building." : `Couldn't tell which slot a ${item.cls || "item like this"} goes in.`);
  else if (!replaced.length) warnings.push(`The build has nothing in ${target}, so this is all gain.`);

  // drop rows that don't change, except the headline ones
  const keep = new Set(["life", "es", "fire", "cold", "lightning", "chaos"]);
  const shown = rows.filter((r) => Math.round(r.after * 10) !== Math.round(r.before * 10) || (keep.has(r.key) && r.before !== 0));

  return { slot: target, slots, replaced, rows: shown, mods: diffMods(otherBefore, otherAfter), warnings, weapon };
}
