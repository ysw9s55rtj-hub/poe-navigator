// Builds the item base file (apps/web/public/data/bases-poe2.json) used by the build planner to
// work out an item's own armour, evasion, energy shield and weapon damage when it comes from a
// Path of Building export (those don't carry the final numbers). Source: Path of Building
// Community's PoE2 data exports (MIT-licensed tool; item data (c) Grinding Gear Games).
//
//   node scripts/build-base-data.mjs          downloads the latest exports
//   node scripts/build-base-data.mjs <dir>    uses local copies of Bases/*.lua

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBases } from "./lua-table.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/web/public/data/bases-poe2.json");
const SRC = "https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/Data/Bases/";
const FILES = ["amulet", "axe", "belt", "body", "boots", "bow", "claw", "crossbow", "dagger", "flail", "focus", "gloves", "helmet", "mace", "quiver", "ring", "sceptre", "shield", "spear", "staff", "sword", "talisman", "wand", "flask", "jewel"];

const local = process.argv[2];
async function get(name) {
  if (local && existsSync(join(local, `${name}.lua`))) return readFileSync(join(local, `${name}.lua`), "utf8");
  const r = await fetch(`${SRC}${name}.lua`);
  if (r.status === 404) return "";
  if (!r.ok) throw new Error(`${name}.lua: HTTP ${r.status}`);
  return r.text();
}

const pick = (o, keys) => {
  if (!o) return undefined;
  const out = {};
  for (const k of keys) if (typeof o[k] === "number" && o[k] !== 0) out[k] = o[k];
  return Object.keys(out).length ? out : undefined;
};

const bases = {};
for (const f of FILES) {
  const src = await get(f);
  for (const [name, d] of Object.entries(parseBases(src))) {
    if (!d || typeof d !== "object") continue;
    bases[name] = {
      cls: d.type,
      armour: pick(d.armour, ["Armour", "Evasion", "EnergyShield", "BlockChance", "MovementPenalty"]),
      weapon: pick(d.weapon, ["PhysicalMin", "PhysicalMax", "FireMin", "FireMax", "ColdMin", "ColdMax", "LightningMin", "LightningMax", "ChaosMin", "ChaosMax", "CritChanceBase", "AttackRateBase", "ReloadTimeBase"]),
      req: pick(d.req, ["level", "str", "dex", "int"]),
      implicit: typeof d.implicit === "string" ? d.implicit : undefined,
      spirit: typeof d.spirit === "number" ? d.spirit : undefined,
    };
  }
}

writeFileSync(
  OUT,
  JSON.stringify({
    source: "Path of Building Community (PoE2) data exports, MIT licence. Item data (c) Grinding Gear Games.",
    built: new Date().toISOString().slice(0, 10),
    bases,
  }),
);
console.log(`bases ${Object.keys(bases).length} -> ${OUT}`);
