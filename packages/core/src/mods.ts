// Waystone, tablet and relic mod lines come from game data (scripts/build-regex-data.mjs).
import { RELIC_MODS, TABLET_MODS, WAYSTONE_MODS } from "./mods.generated.ts";
export { RELIC_MODS, TABLET_MODS, WAYSTONE_MODS };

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
