// Parser for the text PoE2 puts on the clipboard when you press Ctrl+C over an item.
//
//   Item Class: Body Armours
//   Rarity: Unique
//   Tabula Rasa
//   Garment
//   --------
//   Item Level: 70
//   --------
//   ...mods...
//   --------
//   Corrupted

export type Rarity = "Normal" | "Magic" | "Rare" | "Unique" | "Currency" | "Gem" | "Divination Card" | "Quest" | string;

export type ModKind = "implicit" | "explicit" | "enchant" | "rune" | "crafted" | "fractured" | "desecrated";

export interface ParsedMod {
  text: string;
  kind: ModKind;
}

export interface ParsedItem {
  itemClass?: string;
  rarity?: Rarity;
  /** unique/rare name, or the item name for single-line items */
  name: string;
  /** base type for two-line headers (rare/unique); equals name otherwise */
  baseType: string;
  stackSize?: number;
  maxStackSize?: number;
  itemLevel?: number;
  gemLevel?: number;
  quality?: number;
  corrupted: boolean;
  unidentified: boolean;
  mirrored: boolean;
  properties: Record<string, string>;
  requirements: Record<string, string>;
  mods: ParsedMod[];
  /** raw sections, for anything the parser doesn't model yet */
  sections: string[][];
}

const SEP = /^-{4,}$/;
const KIND_SUFFIX = /\s*\((implicit|enchant|rune|crafted|fractured|desecrated)\)\s*$/i;
const PROPERTY = /^([^:]{1,60}):\s*(.+)$/;

const num = (s: string) => Number(s.replace(/[,\s]/g, ""));

export function parseItemText(raw: string): ParsedItem | undefined {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  const sections: string[][] = [[]];
  for (const l of lines) {
    if (SEP.test(l)) sections.push([]);
    else if (l) sections[sections.length - 1].push(l);
  }
  const nonEmpty = sections.filter((s) => s.length);
  const head = nonEmpty[0];
  if (!head) return undefined;

  const item: ParsedItem = {
    name: "",
    baseType: "",
    corrupted: false,
    unidentified: false,
    mirrored: false,
    properties: {},
    requirements: {},
    mods: [],
    sections: nonEmpty,
  };

  const names: string[] = [];
  for (const l of head) {
    const m = PROPERTY.exec(l);
    if (m && m[1] === "Item Class") item.itemClass = m[2];
    else if (m && m[1] === "Rarity") item.rarity = m[2];
    else names.push(l);
  }
  if (!item.rarity || !names.length) return undefined; // not an item tooltip
  item.name = names[0];
  item.baseType = names[1] ?? names[0];

  for (const sec of nonEmpty.slice(1)) {
    if (sec.length === 1 && /^(Corrupted|Unidentified|Mirrored)$/.test(sec[0])) {
      if (sec[0] === "Corrupted") item.corrupted = true;
      if (sec[0] === "Unidentified") item.unidentified = true;
      if (sec[0] === "Mirrored") item.mirrored = true;
      continue;
    }
    if (sec[0].startsWith("Requires") || sec[0] === "Requirements:") {
      for (const l of sec) {
        const r = /^Requires:?\s*(.*)$/.exec(l);
        const body = r ? r[1] : l;
        for (const part of body.split(",")) {
          const kv = /^\s*(Level|Str|Dex|Int|Strength|Dexterity|Intelligence)\s*:?\s*(\d+)/i.exec(part);
          if (kv) item.requirements[kv[1]] = kv[2];
          // PoE2 writes the number first: "Requires: Level 40, 50 Str"
          const vk = /^\s*(\d+)\s+(Str|Dex|Int|Strength|Dexterity|Intelligence)\b/i.exec(part);
          if (vk) item.requirements[vk[2]] = vk[1];
        }
      }
      continue;
    }
    const isPropertySection = sec.every((l) => PROPERTY.test(l) && !KIND_SUFFIX.test(l));
    if (isPropertySection) {
      for (const l of sec) {
        const [, k, v] = PROPERTY.exec(l)!;
        item.properties[k] = v;
        if (k === "Stack Size") {
          const [a, b] = v.split("/");
          item.stackSize = num(a);
          if (b) item.maxStackSize = num(b);
        } else if (k === "Item Level") item.itemLevel = num(v);
        else if (k === "Level") item.gemLevel = parseInt(v, 10);
        else if (k === "Quality") item.quality = parseInt(v.replace(/[^\d-]/g, ""), 10);
      }
      continue;
    }
    // A mod section has tagged lines or numbers. A section of untagged text with no digits is flavour or help text.
    const looksLikeMods = sec.some((l) => KIND_SUFFIX.test(l) || /\d/.test(l));
    if (!looksLikeMods) continue;
    for (const l of sec) {
      const k = KIND_SUFFIX.exec(l);
      item.mods.push({ text: l.replace(KIND_SUFFIX, ""), kind: (k?.[1].toLowerCase() as ModKind) ?? "explicit" });
    }
  }
  return item;
}
