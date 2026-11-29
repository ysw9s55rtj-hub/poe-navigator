// Stash value: a list of what you own, from three places (items you've listed on the trade site,
// items you copied in game, currency you typed in), valued with live poe.ninja prices.
// Also the pieces needed to read your listed items from the official PoE2 trade site.

import type { Overview, PriceItem } from "./economy.ts";
import type { ParsedItem } from "./itemtext.ts";
import { priceCheck } from "./pricecheck.ts";

export type StashSource = "trade" | "copy" | "manual" | "screen";

export interface StashEntry {
  /** stable id: trade item id, or a generated one */
  id: string;
  source: StashSource;
  /** display name, e.g. "Headhunter" or "Divine Orb" */
  name: string;
  baseType?: string;
  rarity?: string;
  stackSize: number;
  /** stash tab name where known (trade listings carry it) */
  tab?: string;
  /** your asking price on the trade site */
  listed?: { amount: number; currency: string };
  /** item level / gem level, for display */
  ilvl?: number;
  icon?: string;
  addedAt: number;
}

export interface ValuedEntry {
  entry: StashEntry;
  /** value of the whole stack in Divine Orbs; undefined when we can't price it */
  value?: number;
  /** where the value came from */
  basis: "market" | "listing" | "none";
  /** the poe.ninja market value, when known, even if the listing price is used */
  market?: number;
}

export type ValueMode = "market" | "listing";

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").trim();

/** Every priced item across all categories, by lower-cased name. */
export function priceIndex(overviews: Overview[]): Map<string, PriceItem> {
  const m = new Map<string, PriceItem>();
  for (const ov of overviews) for (const it of ov.items) if (!m.has(norm(it.name))) m.set(norm(it.name), it);
  return m;
}

/** Trade-site currency code ("exalted", "divine", "chaos", …) → value of one in Divine Orbs. */
export function currencyValue(code: string, overviews: Overview[]): number | undefined {
  const cur = overviews.find((o) => o.category.toLowerCase() === "currency");
  if (code === (cur?.primary ?? "divine")) return 1;
  const byId = overviews.flatMap((o) => o.items).find((i) => i.id === code);
  if (byId) return byId.value;
  const rate = cur?.rates[code];
  return rate ? 1 / rate : undefined;
}

function marketValue(e: StashEntry, overviews: Overview[], index: Map<string, PriceItem>): number | undefined {
  if (e.rarity === "Unique") {
    const parsed = { name: e.name, baseType: e.baseType ?? e.name, rarity: "Unique", stackSize: 1 } as ParsedItem;
    const r = priceCheck(parsed, overviews);
    return r.total;
  }
  if (e.rarity === "Rare" || e.rarity === "Magic" || e.rarity === "Normal") return undefined;
  const hit = index.get(norm(e.name));
  return hit ? hit.value * e.stackSize : undefined;
}

/**
 * Value every entry. "market" uses poe.ninja wherever it has a price and falls back to your
 * listing price (rares, for example); "listing" prefers your asking price.
 */
export function valueStash(entries: StashEntry[], overviews: Overview[], mode: ValueMode = "market"): ValuedEntry[] {
  const index = priceIndex(overviews);
  return entries.map((entry) => {
    const market = marketValue(entry, overviews, index);
    const unit = entry.listed ? currencyValue(entry.listed.currency, overviews) : undefined;
    // a listing price is for the whole stack on the trade site
    const listing = entry.listed && unit !== undefined ? entry.listed.amount * unit : undefined;
    if (mode === "listing" && listing !== undefined) return { entry, value: listing, basis: "listing", market };
    if (market !== undefined) return { entry, value: market, basis: "market", market };
    if (listing !== undefined) return { entry, value: listing, basis: "listing", market };
    return { entry, basis: "none" };
  });
}

export interface StashSummary {
  total: number;
  priced: number;
  unpriced: number;
  bySource: Record<StashSource, number>;
  byTab: { tab: string; value: number; count: number }[];
}

export function summariseStash(valued: ValuedEntry[]): StashSummary {
  const bySource: Record<StashSource, number> = { trade: 0, copy: 0, manual: 0, screen: 0 };
  const tabs = new Map<string, { value: number; count: number }>();
  let total = 0;
  let priced = 0;
  for (const v of valued) {
    if (v.value === undefined) continue;
    priced++;
    total += v.value;
    bySource[v.entry.source] += v.value;
    const t = v.entry.tab ?? (v.entry.source === "trade" ? "Listed" : v.entry.source === "manual" ? "Typed in" : v.entry.source === "screen" ? "Scanned" : "Copied");
    const cur = tabs.get(t) ?? { value: 0, count: 0 };
    cur.value += v.value;
    cur.count++;
    tabs.set(t, cur);
  }
  return {
    total,
    priced,
    unpriced: valued.length - priced,
    bySource,
    byTab: [...tabs].map(([tab, x]) => ({ tab, ...x })).sort((a, b) => b.value - a.value),
  };
}

/** Add an entry, merging stackables of the same name and source into one stack. */
export function addEntry(list: StashEntry[], e: StashEntry): StashEntry[] {
  const stackable = !e.rarity || e.rarity === "Currency" || e.rarity === "Gem";
  if (stackable && e.source !== "trade") {
    const same = list.find((x) => x.source === e.source && norm(x.name) === norm(e.name) && x.tab === e.tab && !x.listed);
    if (same) return list.map((x) => (x === same ? { ...x, stackSize: x.stackSize + e.stackSize } : x));
  }
  return [...list.filter((x) => x.id !== e.id), e];
}

let counter = 0;
const newId = (p: string) => `${p}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/** A copied item (Ctrl+C text, already parsed) as a stash entry. */
export function entryFromParsed(p: ParsedItem, source: StashSource = "copy"): StashEntry {
  const rarity = p.rarity === "Currency" || p.rarity === "Gem" ? p.rarity : p.rarity;
  return {
    id: newId(source),
    source,
    name: p.rarity === "Gem" && p.gemLevel ? `${p.name} (Level ${p.gemLevel})` : p.name,
    baseType: p.baseType,
    rarity,
    stackSize: p.stackSize ?? 1,
    ilvl: p.itemLevel,
    addedAt: Date.now(),
  };
}

/** "Divine Orb 12", "12 divine", "12x Chaos Orb" → name + count, matched against known names. */
export function parseQuickAdd(text: string, names: string[]): { name: string; count: number } | undefined {
  const t = text.trim();
  const m = /^(\d+)\s*x?\s+(.+)$/i.exec(t) ?? /^(.+?)\s+x?\s*(\d+)$/i.exec(t);
  let count = 1;
  let q = t;
  if (m) {
    const [a, b] = /^\d/.test(m[1]) ? [m[1], m[2]] : [m[2], m[1]];
    count = Number(a);
    q = b;
  }
  const nq = norm(q);
  if (!nq) return undefined;
  const exact = names.find((n) => norm(n) === nq);
  const starts = names.filter((n) => norm(n).startsWith(nq) || norm(n).split(/\s+/).some((w) => w.startsWith(nq)));
  const contains = names.filter((n) => norm(n).includes(nq));
  const name = exact ?? starts.sort((a, b) => a.length - b.length)[0] ?? contains.sort((a, b) => a.length - b.length)[0];
  return name ? { name, count } : undefined;
}

// ---- history ----

export interface StashSnapshot {
  at: number;
  total: number;
  league: string;
}

/** Keep one snapshot per hour (the latest), and at most `max`. */
export function addSnapshot(list: StashSnapshot[], s: StashSnapshot, max = 500): StashSnapshot[] {
  const hour = (t: number) => Math.floor(t / 3_600_000);
  const rest = list.filter((x) => !(x.league === s.league && hour(x.at) === hour(s.at)));
  return [...rest, s].sort((a, b) => a.at - b.at).slice(-max);
}

// ---- official trade site (PoE2) ----

export const TRADE_BASE = "https://www.pathofexile.com";

/** Search body for every item an account has listed in a league. */
export function accountSearch(account: string) {
  return {
    query: {
      status: { option: "any" },
      filters: { trade_filters: { filters: { account: { input: account } } } },
    },
    sort: { indexed: "desc" },
  };
}

export const searchUrl = (league: string) => `${TRADE_BASE}/api/trade2/search/poe2/${encodeURIComponent(league)}`;
export const fetchUrl = (ids: string[], queryId: string) => `${TRADE_BASE}/api/trade2/fetch/${ids.join(",")}?query=${encodeURIComponent(queryId)}&realm=poe2`;

interface RawTradeResult {
  id: string;
  listing?: { price?: { amount: number; currency: string }; stash?: { name?: string }; indexed?: string };
  item?: {
    name?: string;
    typeLine?: string;
    baseType?: string;
    rarity?: string;
    frameType?: number;
    stackSize?: number;
    ilvl?: number;
    icon?: string;
  };
}

const FRAME_RARITY = ["Normal", "Magic", "Rare", "Unique", "Gem", "Currency"];

/** Entries from a trade fetch response. */
export function entriesFromTrade(raw: { result?: (RawTradeResult | null)[] }): StashEntry[] {
  const out: StashEntry[] = [];
  for (const r of raw.result ?? []) {
    if (!r?.item) continue;
    const it = r.item;
    const rarity = it.rarity ?? (it.frameType !== undefined ? FRAME_RARITY[it.frameType] : undefined);
    const name = it.name || it.typeLine || it.baseType || "Unknown item";
    out.push({
      id: r.id,
      source: "trade",
      name,
      baseType: it.baseType ?? it.typeLine,
      rarity,
      stackSize: it.stackSize ?? 1,
      tab: r.listing?.stash?.name,
      listed: r.listing?.price ? { amount: r.listing.price.amount, currency: r.listing.price.currency } : undefined,
      ilvl: it.ilvl,
      icon: it.icon,
      addedAt: r.listing?.indexed ? Date.parse(r.listing.indexed) : Date.now(),
    });
  }
  return out;
}

/**
 * How long to wait before the next request, from the trade site's rate-limit headers, e.g.
 *   x-rate-limit-ip: 8:10:60,15:60:120     (max hits : period s : penalty s)
 *   x-rate-limit-ip-state: 3:10:0,5:60:0   (current hits : period s : active penalty s)
 * Keeps one hit of headroom in every window. Returns milliseconds.
 */
export function rateLimitWait(headers: Record<string, string | undefined>, minMs = 2500): number {
  let wait = minMs;
  for (const [k, v] of Object.entries(headers)) {
    const key = k.toLowerCase();
    if (!key.startsWith("x-rate-limit-") || key.endsWith("-state") || key === "x-rate-limit-policy" || key === "x-rate-limit-rules" || !v) continue;
    const state = headers[`${k}-state`] ?? headers[`${key}-state`];
    if (!state) continue;
    const rules = v.split(",").map((s) => s.split(":").map(Number));
    const states = state.split(",").map((s) => s.split(":").map(Number));
    rules.forEach(([max, period], i) => {
      const [hits, , penalty] = states[i] ?? [0, 0, 0];
      if (penalty > 0) wait = Math.max(wait, penalty * 1000);
      else if (hits >= max - 1) wait = Math.max(wait, period * 1000);
      else wait = Math.max(wait, Math.ceil((period * 1000) / Math.max(1, max - 1)));
    });
  }
  return wait;
}

/** The project page: explains what the app sends to the trade site and why. */
export const PROJECT_URL = "https://github.com/ysw9s55rtj-hub/poe-navigator";

/** The User-Agent GGG asks tools to send: app name, version and where to find out about it. */
export function tradeUserAgent(version: string, contact = ""): string {
  const extra = contact.trim() ? `; contact: ${contact.trim()}` : "";
  return `poe-navigator/${version} (+${PROJECT_URL}${extra})`;
}
