// Stash-search regex builder for PoE2.
//
// The in-game search box accepts a regex in quotes. Several quoted groups are ANDed; inside a group,
// `|` is OR and a leading `!` negates the whole group. Item text is matched case-insensitively.
//
// Given a universe of mod lines and the mods a player wants (or wants to avoid), we find for each
// chosen mod the shortest substring that matches it and no unchosen mod, then join them.

export interface ModDef {
  id: string;
  /** the mod as it reads in game, with numbers written as # */
  text: string;
  /** optional grouping label for the UI */
  group?: string;
}

export interface RegexRequest {
  universe: ModDef[];
  /** item must have at least one of these */
  want?: string[];
  /** item must have none of these */
  avoid?: string[];
  /** extra raw clauses, ANDed as their own quoted groups (e.g. a numeric threshold) */
  extra?: string[];
  /** text that is always on the item (properties, headers); tokens must not match it */
  noise?: string[];
  /** in-game character limit */
  limit?: number;
}

export interface RegexResult {
  regex: string;
  length: number;
  overLimit: boolean;
  /** chosen mods for which no unique token could be found (falls back to longest literal) */
  ambiguous: string[];
}

const SPECIAL = /[.*+?^${}()|[\]\\]/;
// two-letter tokens tend to hit unrelated item text in game, so use at least three
const MIN_TOKEN = 3;

function normalise(text: string): string {
  return text.toLowerCase().replace(/[+\-]?\d+(\.\d+)?/g, "#");
}

function candidates(text: string, maxLen: number): string[] {
  const s = normalise(text);
  const out = new Set<string>();
  for (let len = MIN_TOKEN; len <= Math.min(maxLen, s.length); len++) {
    for (let i = 0; i + len <= s.length; i++) {
      const sub = s.slice(i, i + len);
      if (sub.includes("#") || SPECIAL.test(sub)) continue;
      if (sub.startsWith(" ") || sub.endsWith(" ")) continue; // leading/trailing spaces are invisible in UI
      out.add(sub);
    }
  }
  // shortest first; among equal length prefer ones without spaces
  return [...out].sort((a, b) => a.length - b.length || Number(a.includes(" ")) - Number(b.includes(" ")));
}

/**
 * Shortest token that appears in `target` and in none of `others`.
 * Matching other chosen mods is fine, so callers pass only the mods that must NOT match.
 */
export function uniqueToken(target: string, others: string[], maxLen = 24): string | undefined {
  const normOthers = others.map(normalise);
  for (const c of candidates(target, maxLen)) {
    if (!normOthers.some((o) => o.includes(c))) return c;
  }
  return undefined;
}

function tokensFor(chosen: ModDef[], universe: ModDef[], noise: string[], ambiguous: string[]): string[] {
  const chosenIds = new Set(chosen.map((m) => m.id));
  const rest = [...universe.filter((m) => !chosenIds.has(m.id)).map((m) => m.text), ...noise];
  const tokens: string[] = [];
  for (const m of chosen) {
    const t = uniqueToken(m.text, rest);
    if (t) tokens.push(t);
    else {
      ambiguous.push(m.id);
      tokens.push(escapeRegex(normalise(m.text).split("#").sort((a, b) => b.length - a.length)[0].trim()));
    }
  }
  // drop tokens already covered by a shorter token in the same group
  return dedupe(tokens);
}

function dedupe(tokens: string[]): string[] {
  const uniq = [...new Set(tokens)].sort((a, b) => a.length - b.length);
  return uniq.filter((t, i) => !uniq.slice(0, i).some((s) => t.includes(s)));
}

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildRegex(req: RegexRequest): RegexResult {
  const limit = req.limit ?? 250;
  const byId = new Map(req.universe.map((m) => [m.id, m]));
  const pick = (ids?: string[]) => (ids ?? []).map((id) => byId.get(id)).filter((m): m is ModDef => !!m);
  const ambiguous: string[] = [];
  const groups: string[] = [];

  const avoid = pick(req.avoid);
  if (avoid.length) groups.push(`"!${tokensFor(avoid, req.universe, req.noise ?? [], ambiguous).join("|")}"`);
  const want = pick(req.want);
  if (want.length) groups.push(`"${tokensFor(want, req.universe, req.noise ?? [], ambiguous).join("|")}"`);
  for (const e of req.extra ?? []) if (e) groups.push(`"${e}"`);

  const regex = groups.join(" ");
  return { regex, length: regex.length, overLimit: regex.length > limit, ambiguous };
}

/**
 * Regex that matches any whole number >= n (n up to 999), for value thresholds like
 * "at least 80% increased Rarity": `${numberAtLeast(80)}% increased rarity`.
 */
export function numberAtLeast(n: number): string {
  n = Math.max(0, Math.floor(n));
  if (n <= 0) return "\\d+";
  if (n > 999) throw new Error("numberAtLeast supports values up to 999");
  const s = String(n);
  const parts: string[] = [];
  const digits = s.length;
  // same digit count, built digit by digit: e.g. 237 -> 23[7-9] | 2[4-9]\d | [3-9]\d\d
  for (let i = digits - 1; i >= 0; i--) {
    const prefix = s.slice(0, i);
    const d = Number(s[i]);
    const lo = i === digits - 1 ? d : d + 1;
    if (lo > 9) continue;
    const cls = lo === 9 ? "9" : `[${lo}-9]`;
    parts.push(prefix + cls + "\\d".repeat(digits - 1 - i));
  }
  // any number with more digits
  parts.push(`[1-9]\\d{${digits},}`);
  return `(${parts.join("|")})`;
}
