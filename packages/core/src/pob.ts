// Path of Building (PoE2) import: turns a build code into the build's level, class, stats, gear,
// skills and tree summary. A code is the build's XML, zlib-compressed and base64url-encoded.
// We only read what PoB saved; we don't recompute its calculations (PoB is the reference for those).

import { child, childrenNamed, parseXml, type XmlNode } from "./xml.ts";

export interface PobGem {
  name: string;
  level: number;
  quality: number;
  enabled: boolean;
  support: boolean;
}

export interface PobSkill {
  label?: string;
  slot?: string;
  enabled: boolean;
  /** the skill PoB treats as the build's main one */
  main: boolean;
  gems: PobGem[];
}

export interface PobItem {
  id: string;
  /** the item as PoB writes it (Rarity line, name, base, then mods) */
  raw: string;
}

export interface PobBuild {
  /** PoB's file version tag: PathOfBuilding2 for PoE2 */
  format: string;
  level: number;
  className: string;
  ascendancy?: string;
  /** e.g. "0_3": the game version the tree was planned for */
  treeVersion?: string;
  /** PlayerStat values PoB saved, by its stat name (Life, FireResist, CombinedDPS, …) */
  stats: Record<string, number>;
  /** per-skill DPS lines PoB saved for "Full DPS" */
  skillDps: { name: string; dps: number }[];
  minionStats: Record<string, number>;
  items: Record<string, PobItem>;
  /** slot name ("Helmet", "Ring 1", "Weapon 1" …) to item id, for the active item set */
  slots: Record<string, string>;
  /** the active item set uses its second weapon set */
  weaponSwap: boolean;
  skills: PobSkill[];
  /** allocated passive points in the active tree */
  passives: number;
  treeUrl?: string;
  notes: string;
  /** what the build's config tab is set to (boss type, charges …), as PoB stores it */
  config: Record<string, string | number | boolean>;
  /** PoB's own build name, when it has one */
  title?: string;
}

// ---- code <-> XML ----

function fromBase64Url(code: string): Uint8Array {
  const b64 = code.trim().replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_");
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** Decode a PoB build code to its XML. Throws with a readable message if it isn't one. */
export async function decodePobCode(code: string): Promise<string> {
  const text = code.trim();
  if (text.startsWith("<")) return text; // already XML (a saved .xml build pasted in)
  let bytes: Uint8Array;
  try {
    bytes = fromBase64Url(text);
  } catch {
    throw new Error("That isn't a Path of Building code (it should be one long line of letters and digits).");
  }
  try {
    return new TextDecoder().decode(await pipe(bytes, new DecompressionStream("deflate")));
  } catch {
    throw new Error("That code didn't unpack. Copy it again from Path of Building (Import/Export Build, Generate, Copy).");
  }
}

/** Encode XML as a PoB build code (used by the tests, and to share a build back to PoB). */
export async function encodePobCode(xml: string): Promise<string> {
  return toBase64Url(await pipe(new TextEncoder().encode(xml), new CompressionStream("deflate")));
}

// ---- links ----

/**
 * Where to fetch the raw code for a pasted build link, or undefined if it isn't a site we read.
 * We read paste sites made for sharing PoB codes. poe.ninja's own build endpoints are internal
 * and not for other tools, so for poe.ninja use its "Path of Building" copy button instead.
 */
export function pobLinkRawUrl(link: string): string | undefined {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    return undefined;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
  const host = u.hostname.replace(/^www\./, "");
  const id = u.pathname.split("/").filter(Boolean);
  if (host === "pobb.in" && id[0] && /^[\w-]+$/.test(id[0])) return `https://pobb.in/${id[0]}/raw`;
  if (host === "pastebin.com" && id.length) {
    const key = id[0] === "raw" ? id[1] : id[0];
    if (key && /^\w+$/.test(key)) return `https://pastebin.com/raw/${key}`;
  }
  return undefined;
}

/** A poe.ninja character page, for looking a character up there (account "Name#1234"). */
export function ninjaCharacterUrl(leagueSlug: string, account: string, character: string): string {
  const acc = account.trim().replace("#", "-");
  return `https://poe.ninja/poe2/builds/${encodeURIComponent(leagueSlug)}/character/${encodeURIComponent(acc)}/${encodeURIComponent(character.trim())}`;
}

// ---- XML -> build ----

const num = (s: string | undefined, d = 0) => {
  const n = Number(s);
  return Number.isFinite(n) ? n : d;
};
const bool = (s: string | undefined, d = false) => (s === undefined ? d : s === "true");

/** Read a decoded PoB export. Throws if it isn't a PoB build. */
export function parsePobXml(xml: string): PobBuild {
  const doc = parseXml(xml);
  const top = doc.children.find((c) => /^PathOfBuilding/.test(c.name));
  if (!top) throw new Error("That isn't a Path of Building build.");
  const b = child(top, "Build");
  if (!b) throw new Error("The build has no Build section.");

  const stats: Record<string, number> = {};
  for (const s of childrenNamed(b, "PlayerStat")) if (s.attrs.stat) stats[s.attrs.stat] = num(s.attrs.value);
  const minionStats: Record<string, number> = {};
  for (const s of childrenNamed(b, "MinionStat")) if (s.attrs.stat) minionStats[s.attrs.stat] = num(s.attrs.value);
  const skillDps = childrenNamed(b, "FullDPSSkill").map((s) => ({ name: s.attrs.stat ?? "", dps: num(s.attrs.value) }));

  // gear: the active item set
  const itemsEl = child(top, "Items");
  const items: Record<string, PobItem> = {};
  for (const it of childrenNamed(itemsEl, "Item")) {
    const id = it.attrs.id;
    if (id) items[id] = { id, raw: it.text.replace(/\r\n?/g, "\n").replace(/^\s+|\s+$/g, "").split("\n").map((l) => l.trim()).join("\n") };
  }
  const sets = childrenNamed(itemsEl, "ItemSet");
  const activeSetId = itemsEl?.attrs.activeItemSet;
  const set = sets.find((s) => s.attrs.id === activeSetId) ?? sets[0];
  const slots: Record<string, string> = {};
  // older exports put Slot elements straight under Items
  for (const s of [...childrenNamed(itemsEl, "Slot"), ...childrenNamed(set, "Slot")]) {
    if (s.attrs.name && s.attrs.itemId && s.attrs.itemId !== "0" && items[s.attrs.itemId]) slots[s.attrs.name] = s.attrs.itemId;
  }
  const weaponSwap = bool(set?.attrs.useSecondWeaponSet ?? itemsEl?.attrs.useSecondWeaponSet);

  // skills: the active skill set (older exports have Skill elements straight under Skills)
  const skillsEl = child(top, "Skills");
  const skillSets = childrenNamed(skillsEl, "SkillSet");
  const activeSkillSet = skillSets.find((s) => s.attrs.id === skillsEl?.attrs.activeSkillSet) ?? skillSets[0];
  const skillEls = activeSkillSet ? childrenNamed(activeSkillSet, "Skill") : childrenNamed(skillsEl, "Skill");
  const mainGroup = num(b.attrs.mainSocketGroup, 1);
  const skills: PobSkill[] = skillEls.map((s, n) => ({
    label: s.attrs.label || undefined,
    slot: s.attrs.slot || undefined,
    enabled: bool(s.attrs.enabled, true),
    main: n + 1 === mainGroup,
    gems: childrenNamed(s, "Gem").map(readGem),
  }));

  // tree: the active spec
  const treeEl = child(top, "Tree");
  const specs = childrenNamed(treeEl, "Spec");
  const spec = specs[num(treeEl?.attrs.activeSpec, 1) - 1] ?? specs[0];
  const nodes = (spec?.attrs.nodes ?? "").split(",").filter((x) => /^\d+$/.test(x.trim()));
  const treeUrl = child(spec, "URL")?.text.trim() || undefined;

  const config: Record<string, string | number | boolean> = {};
  const configEl = child(top, "Config");
  const configSets = childrenNamed(configEl, "ConfigSet");
  const configSet = configSets.find((s) => s.attrs.id === configEl?.attrs.activeConfigSet) ?? configSets[0] ?? configEl;
  for (const inp of childrenNamed(configSet, "Input")) {
    const name = inp.attrs.name;
    if (!name) continue;
    if ("boolean" in inp.attrs) config[name] = inp.attrs.boolean === "true";
    else if ("number" in inp.attrs) config[name] = num(inp.attrs.number);
    else if ("string" in inp.attrs) config[name] = inp.attrs.string;
  }

  return {
    format: top.name,
    level: num(b.attrs.level, 1),
    className: b.attrs.className ?? "",
    ascendancy: b.attrs.ascendClassName && b.attrs.ascendClassName !== "None" ? b.attrs.ascendClassName : undefined,
    treeVersion: spec?.attrs.treeVersion ?? b.attrs.targetVersion,
    stats,
    skillDps,
    minionStats,
    items,
    slots,
    weaponSwap,
    skills,
    passives: nodes.length,
    treeUrl,
    notes: (child(top, "Notes")?.text ?? "").replace(/\^(x[0-9A-Fa-f]{6}|\d)/g, "").trim(),
    config,
    title: b.attrs.buildName || undefined,
  };
}

function readGem(g: XmlNode): PobGem {
  const name = g.attrs.nameSpec || g.attrs.skillId || "?";
  const id = `${g.attrs.skillId ?? ""} ${g.attrs.gemId ?? ""}`;
  return {
    name,
    level: num(g.attrs.level, 1),
    quality: num(g.attrs.quality, 0),
    enabled: bool(g.attrs.enabled, true),
    support: /support/i.test(id) || /^Support/.test(g.attrs.skillId ?? ""),
  };
}

/** Decode and read a build code (or pasted XML). */
export async function importPob(code: string): Promise<PobBuild> {
  return parsePobXml(await decodePobCode(code));
}

/** A short name for a build: "Lv 92 Invoker" or PoB's own title. */
export function buildLabel(b: PobBuild): string {
  return b.title ?? `Lv ${b.level} ${b.ascendancy ?? b.className}`;
}
