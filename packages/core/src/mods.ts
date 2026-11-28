import type { ModDef } from "./regex.ts";

// STARTER mod lists for the regex builders.
// These were written by hand and still need checking against current game data. Wording changes
// between patches. Once the trade stats endpoint is wired up (phase 2), they'll be generated from
// it instead. Until then, edit freely: the builder only needs the in-game text with numbers as #.

const m = (group: string, list: string[]): ModDef[] =>
  list.map((text) => ({ id: `${group}:${text}`, text, group }));

export const WAYSTONE_MODS: ModDef[] = [
  ...m("Monster damage", [
    "#% increased Monster Damage",
    "Monsters deal #% of Damage as Extra Fire",
    "Monsters deal #% of Damage as Extra Cold",
    "Monsters deal #% of Damage as Extra Lightning",
    "Monsters deal #% of Damage as Extra Chaos",
    "Monsters have #% increased Critical Hit Chance",
    "Monsters fire # additional Projectiles",
    "Monsters have #% increased Area of Effect",
    "Monsters have #% increased Accuracy Rating",
  ]),
  ...m("Monster speed", [
    "#% increased Monster Movement Speed",
    "#% increased Monster Attack Speed",
    "#% increased Monster Cast Speed",
  ]),
  ...m("Monster defence", [
    "Monsters are Armoured",
    "Monsters are Evasive",
    "Monsters gain #% of Maximum Life as Extra Maximum Energy Shield",
    "+#% Monster Elemental Resistances",
    "#% more Monster Life",
  ]),
  ...m("Ailments", [
    "Monsters have #% chance to Poison on Hit",
    "Monsters have #% chance to Bleed on Hit",
    "Monsters inflict #% increased Flammability Magnitude",
    "Monsters have #% increased Freeze Buildup",
    "Monsters have #% increased Stun Buildup",
    "Monsters Break Armour equal to #% of Physical Damage dealt",
  ]),
  ...m("Player curses", [
    "Players are Cursed with Enfeeble",
    "Players are Cursed with Temporal Chains",
    "Players are Cursed with Elemental Weakness",
    "Players have #% less Recovery Rate of Life and Energy Shield",
    "Players have #% reduced Cooldown Recovery Rate",
  ]),
  ...m("Ground effects", [
    "Area has patches of Ignited Ground",
    "Area has patches of Shocked Ground",
    "Area has patches of Chilled Ground",
  ]),
  ...m("Rewards", [
    "#% increased Rarity of Items found in this Area",
    "#% increased Pack size",
    "#% increased number of Rare Monsters",
    "#% increased Magic Monsters",
    "#% increased Waystones found in Area",
  ]),
];

export const TABLET_MODS: ModDef[] = [
  ...m("Rewards", [
    "#% increased Rarity of Items found in your Maps",
    "#% increased Quantity of Items found in your Maps",
    "#% increased Pack Size in your Maps",
    "#% increased Experience gain in your Maps",
    "#% increased Quantity of Waystones found in your Maps",
    "#% increased Magic Monsters in your Maps",
    "#% increased number of Rare Monsters in your Maps",
  ]),
  ...m("Content", [
    "Your Maps contain an additional Shrine",
    "Your Maps contain an additional Strongbox",
    "Your Maps contain an additional Essence",
    "Your Maps contain an additional Rogue Exile",
    "Your Maps have #% increased chance to contain Breaches",
    "Your Maps have #% increased chance to contain Rituals",
    "Your Maps have #% increased chance to contain Expeditions",
    "Your Maps have #% increased chance to contain Delirium",
  ]),
  ...m("Difficulty", ["Monsters in your Maps have #% increased Life", "Monsters in your Maps deal #% increased Damage"]),
];

export const RELIC_MODS: ModDef[] = [
  ...m("Honour", [
    "#% increased Maximum Honour",
    "#% increased Honour restored",
    "#% increased Honour Resistance",
    "#% chance to avoid Honour loss",
  ]),
  ...m("Rewards", [
    "#% increased Sacred Water found",
    "#% increased chance for Keys to drop",
    "#% increased Merchant choices",
    "#% reduced Merchant prices",
  ]),
  ...m("Trial", ["#% increased Movement Speed during the Trial", "#% increased Trial time"]),
];

// Lines that appear on every item of the type. Tokens are chosen so they never match these.
const COMMON = ["Item Level: #", "Requires Level #", "Corrupted", "Rarity: Magic", "Rarity: Rare", "Rarity: Normal", "Unidentified"];
export const WAYSTONE_NOISE = [...COMMON, "Waystone Tier: #", "Item Rarity: +#%", "Monster Pack Size: +#%", "Waystone Drop Chance: +#%", "Revives Available: #", "Can be used in a Map Device"];
export const TABLET_NOISE = [...COMMON, "Precursor Tablet", "Can be used in a completed Tower to influence surrounding Maps", "Uses Remaining: #"];
export const RELIC_NOISE = [...COMMON, "Relic", "Place this item on the Relic Altar at the start of the Trial of the Sekhemas"];

export const REGEX_PRESETS = {
  waystone: { label: "Waystones", mods: WAYSTONE_MODS, noise: WAYSTONE_NOISE },
  tablet: { label: "Tablets", mods: TABLET_MODS, noise: TABLET_NOISE },
  relic: { label: "Relics", mods: RELIC_MODS, noise: RELIC_NOISE },
} as const;

export type RegexPresetKey = keyof typeof REGEX_PRESETS;
