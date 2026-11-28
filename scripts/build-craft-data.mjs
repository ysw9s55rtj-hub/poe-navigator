// Builds the crafting data file (apps/web/public/data/craft-poe2.json) from Path of Building
// Community's PoE2 data exports (MIT-licensed tool; item data (c) Grinding Gear Games).
//
//   node scripts/build-craft-data.mjs            downloads the latest exports
//   node scripts/build-craft-data.mjs <dir>      uses local copies (ModItem.lua, Essence.lua, ModVeiled.lua,
//                                                 ModItemExclusive.lua, Bases/*.lua)

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/web/public/data/craft-poe2.json");
const SRC = "https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/dev/src/Data/";
const BASE_FILES = ["amulet", "axe", "belt", "body", "boots", "bow", "claw", "crossbow", "dagger", "flail", "focus", "gloves", "helmet", "mace", "quiver", "ring", "sceptre", "shield", "spear", "staff", "sword", "talisman", "wand"];

const local = process.argv[2];
async function get(path) {
  if (local) {
    const p = join(local, path.replace(/^Bases\//, "bases/").replace(/^bases\//, "bases/"));
    if (existsSync(p)) return readFileSync(p, "utf8");
  }
  const r = await fetch(SRC + path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.text();
}

// ---- a small parser for the Lua table literals these files contain ----
function parseLua(src) {
  let i = 0;
  const ws = () => {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith("--", i)) { while (i < src.length && src[i] !== "\n") i++; continue; }
      return;
    }
  };
  const str = () => {
    const q = src[i++];
    let out = "";
    while (src[i] !== q) {
      if (src[i] === "\\") { const n = src[i + 1]; out += n === "n" ? "\n" : n; i += 2; } else out += src[i++];
    }
    i++;
    return out;
  };
  const value = () => {
    ws();
    const c = src[i];
    if (c === "{") return table();
    if (c === '"' || c === "'") return str();
    const m = /^(-?\d+(?:\.\d+)?(?:e-?\d+)?|true|false|nil)/.exec(src.slice(i, i + 40));
    if (!m) throw new Error(`unexpected ${src.slice(i, i + 30)}`);
    i += m[0].length;
    return m[0] === "true" ? true : m[0] === "false" ? false : m[0] === "nil" ? null : Number(m[0]);
  };
  const table = () => {
    i++; // {
    const obj = {};
    const arr = [];
    for (;;) {
      ws();
      if (src[i] === "}") { i++; break; }
      let key;
      if (src[i] === "[") {
        i++;
        key = value();
        ws(); i++; // ]
        ws(); i++; // =
      } else {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/.exec(src.slice(i, i + 80));
        if (m) { key = m[1]; i += m[0].length; }
      }
      const v = value();
      if (key === undefined) arr.push(v); else obj[key] = v;
      ws();
      if (src[i] === "," || src[i] === ";") i++;
    }
    if (!Object.keys(obj).length) return arr;
    if (arr.length) obj._ = arr;
    return obj;
  };
  return { value, at: (re) => { const m = re.exec(src.slice(i)); if (m) i += m.index + m[0].length; return !!m; }, more: () => (ws(), i < src.length) };
}

function parseReturnTable(src) {
  const p = parseLua(src);
  p.at(/return\s*/);
  return p.value();
}

function parseBases(src) {
  const out = {};
  // each entry is itemBases["Name"] = { … }
  const re = /itemBases\["([^"]+)"\]\s*=\s*/g;
  let mm;
  while ((mm = re.exec(src))) {
    const q = parseLua(src.slice(mm.index + mm[0].length));
    out[mm[1]] = q.value();
  }
  return out;
}

// ---- build ----
const compactMod = (id, m) => {
  const lines = (m._ ?? []).filter((x) => typeof x === "string");
  const keys = m.weightKey ?? [];
  const vals = m.weightVal ?? [];
  return {
    id,
    t: m.type === "Prefix" ? "P" : m.type === "Suffix" ? "S" : undefined,
    a: m.affix || undefined,
    x: lines,
    l: m.level ?? 1,
    g: m.group,
    w: keys.map((k, n) => [k, vals[n] ?? 0]),
    tg: (m.modTags ?? []).length ? m.modTags : undefined,
  };
};

const modItem = parseReturnTable(await get("ModItem.lua"));
const exclusive = parseReturnTable(await get("ModItemExclusive.lua"));
const veiled = parseReturnTable(await get("ModVeiled.lua"));
const essenceSrc = parseReturnTable(await get("Essence.lua"));

const mods = [];
for (const [id, m] of Object.entries(modItem)) if (m.type === "Prefix" || m.type === "Suffix") mods.push(compactMod(id, m));

// desecrated (Abyss) mods: revealed at the Well of Souls
const desecrated = [];
for (const [id, m] of Object.entries(veiled)) {
  if (!/^AbyssMod/.test(id) || !(m.type === "Prefix" || m.type === "Suffix")) continue;
  const lord = /Amanamu/.test(id) ? "Amanamu" : /Kurgal/.test(id) ? "Kurgal" : /Ulaman/.test(id) ? "Ulaman" : undefined;
  desecrated.push({ ...compactMod(id, m), lord });
}

// essences and the mods they force
const essenceMods = new Set();
const essences = [];
for (const e of Object.values(essenceSrc)) {
  const tier = /^Lesser /.test(e.name) ? 1 : /^Greater /.test(e.name) ? 3 : /^Perfect /.test(e.name) ? 4 : /Hysteria|Delirium|Horror|Insanity|Abyss|Breach/.test(e.name) ? 5 : 2;
  essences.push({ name: e.name, tier, mods: e.mods ?? {} });
  for (const id of Object.values(e.mods ?? {})) essenceMods.add(id);
}
const extra = [];
for (const id of essenceMods) {
  if (modItem[id]) continue;
  const m = exclusive[id] ?? veiled[id];
  if (m) extra.push(compactMod(id, m));
}

const bases = [];
for (const f of BASE_FILES) {
  const b = parseBases(await get(`Bases/${f}.lua`));
  for (const [name, d] of Object.entries(b)) {
    if (d.hidden) continue;
    // genesis_tree_* tags only matter for a league mechanic's own mod pool, not for currency crafting
    const cls = d.subType === "Warstaff" ? "Warstaff" : d.subType === "Buckler" ? "Buckler" : d.type;
    bases.push({ name, cls, sub: d.subType || undefined, tags: Object.keys(d.tags ?? {}).filter((k) => d.tags[k] && !k.startsWith("genesis_tree")), lvl: d.req?.level ?? 1 });
  }
}

const data = {
  source: "Path of Building Community (PoE2) data exports, MIT licence. Item data (c) Grinding Gear Games.",
  built: new Date().toISOString().slice(0, 10),
  bases,
  mods,
  essenceMods: extra,
  essences,
  desecrated,
};
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(data));
console.log(`bases ${bases.length}, mods ${mods.length}, essence mods ${extra.length}, essences ${essences.length}, desecrated ${desecrated.length}`);
console.log(`wrote ${OUT} (${(JSON.stringify(data).length / 1024).toFixed(0)} KB)`);
