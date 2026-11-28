import type { Overview, PriceItem } from "./economy.ts";

export interface FlipCandidate {
  item: PriceItem;
  /** price in primary currency implied by the item's most-traded pair */
  impliedValue: number;
  /** (implied - listed) / listed, in percent. Positive: the pair market pays more than the primary market. */
  spreadPct: number;
  /** liquidity score, 0..1, from traded volume */
  liquidity: number;
  /** 7-day price change, percent */
  momentum: number;
  /** combined opportunity score; higher is better */
  score: number;
  /** plain-language route */
  route: string;
  /** estimated profit, in primary currency, for flipping `budget` primary */
  profitFor: (budget: number) => number;
}

/**
 * Find currency-flipping opportunities from a single exchange overview.
 *
 * poe.ninja gives each item two prices: its value in the primary currency, and the rate on its most
 * traded pair (e.g. Exalted Orbs). When converting through that pair gives a different value than the
 * primary price, there is a spread to trade: buy on the cheap side, sell on the other.
 * Liquidity (traded volume) weights the score so thin markets don't dominate.
 */
export function findFlips(ov: Overview, opts: { minVolume?: number; minSpreadPct?: number } = {}): FlipCandidate[] {
  const minVolume = opts.minVolume ?? 1;
  const minSpread = opts.minSpreadPct ?? 1;
  const out: FlipCandidate[] = [];
  for (const item of ov.items) {
    if (!item.pair || item.value <= 0) continue;
    const pairRate = ov.rates[item.pair.currency];
    if (pairRate === undefined || item.pair.rate <= 0) continue;
    if ((item.volume ?? 0) < minVolume) continue;
    // item.pair.rate = items per 1 pair-currency => 1 item costs 1/rate pair-currency
    const pricePair = 1 / item.pair.rate;
    const impliedValue = pricePair / pairRate;
    const spreadPct = ((impliedValue - item.value) / item.value) * 100;
    if (Math.abs(spreadPct) < minSpread) continue;
    const liquidity = Math.min(1, Math.log10(1 + (item.volume ?? 0)) / 4); // 10k volume => 1
    const momentum = item.change ?? 0;
    const score = Math.abs(spreadPct) * (0.25 + 0.75 * liquidity);
    const cheapSide = spreadPct > 0 ? ov.primary : item.pair.currency;
    const dearSide = spreadPct > 0 ? item.pair.currency : ov.primary;
    const route = `Buy ${item.name} with ${cheapSide}, sell it for ${dearSide}`;
    const edge = Math.abs(spreadPct) / 100;
    out.push({
      item,
      impliedValue,
      spreadPct,
      liquidity,
      momentum,
      score,
      route,
      // cap the tradeable budget at a tenth of daily volume so the estimate stays realistic
      profitFor: (budget) => Math.min(budget, (item.volume ?? 0) * 0.1) * edge,
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

export interface MarketSignal {
  item: PriceItem;
  /** 7-day change, percent */
  change: number;
  /** max - min of the 7-day change series, in percentage points */
  volatility: number;
  /** percent the current price is below the 7-day high (0 = at the high) */
  offHigh: number;
  /** percent the current price is above the 7-day low */
  offLow: number;
  liquidity: number;
}

/**
 * Price-movement signals from poe.ninja's 7-day sparkline (a series of cumulative % changes).
 * Volatile, liquid items that sit near their weekly low are the usual buy-low/sell-high candidates.
 */
export function marketSignals(ov: Overview, opts: { minVolume?: number } = {}): MarketSignal[] {
  const minVolume = opts.minVolume ?? 1;
  const out: MarketSignal[] = [];
  for (const item of ov.items) {
    const activity = item.volume ?? item.listings ?? 0;
    if (activity < minVolume || item.lowConfidence) continue;
    const series = item.sparkline.filter((v): v is number => v !== null && Number.isFinite(v));
    if (series.length < 2) continue;
    // ninja's series starts at the first non-null point; treat the window's start as 0%
    const pts = [0, ...series];
    const last = pts[pts.length - 1];
    const hi = Math.max(...pts);
    const lo = Math.min(...pts);
    // convert percentage-point distances into % of the current price
    const cur = 1 + last / 100;
    out.push({
      item,
      change: item.change ?? last,
      volatility: hi - lo,
      offHigh: (((1 + hi / 100) - cur) / cur) * 100,
      offLow: ((cur - (1 + lo / 100)) / (1 + lo / 100)) * 100,
      liquidity: Math.min(1, Math.log10(1 + activity) / 4),
    });
  }
  return out;
}
