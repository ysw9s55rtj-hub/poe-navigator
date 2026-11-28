// PoE2 item filter (.filter) parsing, editing and price-based auto-tiering.
//
// A filter is a list of blocks. Each block starts with Show, Hide or Minimal and is followed by
// indented condition and action lines. The parser keeps comments and unknown lines, so a file that
// goes through parse -> serialize comes back the same apart from whitespace.

import type { Overview } from "./economy.ts";

export type Visibility = "Show" | "Hide" | "Minimal";

export interface FilterLine {
  keyword: string;
  /** everything after the keyword, as written (operator + values) */
  args: string;
  /** trailing comment, without '#' */
  comment?: string;
}

export interface FilterBlock {
  visibility: Visibility;
  /** comment on the Show/Hide line, often used as the block's label */
  label?: string;
  lines: FilterLine[];
  /** comment lines directly above this block */
  leading: string[];
}

export interface FilterFile {
  blocks: FilterBlock[];
  /** comments after the last block */
  trailing: string[];
}

const ACTIONS = new Set([
  "SetFontSize", "SetTextColor", "SetBorderColor", "SetBackgroundColor", "PlayAlertSound",
  "PlayAlertSoundPositional", "CustomAlertSound", "CustomAlertSoundOptional", "PlayEffect", "MinimapIcon",
  "DisableDropSound", "EnableDropSound", "DisableDropSoundIfAlertSound", "EnableDropSoundIfAlertSound", "Continue",
]);
export const isAction = (k: string) => ACTIONS.has(k);

function splitComment(s: string): [string, string | undefined] {
  // '#' inside quotes is not a comment
  let q = false;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '"') q = !q;
    else if (s[i] === "#" && !q) return [s.slice(0, i).trimEnd(), s.slice(i + 1).trim()];
  }
  return [s, undefined];
}

export function parseFilter(text: string): FilterFile {
  const blocks: FilterBlock[] = [];
  let pending: string[] = [];
  let cur: FilterBlock | undefined;
  for (const rawLine of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      // whole-line comments attach to the next block (inside a block they move just below it)
      pending.push(line.slice(1).replace(/^ /, ""));
      continue;
    }
    const [body, comment] = splitComment(line);
    const m = /^(\S+)\s*(.*)$/.exec(body)!;
    const keyword = m[1];
    if (keyword === "Show" || keyword === "Hide" || keyword === "Minimal") {
      cur = { visibility: keyword, label: comment, lines: [], leading: pending };
      pending = [];
      blocks.push(cur);
    } else if (cur) {
      cur.lines.push({ keyword, args: m[2], comment });
    } else {
      // stray line outside any block: keep as a comment so nothing is silently lost
      pending.push(`[unparsed] ${line}`);
    }
  }
  return { blocks, trailing: pending };
}

export function serializeFilter(f: FilterFile): string {
  const out: string[] = [];
  for (const b of f.blocks) {
    for (const c of b.leading) out.push(`# ${c}`.trimEnd());
    out.push(b.label ? `${b.visibility} # ${b.label}` : b.visibility);
    for (const l of b.lines) out.push(`    ${l.keyword}${l.args ? " " + l.args : ""}${l.comment ? " # " + l.comment : ""}`);
    out.push("");
  }
  for (const c of f.trailing) out.push(`# ${c}`.trimEnd());
  return out.join("\n").trimEnd() + "\n";
}

// ---- reading and writing block styles ----

export interface Rgba { r: number; g: number; b: number; a: number }

export interface BlockStyle {
  fontSize?: number;
  text?: Rgba;
  border?: Rgba;
  background?: Rgba;
  sound?: { id: string; volume: number };
  beam?: string;
  icon?: { size: number; color: string; shape: string };
}

function parseColor(args: string): Rgba | undefined {
  const n = args.split(/\s+/).map(Number);
  if (n.length < 3 || n.slice(0, 3).some((x) => !Number.isFinite(x))) return undefined;
  return { r: n[0], g: n[1], b: n[2], a: Number.isFinite(n[3]) ? n[3] : 255 };
}
const fmtColor = (c: Rgba) => `${c.r} ${c.g} ${c.b} ${c.a}`;

export function getStyle(b: FilterBlock): BlockStyle {
  const s: BlockStyle = {};
  for (const l of b.lines) {
    if (l.keyword === "SetFontSize") s.fontSize = Number(l.args);
    else if (l.keyword === "SetTextColor") s.text = parseColor(l.args);
    else if (l.keyword === "SetBorderColor") s.border = parseColor(l.args);
    else if (l.keyword === "SetBackgroundColor") s.background = parseColor(l.args);
    else if (l.keyword === "PlayAlertSound") {
      const [id, vol] = l.args.split(/\s+/);
      s.sound = { id, volume: Number(vol ?? 300) };
    } else if (l.keyword === "PlayEffect") s.beam = l.args.split(/\s+/)[0];
    else if (l.keyword === "MinimapIcon") {
      const [size, color, shape] = l.args.split(/\s+/);
      s.icon = { size: Number(size), color, shape };
    }
  }
  return s;
}

/** Replace the style actions on a block, keeping its conditions and any other actions. */
export function setStyle(b: FilterBlock, s: BlockStyle): FilterBlock {
  const managed = new Set(["SetFontSize", "SetTextColor", "SetBorderColor", "SetBackgroundColor", "PlayAlertSound", "PlayEffect", "MinimapIcon"]);
  const kept = b.lines.filter((l) => !managed.has(l.keyword));
  const conds = kept.filter((l) => !isAction(l.keyword));
  const otherActions = kept.filter((l) => isAction(l.keyword));
  const styled: FilterLine[] = [];
  if (s.fontSize) styled.push({ keyword: "SetFontSize", args: String(s.fontSize) });
  if (s.text) styled.push({ keyword: "SetTextColor", args: fmtColor(s.text) });
  if (s.border) styled.push({ keyword: "SetBorderColor", args: fmtColor(s.border) });
  if (s.background) styled.push({ keyword: "SetBackgroundColor", args: fmtColor(s.background) });
  if (s.sound) styled.push({ keyword: "PlayAlertSound", args: `${s.sound.id} ${s.sound.volume}` });
  if (s.beam) styled.push({ keyword: "PlayEffect", args: s.beam });
  if (s.icon) styled.push({ keyword: "MinimapIcon", args: `${s.icon.size} ${s.icon.color} ${s.icon.shape}` });
  // "Continue" must stay last
  const cont = otherActions.filter((l) => l.keyword === "Continue");
  const rest = otherActions.filter((l) => l.keyword !== "Continue");
  return { ...b, lines: [...conds, ...styled, ...rest, ...cont] };
}

/** Values of a condition such as BaseType == "Divine Orb" "Chaos Orb". */
export function conditionValues(l: FilterLine): string[] {
  const vals: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(l.args))) {
    const v = m[1] ?? m[2];
    if (/^(==|=|!=|!|<=|>=|<|>)$/.test(v)) continue;
    vals.push(v);
  }
  return vals;
}

// ---- price-based auto tiers ----

export interface TierDef {
  id: string;
  label: string;
  /** minimum value in the primary currency (Divine Orbs) */
  min: number;
  style: BlockStyle;
}

export const DEFAULT_TIERS: TierDef[] = [
  { id: "s", label: "Top tier", min: 1, style: { fontSize: 45, text: { r: 255, g: 0, b: 0, a: 255 }, border: { r: 255, g: 0, b: 0, a: 255 }, background: { r: 255, g: 255, b: 255, a: 255 }, sound: { id: "6", volume: 300 }, beam: "Red", icon: { size: 0, color: "Red", shape: "Star" } } },
  { id: "a", label: "High value", min: 0.2, style: { fontSize: 42, text: { r: 255, g: 255, b: 255, a: 255 }, border: { r: 255, g: 255, b: 255, a: 255 }, background: { r: 230, g: 100, b: 20, a: 255 }, sound: { id: "1", volume: 300 }, beam: "Orange", icon: { size: 1, color: "Orange", shape: "Diamond" } } },
  { id: "b", label: "Good", min: 0.05, style: { fontSize: 38, text: { r: 0, g: 0, b: 0, a: 255 }, border: { r: 0, g: 0, b: 0, a: 255 }, background: { r: 230, g: 190, b: 90, a: 255 }, beam: "Yellow", icon: { size: 2, color: "Yellow", shape: "Circle" } } },
  { id: "c", label: "Some value", min: 0.01, style: { fontSize: 34, text: { r: 230, g: 190, b: 90, a: 255 }, border: { r: 230, g: 190, b: 90, a: 255 }, background: { r: 30, g: 30, b: 30, a: 240 } } },
];

export const AUTO_START = "POE-NAVIGATOR AUTO TIERS START";
export const AUTO_END = "POE-NAVIGATOR AUTO TIERS END";

export interface AutoTierOptions {
  tiers?: TierDef[];
  /** leave out prices poe.ninja marks as low confidence */
  skipLowConfidence?: boolean;
}

/**
 * Build Show blocks that style items by current price. Exchange items are matched by BaseType.
 * Uniques are matched by base type plus Rarity Unique, tiered by the most valuable unique on that base
 * (the game can't tell which unique it is before pickup).
 */
export function buildAutoTiers(overviews: Overview[], opts: AutoTierOptions = {}): FilterBlock[] {
  const tiers = [...(opts.tiers ?? DEFAULT_TIERS)].sort((a, b) => b.min - a.min);
  const skip = opts.skipLowConfidence ?? true;
  const tierOf = (v: number) => tiers.find((t) => v >= t.min);

  const stackables = new Map<string, number>();
  const uniqueBases = new Map<string, number>();
  for (const ov of overviews) {
    for (const it of ov.items) {
      if (skip && it.lowConfidence) continue;
      if (it.baseType) {
        uniqueBases.set(it.baseType, Math.max(uniqueBases.get(it.baseType) ?? 0, it.value));
      } else if (!/\(Level \d+\)$/.test(it.name)) {
        // levelled variants share a base name; they can't be told apart by BaseType alone
        stackables.set(it.name, it.value);
      }
    }
  }

  const blocks: FilterBlock[] = [];
  const quote = (names: string[]) => names.sort().map((n) => `"${n.replace(/"/g, "")}"`).join(" ");
  const group = (m: Map<string, number>) => {
    const by = new Map<string, string[]>();
    for (const [name, v] of m) {
      const t = tierOf(v);
      if (t) by.set(t.id, [...(by.get(t.id) ?? []), name]);
    }
    return by;
  };
  const stack = group(stackables);
  const uniq = group(uniqueBases);
  for (const t of tiers) {
    const names = stack.get(t.id);
    if (names?.length) {
      blocks.push(setStyle({ visibility: "Show", label: `${t.label}: currency and stackables (${names.length})`, leading: [], lines: [{ keyword: "BaseType", args: `== ${quote(names)}` }] }, t.style));
    }
  }
  for (const t of tiers) {
    const names = uniq.get(t.id);
    if (names?.length) {
      blocks.push(setStyle({ visibility: "Show", label: `${t.label}: unique bases (${names.length})`, leading: [], lines: [{ keyword: "Rarity", args: "Unique" }, { keyword: "BaseType", args: `== ${quote(names)}` }] }, t.style));
    }
  }
  if (blocks.length) {
    blocks[0] = { ...blocks[0], leading: [AUTO_START, `Generated ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC from poe.ninja prices`] };
    blocks.push({ visibility: "Show", label: AUTO_END, leading: [], lines: [{ keyword: "BaseType", args: '== "__poe_navigator_end_marker__"' }] });
  }
  return blocks;
}

/**
 * Put auto-tier blocks at the top of a filter (below any personal overrides), replacing any earlier
 * generated section.
 */
export function applyAutoTiers(f: FilterFile, auto: FilterBlock[]): FilterFile {
  const oEnd = f.blocks.findIndex((b) => b.label === OVERRIDE_END);
  if (oEnd === -1) return replaceSection(f, auto, AUTO_START, AUTO_END);
  const head = f.blocks.slice(0, oEnd + 1);
  const tail = replaceSection({ ...f, blocks: f.blocks.slice(oEnd + 1) }, auto, AUTO_START, AUTO_END);
  return { ...tail, blocks: [...head, ...tail.blocks] };
}

// ---- personal override layer ----
// Overrides live apart from the base filter (e.g. a NeverSink download), so a fresh copy of the
// base filter can be re-applied at any time without losing them. They go above everything else.

export const OVERRIDE_START = "POE-NAVIGATOR OVERRIDES START";
export const OVERRIDE_END = "POE-NAVIGATOR OVERRIDES END";

export interface Override {
  /** exact BaseType (item name for currency and stackables) */
  baseType: string;
  action: "hide" | "style";
  style?: BlockStyle;
}

export function buildOverrideBlocks(overrides: Override[]): FilterBlock[] {
  const blocks: FilterBlock[] = [];
  const q = (s: string) => `"${s.replace(/"/g, "")}"`;
  const hides = overrides.filter((o) => o.action === "hide").map((o) => o.baseType);
  if (hides.length) {
    blocks.push({ visibility: "Hide", label: `My hidden items (${hides.length})`, leading: [], lines: [{ keyword: "BaseType", args: `== ${[...hides].sort().map(q).join(" ")}` }] });
  }
  for (const o of overrides.filter((x) => x.action === "style")) {
    blocks.push(setStyle({ visibility: "Show", label: `My style: ${o.baseType}`, leading: [], lines: [{ keyword: "BaseType", args: `== ${q(o.baseType)}` }] }, o.style ?? {}));
  }
  if (!blocks.length) return [];
  blocks[0] = { ...blocks[0], leading: [OVERRIDE_START] };
  blocks.push({ visibility: "Show", label: OVERRIDE_END, leading: [], lines: [{ keyword: "BaseType", args: '== "__poe_navigator_end_marker__"' }] });
  return blocks;
}

/** Remove a generated section (between markers) and put new blocks at the top. */
function replaceSection(f: FilterFile, blocks: FilterBlock[], start: string, end: string): FilterFile {
  const s = f.blocks.findIndex((b) => b.leading.includes(start));
  const e = f.blocks.findIndex((b) => b.label === end);
  let rest = f.blocks;
  if (s !== -1 && e >= s) {
    rest = [...f.blocks.slice(0, s), ...f.blocks.slice(e + 1)];
    const before = f.blocks[s].leading.filter((c) => c !== start && !c.startsWith("Generated "));
    if (rest[s]) rest[s] = { ...rest[s], leading: [...before, ...rest[s].leading] };
  }
  return { ...f, blocks: [...blocks, ...rest] };
}

/** Apply overrides above everything else, replacing an earlier override section. */
export function applyOverrides(f: FilterFile, overrides: Override[]): FilterFile {
  return replaceSection(f, buildOverrideBlocks(overrides), OVERRIDE_START, OVERRIDE_END);
}
