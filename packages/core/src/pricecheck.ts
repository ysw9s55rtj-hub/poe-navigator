import type { Overview, PriceItem } from "./economy.ts";
import { matchScannedText } from "./filtermatch.ts";
import type { ParsedItem } from "./itemtext.ts";

export interface PriceMatch {
  item: PriceItem;
  overview: Overview;
  /** how the match was made */
  how: "name+base" | "name+level" | "name" | "base";
}

export interface PriceCheckResult {
  match?: PriceMatch;
  /** other entries with the same name (e.g. a unique on a different base) */
  variants: PriceMatch[];
  /** unit price times stack size, in the primary currency */
  total?: number;
  /** why there's no match, in plain words */
  reason?: string;
  /** a trade-site search is the way to price this item */
  trade?: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").trim();

/** Match a parsed item against loaded overviews (all categories for one league). */
export function priceCheck(parsed: ParsedItem, overviews: Overview[]): PriceCheckResult {
  const all = overviews.flatMap((ov) => ov.items.map((item) => ({ item, overview: ov })));
  const name = norm(parsed.name);
  const base = norm(parsed.baseType);

  if (parsed.rarity === "Rare" || parsed.rarity === "Magic") {
    return { variants: [], trade: true, reason: `${parsed.rarity} items are priced by their mods. Pick the mods that matter and search the trade site.` };
  }

  let match: PriceMatch | undefined;
  let variants: PriceMatch[] = [];

  if (parsed.rarity === "Unique") {
    let same = all.filter((x) => norm(x.item.name) === name);
    if (!same.length && (parsed.unidentified || name === base)) {
      // unidentified uniques only show their base: every unique on that base is a candidate
      const onBase = all.filter((x) => x.item.baseType && norm(x.item.baseType) === base).sort((a, b) => b.item.value - a.item.value);
      if (onBase.length === 1) match = { ...onBase[0], how: "base" };
      variants = onBase.filter((x) => x.item !== match?.item).map((x) => ({ ...x, how: "base" as const }));
      if (!match)
        return {
          variants,
          trade: true,
          reason: variants.length ? `Unidentified: it's one of these ${variants.length} uniques. Identify it for an exact price.` : `No poe.ninja price for a unique ${parsed.baseType}.`,
        };
      same = [];
    }
    const exact = same.find((x) => x.item.baseType && norm(x.item.baseType) === base);
    if (match) { /* found by base */ }
    else if (exact) match = { ...exact, how: "name+base" };
    else if (same.length) match = { ...same.sort((a, b) => (b.item.listings ?? 0) - (a.item.listings ?? 0))[0], how: "name" };
    if (same.length) variants = same.filter((x) => x.item !== match?.item).map((x) => ({ ...x, how: "name" as const }));
  } else {
    // currency, gems, runes, fragments... Levelled items are listed as "Name (Level N)".
    if (parsed.gemLevel !== undefined) {
      const lv = `${name} (level ${parsed.gemLevel})`;
      const hit = all.find((x) => norm(x.item.name) === lv);
      if (hit) match = { ...hit, how: "name+level" };
    }
    if (!match) {
      const hit = all.find((x) => norm(x.item.name) === name);
      if (hit) match = { ...hit, how: "name" };
    }
    if (!match && parsed.gemLevel !== undefined) {
      // nearest listed level of the same item
      const prefix = `${name} (level `;
      const levelled = all
        .filter((x) => norm(x.item.name).startsWith(prefix))
        .map((x) => ({ x, lv: parseInt(norm(x.item.name).slice(prefix.length), 10) }))
        .sort((a, b) => Math.abs(a.lv - parsed.gemLevel!) - Math.abs(b.lv - parsed.gemLevel!));
      variants = levelled.map(({ x }) => ({ ...x, how: "name" as const }));
    }
  }

  if (!match) {
    return {
      variants,
      trade: true,
      reason: variants.length
        ? "No price for this exact version. The closest versions are listed below."
        : `poe.ninja has no price for "${parsed.name}" in this league. Search the trade site instead.`,
    };
  }
  const total = match.item.value * (parsed.stackSize ?? 1);
  return { match, variants, total };
}

// ---- searching the official trade site ----
// The site accepts a search in the page address (?q=…), so we open it in the browser with the
// item's base and mods filled in. No API calls: the person runs the search themselves.

export const TRADE_SITE = "https://www.pathofexile.com";

/** One entry of the trade site's stat list (/api/trade2/data/stats). */
export interface TradeStat {
  id: string;
  text: string;
  type: string;
}

export interface TradeStatsFile {
  result: { id: string; label: string; entries: TradeStat[] }[];
}

export interface TradeMod {
  /** the line as shown on the item */
  text: string;
  kind: string;
  /** trade stat id, when we know it */
  statId?: string;
  /** the number the search asks for at least (a bit below the item's, so near matches show) */
  min?: number;
  /** ticked by default */
  on: boolean;
}

const statKey = (t: string) => t.replace(/\d+(?:\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase();
const LOCAL_CLASSES = /(weapon|sword|axe|mace|bow|crossbow|staff|quarterstaff|wand|sceptre|spear|flail|dagger|claw|talisman|helmet|gloves|boots|body armour|shield|buckler|focus|quiver)/i;

/** Look-up from "+# to maximum life" (and its type) to the trade stat id. */
export function tradeStatIndex(file?: TradeStatsFile): Map<string, string> {
  const m = new Map<string, string>();
  for (const group of file?.result ?? []) {
    for (const e of group.entries) {
      const key = `${group.id}|${statKey(e.text)}`;
      if (!m.has(key)) m.set(key, e.id);
    }
  }
  return m;
}

/** The mods of an item, matched to trade stats, ready to tick for a search. */
export function tradeMods(p: ParsedItem, stats: Map<string, string>): TradeMod[] {
  const local = LOCAL_CLASSES.test(p.itemClass ?? "");
  return p.mods.map((m) => {
    const group = m.kind === "desecrated" || m.kind === "crafted" ? "explicit" : m.kind;
    const base = statKey(m.text);
    const tries = [base, base.replace(/^\+#/, "#"), base.replace(/^-#/, "#")].flatMap((k) => (local ? [`${k} (local)`, k] : [k]));
    let statId: string | undefined;
    for (const k of tries) {
      statId = stats.get(`${group}|${k}`) ?? stats.get(`explicit|${k}`);
      if (statId) break;
    }
    const nums = [...m.text.matchAll(/\d+(?:\.\d+)?/g)].map((x) => Number(x[0]));
    const avg = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : undefined;
    const min = avg === undefined ? undefined : avg >= 10 ? Math.floor(avg * 0.85) : Math.floor(avg * 10) / 10;
    return { text: m.text, kind: m.kind, statId, min, on: !!statId && (m.kind === "explicit" || m.kind === "fractured" || m.kind === "desecrated") };
  });
}

/** Address of a trade-site search for this item, with the ticked mods. */
export function tradeSearchUrl(p: ParsedItem, league: string, mods: TradeMod[] = []): string {
  const q = encodeURIComponent(JSON.stringify(tradeQuery(p, mods)));
  return `${TRADE_SITE}/trade2/search/poe2/${encodeURIComponent(league)}?q=${q}`;
}

/** The search itself, as the trade site takes it (in the page address or as an API request body). */
export function tradeQuery(p: ParsedItem, mods: TradeMod[] = []) {
  const query: Record<string, unknown> = { status: { option: "online" } };
  const unique = p.rarity === "Unique";
  if (unique && !p.unidentified && p.name !== p.baseType) query.name = p.name;
  query.type = p.baseType;
  const filters = mods.filter((m) => m.on && m.statId).map((m) => ({ id: m.statId, ...(m.min !== undefined ? { value: { min: m.min } } : {}) }));
  if (filters.length) query.stats = [{ type: "and", filters }];
  const typeFilters: Record<string, unknown> = {};
  if (unique) typeFilters.rarity = { option: "unique" };
  else if (p.rarity === "Rare" || p.rarity === "Magic" || p.rarity === "Normal") typeFilters.rarity = { option: "nonunique" };
  const misc: Record<string, unknown> = {};
  if (p.corrupted) misc.corrupted = { option: "true" };
  const f: Record<string, unknown> = {};
  if (Object.keys(typeFilters).length) f.type_filters = { filters: typeFilters };
  if (Object.keys(misc).length) f.misc_filters = { filters: misc };
  if (Object.keys(f).length) query.filters = f;
  return { query, sort: { price: "asc" } };
}

export interface TradeListing {
  amount: number;
  currency: string;
  /** the price in the primary currency (Divine Orbs), when the currency is known */
  value?: number;
  ilvl?: number;
  corrupted?: boolean;
  /** when it was listed (ms) */
  indexed?: number;
  account?: string;
}

export interface ListingSummary {
  /** a fair asking price: the median of the cheapest few, ignoring a lone underpriced one */
  estimate?: number;
  low?: number;
  /** how many listings matched in all */
  total: number;
  listings: TradeListing[];
}

/** Turn the cheapest listings of a search into a price estimate. */
export function summariseListings(listings: TradeListing[], total: number): ListingSummary {
  const priced = listings.filter((l) => l.value !== undefined).sort((a, b) => a.value! - b.value!);
  if (!priced.length) return { total, listings };
  // a single listing far below the next is usually a mistake or bait: skip it
  const start = priced.length >= 3 && priced[0].value! < priced[1].value! * 0.5 ? 1 : 0;
  const few = priced.slice(start, start + 5).map((l) => l.value!);
  const estimate = few[Math.floor((few.length - 1) / 2)];
  return { estimate, low: priced[start].value, total, listings };
}

// ---- pricing what's on screen: Ritual favours, rune and other reward windows, vendors ----

export interface ScreenPrice {
  name: string;
  item: PriceItem;
  /** how many times it was read on screen */
  count: number;
  /** items in all, counting stacks read as "20x Chaos Orb" */
  qty: number;
}

/** Price every known item name read off the screen, most valuable first. */
export function priceScreenText(lines: string[], overviews: Overview[]): ScreenPrice[] {
  const byName = new Map<string, PriceItem>();
  for (const ov of overviews) for (const it of ov.items) {
    const k = norm(it.name);
    const had = byName.get(k);
    // the same unique on several bases: keep the most listed one
    if (!had || (it.listings ?? 0) > (had.listings ?? 0)) byName.set(k, it);
  }
  const names = [...new Set([...byName.values()].map((i) => i.name))].filter((n) => !/\(level \d+\)$/i.test(n));
  const out = new Map<string, ScreenPrice>();
  for (const hit of matchScannedText(lines, names)) {
    const item = byName.get(norm(hit.baseType));
    if (!item) continue;
    const had = out.get(item.name);
    const n = hit.stackSize ?? 1;
    if (had) { had.count++; had.qty += n; }
    else out.set(item.name, { name: item.name, item, count: 1, qty: n });
  }
  return [...out.values()].sort((a, b) => b.item.value - a.item.value);
}
