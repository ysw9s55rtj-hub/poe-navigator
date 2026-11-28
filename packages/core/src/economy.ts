// Economy data model and normalisation of poe.ninja's PoE2 economy API.
// poe.ninja has two PoE2 endpoint families:
//   exchange: /poe2/api/economy/exchange/current/overview?league=..&type=..  (currency-exchange items)
//   stash:    /poe2/api/economy/stash/current/item/overview?league=..&type=.. (uniques, priced from stash listings)
// Both report `primaryValue` in the league's primary currency (Divine Orb) and include `core.rates`
// (how many of each secondary currency one primary buys).

export const NINJA_BASE = "https://poe.ninja";
export const POE_CDN = "https://web.poecdn.com";

export type Source = "exchange" | "stash";

export interface CategoryDef {
  id: string; // poe.ninja type
  label: string;
  group: "Currency" | "Endgame" | "Uniques";
  source: Source;
}

export const CATEGORIES: CategoryDef[] = [
  { id: "Currency", label: "Currency", group: "Currency", source: "exchange" },
  { id: "Essences", label: "Essences", group: "Currency", source: "exchange" },
  { id: "Runes", label: "Runes", group: "Currency", source: "exchange" },
  { id: "SoulCores", label: "Soul Cores", group: "Currency", source: "exchange" },
  { id: "Idols", label: "Idols", group: "Currency", source: "exchange" },
  { id: "UncutGems", label: "Uncut Gems", group: "Currency", source: "exchange" },
  { id: "LineageSupportGems", label: "Lineage Supports", group: "Currency", source: "exchange" },
  { id: "Fragments", label: "Fragments", group: "Endgame", source: "exchange" },
  { id: "Expedition", label: "Expedition", group: "Endgame", source: "exchange" },
  { id: "Verisium", label: "Verisium", group: "Endgame", source: "exchange" },
  { id: "Delirium", label: "Delirium", group: "Endgame", source: "exchange" },
  { id: "Breach", label: "Breach", group: "Endgame", source: "exchange" },
  { id: "Ritual", label: "Ritual", group: "Endgame", source: "exchange" },
  { id: "Abyss", label: "Abyss", group: "Endgame", source: "exchange" },
  { id: "UniqueWeapons", label: "Unique Weapons", group: "Uniques", source: "stash" },
  { id: "UniqueArmours", label: "Unique Armours", group: "Uniques", source: "stash" },
  { id: "UniqueAccessories", label: "Unique Accessories", group: "Uniques", source: "stash" },
  { id: "UniqueFlasks", label: "Unique Flasks", group: "Uniques", source: "stash" },
  { id: "UniqueCharms", label: "Unique Charms", group: "Uniques", source: "stash" },
  { id: "UniqueJewels", label: "Unique Jewels", group: "Uniques", source: "stash" },
  { id: "UniqueRelics", label: "Unique Relics", group: "Uniques", source: "stash" },
  { id: "UniqueTablets", label: "Unique Tablets", group: "Uniques", source: "stash" },
];

export function categoryById(id: string): CategoryDef | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

export function ninjaUrl(cat: CategoryDef, league: string): string {
  const q = `league=${encodeURIComponent(league)}&type=${encodeURIComponent(cat.id)}`;
  return cat.source === "exchange"
    ? `${NINJA_BASE}/poe2/api/economy/exchange/current/overview?${q}`
    : `${NINJA_BASE}/poe2/api/economy/stash/current/item/overview?${q}`;
}

export const LEAGUES_URL = `${NINJA_BASE}/poe2/api/data/index-state`;

export interface League {
  name: string;
  slug: string;
  hardcore: boolean;
  indexed: boolean;
}

export interface PriceItem {
  id: string;
  /** poe.ninja details slug, for history lookups */
  detailsId?: string;
  name: string;
  icon?: string;
  category: string;
  /** price in the primary currency (Divine Orb) */
  value: number;
  /** traded volume, in primary currency, where reported (exchange items) */
  volume?: number;
  /** number of stash listings, where reported (uniques) */
  listings?: number;
  /** percent change over the sparkline window (7 days) */
  change?: number;
  sparkline: (number | null)[];
  /** most traded counter-currency and the rate (items per 1 of that currency) */
  pair?: { currency: string; rate: number };
  baseType?: string;
  mods?: string[];
  lowConfidence: boolean;
}

export interface Overview {
  league: string;
  category: string;
  primary: string;
  /** units of each secondary currency per 1 primary, primary itself = 1 */
  rates: Record<string, number>;
  items: PriceItem[];
  fetchedAt: string;
}

function iconUrl(src?: string): string | undefined {
  if (!src) return undefined;
  return src.startsWith("http") ? src : POE_CDN + src;
}

// Raw shapes (only fields we use).
interface RawCore {
  items?: { id: string; name: string; image?: string }[];
  rates?: Record<string, number>;
  primary?: string;
}
interface RawExchange {
  core?: RawCore;
  items?: { id: string; name: string; image?: string; category?: string; detailsId?: string }[];
  lines?: {
    id: string;
    primaryValue: number;
    volumePrimaryValue?: number;
    maxVolumeCurrency?: string;
    maxVolumeRate?: number;
    sparkline?: { totalChange?: number; data?: (number | null)[] };
  }[];
}
interface RawStash {
  core?: RawCore;
  lines?: {
    id: number | string;
    detailsId?: string;
    name: string;
    baseType?: string;
    icon?: string;
    category?: string;
    primaryValue: number;
    listingCount?: number;
    sparkLine?: { totalChange?: number; data?: (number | null)[] };
    implicitModifiers?: { text: string }[];
    explicitModifiers?: { text: string }[];
  }[];
}

/** Strip poe.ninja's `[Tag|Display]` markup down to the display text. */
export function cleanModText(text: string): string {
  return text.replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2").replace(/\[([^\]]+)\]/g, "$1");
}

const LOW_LISTINGS = 5;
const LOW_VOLUME = 0.5;

export function normalizeExchange(raw: RawExchange, league: string, category: string): Overview {
  const meta = new Map((raw.items ?? []).map((i) => [i.id, i]));
  const rates = { ...(raw.core?.rates ?? {}) };
  const primary = raw.core?.primary ?? "divine";
  rates[primary] = 1;
  const items: PriceItem[] = (raw.lines ?? []).map((l) => {
    const m = meta.get(l.id);
    return {
      id: l.id,
      detailsId: m?.detailsId,
      name: m?.name ?? l.id,
      icon: iconUrl(m?.image),
      category,
      value: l.primaryValue,
      volume: l.volumePrimaryValue,
      change: l.sparkline?.totalChange,
      sparkline: l.sparkline?.data ?? [],
      pair:
        l.maxVolumeCurrency && l.maxVolumeRate
          ? { currency: l.maxVolumeCurrency, rate: l.maxVolumeRate }
          : undefined,
      lowConfidence: (l.volumePrimaryValue ?? 0) < LOW_VOLUME,
    };
  });
  return { league, category, primary, rates, items, fetchedAt: new Date().toISOString() };
}

export function normalizeStash(raw: RawStash, league: string, category: string): Overview {
  const rates = { ...(raw.core?.rates ?? {}) };
  const primary = raw.core?.primary ?? "divine";
  rates[primary] = 1;
  const items: PriceItem[] = (raw.lines ?? []).map((l) => ({
    id: String(l.detailsId ?? l.id),
    name: l.name,
    icon: iconUrl(l.icon),
    category,
    value: l.primaryValue,
    listings: l.listingCount,
    change: l.sparkLine?.totalChange,
    sparkline: l.sparkLine?.data ?? [],
    baseType: l.baseType,
    mods: [...(l.implicitModifiers ?? []), ...(l.explicitModifiers ?? [])].map((m) =>
      cleanModText(m.text),
    ),
    lowConfidence: (l.listingCount ?? 0) < LOW_LISTINGS,
  }));
  return { league, category, primary, rates, items, fetchedAt: new Date().toISOString() };
}

export function normalizeLeagues(raw: {
  economyLeagues?: { name: string; url: string; hardcore: boolean; indexed: boolean }[];
}): League[] {
  return (raw.economyLeagues ?? []).map((l) => ({
    name: l.name,
    slug: l.url,
    hardcore: l.hardcore,
    indexed: l.indexed,
  }));
}

/** Convert a price in the primary currency into another currency using the overview's rates. */
export function convert(valuePrimary: number, to: string, rates: Record<string, number>): number | undefined {
  const r = rates[to];
  return r === undefined ? undefined : valuePrimary * r;
}

/** Human-friendly price formatting. */
export function formatPrice(n: number | undefined): string {
  if (n === undefined || !Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (a >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (a >= 100) return n.toFixed(0);
  if (a >= 10) return n.toFixed(1);
  if (a >= 1) return n.toFixed(2);
  if (a >= 0.01) return n.toFixed(3);
  return n.toPrecision(2);
}

/**
 * Pick a sensible display currency for a price: divines when the item is worth at least ~1 div,
 * otherwise the secondary currency with the largest rate that keeps the number readable.
 */
export function bestUnit(valuePrimary: number, primary: string, rates: Record<string, number>): { currency: string; amount: number } {
  if (valuePrimary >= 1) return { currency: primary, amount: valuePrimary };
  const secondaries = Object.entries(rates)
    .filter(([c]) => c !== primary)
    .sort((a, b) => a[1] - b[1]); // smallest rate first = most valuable secondary
  for (const [c, r] of secondaries) {
    if (valuePrimary * r >= 1) return { currency: c, amount: valuePrimary * r };
  }
  const last = secondaries[secondaries.length - 1];
  return last ? { currency: last[0], amount: valuePrimary * last[1] } : { currency: primary, amount: valuePrimary };
}
