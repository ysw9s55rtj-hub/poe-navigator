import type { Overview, PriceItem } from "./economy.ts";
import type { ParsedItem } from "./itemtext.ts";

export interface PriceMatch {
  item: PriceItem;
  overview: Overview;
  /** how the match was made */
  how: "name+base" | "name+level" | "name";
}

export interface PriceCheckResult {
  match?: PriceMatch;
  /** other entries with the same name (e.g. a unique on a different base) */
  variants: PriceMatch[];
  /** unit price times stack size, in the primary currency */
  total?: number;
  /** why there's no match, in plain words */
  reason?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").trim();

/** Match a parsed item against loaded overviews (all categories for one league). */
export function priceCheck(parsed: ParsedItem, overviews: Overview[]): PriceCheckResult {
  const all = overviews.flatMap((ov) => ov.items.map((item) => ({ item, overview: ov })));
  const name = norm(parsed.name);
  const base = norm(parsed.baseType);

  if (parsed.rarity === "Rare" || parsed.rarity === "Magic") {
    return {
      variants: [],
      reason: `${parsed.rarity} items are priced by their mods, so they need a live trade search. That comes with the official trade API.`,
    };
  }

  let match: PriceMatch | undefined;
  let variants: PriceMatch[] = [];

  if (parsed.rarity === "Unique") {
    const same = all.filter((x) => norm(x.item.name) === name);
    const exact = same.find((x) => x.item.baseType && norm(x.item.baseType) === base);
    if (exact) match = { ...exact, how: "name+base" };
    else if (same.length) match = { ...same.sort((a, b) => (b.item.listings ?? 0) - (a.item.listings ?? 0))[0], how: "name" };
    variants = same.filter((x) => x.item !== match?.item).map((x) => ({ ...x, how: "name" as const }));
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
      reason: variants.length
        ? "No price for this exact version. The closest versions are listed below."
        : `No poe.ninja price for "${parsed.name}" in this league.`,
    };
  }
  const total = match.item.value * (parsed.stackSize ?? 1);
  return { match, variants, total };
}
