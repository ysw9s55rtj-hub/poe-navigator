// Vendor (shop) search regex: find levelling upgrades fast during the campaign.
// Each rule is a mod with a minimum value. All rules are ORed into one quoted group, so the vendor
// highlights any item with at least one of them.

import { numberAtLeast } from "./regex.ts";

export interface VendorRuleDef {
  id: string;
  label: string;
  /** minimum value choices to show in the UI */
  steps: number[];
  /** regex fragment for "at least n" */
  build: (n: number) => string;
}

const atLeast = (n: number) => (n <= 1 ? "\\d+" : numberAtLeast(n));

export const VENDOR_RULES: VendorRuleDef[] = [
  { id: "ms", label: "Movement speed", steps: [10, 15, 20, 25, 30, 35], build: (n) => `${atLeast(n)}% increased mov` },
  { id: "minion", label: "+ level of minion skills", steps: [1, 2, 3], build: (n) => `\\+${atLeast(n)} to level of all minion` },
  { id: "spell", label: "+ level of spell skills", steps: [1, 2, 3], build: (n) => `\\+${atLeast(n)} to level of all spell` },
  { id: "melee", label: "+ level of melee skills", steps: [1, 2, 3], build: (n) => `\\+${atLeast(n)} to level of all melee` },
  { id: "proj", label: "+ level of projectile skills", steps: [1, 2, 3], build: (n) => `\\+${atLeast(n)} to level of all proj` },
  { id: "cast", label: "Cast speed", steps: [5, 10, 15, 20], build: (n) => `${atLeast(n)}% increased cast` },
  { id: "aspd", label: "Attack speed", steps: [5, 8, 10, 15], build: (n) => `${atLeast(n)}% increased attack s` },
  { id: "spelldmg", label: "Spell damage", steps: [10, 20, 30, 40, 50], build: (n) => `${atLeast(n)}% increased spell d` },
  { id: "physdmg", label: "Physical damage (weapon)", steps: [20, 40, 60, 80], build: (n) => `${atLeast(n)}% increased phys` },
  { id: "life", label: "Maximum life", steps: [20, 40, 60, 80, 100], build: (n) => `\\+${atLeast(n)} to maximum l` },
  { id: "es", label: "Maximum energy shield", steps: [20, 40, 60, 80], build: (n) => `\\+${atLeast(n)} to maximum e` },
  { id: "spirit", label: "Spirit", steps: [10, 20, 30, 50], build: (n) => `\\+${atLeast(n)} to spirit` },
  { id: "res", label: "Any elemental resistance", steps: [10, 15, 20, 25, 30], build: (n) => `\\+${atLeast(n)}% to (fire|cold|light)` },
  { id: "allres", label: "All elemental resistances", steps: [5, 8, 10, 15], build: (n) => `\\+${atLeast(n)}% to all ele` },
  { id: "rarity", label: "Item rarity", steps: [5, 10, 15, 20], build: (n) => `${atLeast(n)}% increased rarity` },
  { id: "sockets", label: "Has sockets (rune slots)", steps: [1, 2, 3], build: (n) => (n <= 1 ? "sockets: s" : `sockets: s( s){${n - 1},}`) },
];

export interface VendorRule {
  id: string;
  min: number;
}

export function buildVendorRegex(rules: VendorRule[]): string {
  const parts = rules
    .map((r) => {
      const def = VENDOR_RULES.find((d) => d.id === r.id);
      return def ? def.build(r.min) : undefined;
    })
    .filter((p): p is string => !!p);
  return parts.length ? `"${parts.join("|")}"` : "";
}

/** Starter presets, one per act, that players can rename and edit. */
export const VENDOR_STARTERS: { name: string; rules: VendorRule[] }[] = [
  { name: "Act 1", rules: [{ id: "ms", min: 10 }, { id: "spell", min: 1 }, { id: "minion", min: 1 }, { id: "melee", min: 1 }, { id: "proj", min: 1 }] },
  { name: "Act 2", rules: [{ id: "ms", min: 15 }, { id: "spell", min: 1 }, { id: "minion", min: 1 }, { id: "melee", min: 1 }, { id: "proj", min: 1 }, { id: "res", min: 15 }] },
  { name: "Act 3", rules: [{ id: "ms", min: 20 }, { id: "spell", min: 2 }, { id: "minion", min: 2 }, { id: "melee", min: 2 }, { id: "proj", min: 2 }, { id: "res", min: 20 }] },
  { name: "Act 4", rules: [{ id: "ms", min: 25 }, { id: "minion", min: 2 }, { id: "cast", min: 10 }] },
];
