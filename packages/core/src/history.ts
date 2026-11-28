// Daily price history (poe.ninja exchange "details") and investment metrics.
//
// Details endpoint: /poe2/api/economy/exchange/current/details?league=..&type=..&id=<detailsId>
// returns, per trading pair, `rate` = units of the pair currency paid for ONE item, with daily history.

import { NINJA_BASE } from "./economy.ts";
import type { CategoryDef } from "./economy.ts";

export function ninjaDetailsUrl(cat: CategoryDef, league: string, detailsId: string): string {
  return `${NINJA_BASE}/poe2/api/economy/exchange/current/details?league=${encodeURIComponent(league)}&type=${encodeURIComponent(cat.id)}&id=${encodeURIComponent(detailsId)}`;
}

export interface RawDetails {
  item?: { id: string; name: string; image?: string; detailsId?: string };
  pairs?: { id: string; rate: number; volumePrimaryValue?: number; history?: { timestamp: string; rate: number; volumePrimaryValue?: number }[] }[];
}

export interface PricePoint {
  /** ISO date (YYYY-MM-DD) */
  date: string;
  /** price in Divine Orbs */
  value: number;
  /** traded volume that day, in Divine Orbs, summed over pairs */
  volume: number;
}

const day = (ts: string) => ts.slice(0, 10);

/**
 * Units of each currency per 1 Divine Orb, by date, from the Divine Orb's own details.
 * Used to convert pairs quoted in Exalted or Chaos Orbs back into divines.
 */
export function divineRates(divineDetails: RawDetails): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  for (const p of divineDetails.pairs ?? []) {
    for (const h of p.history ?? []) {
      const d = day(h.timestamp);
      const r = out.get(d) ?? { divine: 1 };
      r[p.id] = h.rate;
      out.set(d, r);
    }
  }
  return out;
}

/**
 * Daily value in divines. Each day uses the most traded pair that day, converted through that day's
 * divine rate, so thin pairs don't add noise.
 */
export function toDivineSeries(details: RawDetails, rates: Map<string, Record<string, number>>, itemId?: string): PricePoint[] {
  if (itemId === "divine") {
    // the divine itself is always worth 1; keep its volume
    const vols = new Map<string, number>();
    for (const p of details.pairs ?? []) for (const h of p.history ?? []) vols.set(day(h.timestamp), (vols.get(day(h.timestamp)) ?? 0) + (h.volumePrimaryValue ?? 0));
    return [...vols].map(([date, volume]) => ({ date, value: 1, volume })).sort((a, b) => a.date.localeCompare(b.date));
  }
  const byDay = new Map<string, { best?: { value: number; vol: number }; volume: number }>();
  for (const p of details.pairs ?? []) {
    for (const h of p.history ?? []) {
      const d = day(h.timestamp);
      const r = rates.get(d)?.[p.id] ?? (p.id === "divine" ? 1 : undefined);
      if (!r || !h.rate) continue;
      const value = h.rate / r;
      const vol = h.volumePrimaryValue ?? 0;
      const e = byDay.get(d) ?? { volume: 0 };
      e.volume += vol;
      if (!e.best || vol > e.best.vol) e.best = { value, vol };
      byDay.set(d, e);
    }
  }
  return [...byDay]
    .filter(([, e]) => e.best && Number.isFinite(e.best.value) && e.best.value > 0)
    .map(([date, e]) => ({ date, value: e.best!.value, volume: e.volume }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface InvestmentMetrics {
  /** value now, divines */
  price: number;
  /** % change over the window */
  change: number;
  /** daily volatility of log returns, % */
  volatility: number;
  /** 95% one-week value at risk: the loss you'd exceed only 1 week in 20, % */
  var95Week: number;
  /** average daily traded volume, divines */
  avgVolume: number;
  /** 0..1, from average volume */
  liquidity: number;
  /** linear trend over the window, % per day */
  trendPerDay: number;
  /** how well a straight line fits the trend (R², 0..1) */
  trendFit: number;
  /** 14-day relative strength index, 0..100 */
  rsi: number;
  /** % above the window's low / below its high */
  offLow: number;
  offHigh: number;
  /** % change from the first week of the series to now (whole history, not just the window) */
  sinceFirstWeek?: number;
  /** a rough amount you could buy in a day without moving the price (10% of daily volume), divines */
  maxPosition: number;
  /** short label */
  signal: "Oversold" | "Overbought" | "Uptrend" | "Downtrend" | "Sideways";
  points: number;
}

export function rsi(values: number[], period = 14): number {
  if (values.length < 2) return 50;
  const v = values.slice(-(period + 1));
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  if (gain + loss === 0) return 50;
  return (100 * gain) / (gain + loss);
}

export function investmentMetrics(series: PricePoint[], windowDays = 30): InvestmentMetrics | undefined {
  const w = series.slice(-windowDays);
  if (w.length < 5) return undefined;
  const vals = w.map((p) => p.value);
  const rets: number[] = [];
  for (let i = 1; i < vals.length; i++) rets.push(Math.log(vals[i] / vals[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));

  // least squares on log price vs day index
  const n = vals.length;
  const xs = vals.map((_, i) => i);
  const ys = vals.map((v) => Math.log(v));
  const mx = (n - 1) / 2;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  const fit = sxx && syy ? (sxy * sxy) / (sxx * syy) : 0;

  const price = vals[n - 1];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const avgVolume = w.reduce((a, p) => a + p.volume, 0) / n;
  const r = rsi(vals);
  const trendPerDay = (Math.exp(slope) - 1) * 100;
  const signal: InvestmentMetrics["signal"] =
    r < 30 ? "Oversold" : r > 70 ? "Overbought" : fit > 0.5 && trendPerDay > 0.3 ? "Uptrend" : fit > 0.5 && trendPerDay < -0.3 ? "Downtrend" : "Sideways";

  const firstWeek = series.slice(0, 7).map((p) => p.value);
  const fw = firstWeek.length ? firstWeek.reduce((a, b) => a + b, 0) / firstWeek.length : undefined;

  return {
    price,
    change: (price / vals[0] - 1) * 100,
    volatility: sd * 100,
    var95Week: (1 - Math.exp(-1.645 * sd * Math.sqrt(7))) * 100,
    avgVolume,
    liquidity: Math.min(1, Math.log10(1 + avgVolume) / 3),
    trendPerDay,
    trendFit: fit,
    rsi: r,
    offLow: (price / lo - 1) * 100,
    offHigh: (1 - price / hi) * 100,
    sinceFirstWeek: fw && series.length >= 21 ? (price / fw - 1) * 100 : undefined,
    maxPosition: avgVolume * 0.1,
    signal,
    points: n,
  };
}
