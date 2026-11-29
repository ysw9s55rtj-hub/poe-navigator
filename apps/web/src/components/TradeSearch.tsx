// Opens the official trade site with the item's base and chosen mods already filled in.
// For anything poe.ninja doesn't price: rares, magic items, unidentified uniques, bases.

import { useEffect, useMemo, useState } from "react";
import { currencyValue, formatPrice, summariseListings, tradeMods, tradeQuery, tradeSearchUrl, tradeStatIndex, TRADE_SITE, type ListingSummary, type Overview, type ParsedItem, type TradeMod } from "@poe-nav/core";
import { api } from "../api";
import { desktop } from "../desktop";

let statsPromise: Promise<Map<string, string>> | undefined;
const loadStats = () =>
  (statsPromise ??= api
    .tradeStats()
    .catch(() => desktop?.tradeStats())
    .then((f) => {
      if (!f) statsPromise = undefined; // try again next time
      return tradeStatIndex(f ?? undefined);
    }, () => ((statsPromise = undefined), new Map<string, string>())));

const ago = (t?: number) => {
  if (!t) return "";
  const m = Math.round((Date.now() - t) / 60000);
  return m < 60 ? `${m}m` : m < 48 * 60 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

export function TradeSearch({ parsed, league, compact, overviews = [] }: { parsed: ParsedItem; league: string; compact?: boolean; overviews?: Overview[] }) {
  const [stats, setStats] = useState<Map<string, string>>();
  useEffect(() => { let live = true; void loadStats().then((s) => live && setStats(s)); return () => { live = false; }; }, []);
  const initial = useMemo(() => tradeMods(parsed, stats ?? new Map()), [parsed, stats]);
  const [mods, setMods] = useState<TradeMod[]>(initial);
  useEffect(() => setMods(initial), [initial]);
  const [prices, setPrices] = useState<{ sum?: ListingSummary; id?: string; error?: string; busy?: boolean; stale?: boolean }>({});
  const check = async (ms: TradeMod[]) => {
    if (!desktop) return;
    setPrices({ busy: true });
    const r = await desktop.tradePrices(league, tradeQuery(parsed, ms));
    if ("error" in r && r.error) return setPrices({ error: r.error });
    if (!("listings" in r)) return;
    const listings = r.listings.map((l) => {
      const one = currencyValue(l.currency, overviews);
      return { ...l, value: one === undefined ? undefined : one * l.amount };
    });
    setPrices({ sum: summariseListings(listings, r.total), id: r.id });
  };
  // look the item up as soon as its mods are matched (one search per key press)
  useEffect(() => { if (stats && desktop) void check(initial); }, [initial]);
  useEffect(() => setPrices((p) => (p.sum || p.error ? { ...p, stale: true } : p)), [mods]);
  const url = prices.id && !prices.stale ? `${TRADE_SITE}/trade2/search/poe2/${encodeURIComponent(league)}/${prices.id}` : tradeSearchUrl(parsed, league, mods);
  const unit = overviews.find((o) => o.category === "Currency");
  const known = mods.filter((m) => m.statId);
  const set = (i: number, p: Partial<TradeMod>) => setMods((ms) => ms.map((m, k) => (k === i ? { ...m, ...p } : m)));
  return (
    <div className={`ts ${compact ? "compact" : ""}`}>
      {known.length > 0 && (
        <ul className="ts-mods">
          {mods.map((m, i) => m.statId && (
            <li key={i} className={m.on ? "" : "off"}>
              <label>
                <input type="checkbox" checked={m.on} onChange={(e) => set(i, { on: e.target.checked })} />
                <span>{m.text}{m.kind !== "explicit" && <small> {m.kind}</small>}</span>
              </label>
              {m.min !== undefined && (
                <input type="number" title="At least" value={m.min} onChange={(e) => set(i, { min: e.target.value === "" ? undefined : Number(e.target.value) })} />
              )}
            </li>
          ))}
        </ul>
      )}
      {stats && !known.length && parsed.mods.length > 0 && <div className="muted small">Mods couldn't be matched to trade filters, so the search is by base only.</div>}
      {desktop && (
        <div className="ts-res">
          {prices.busy && <div className="muted small">Checking the trade site…</div>}
          {prices.error && <div className="down small">{prices.error}</div>}
          {prices.sum && (
            <>
              <div className="ts-est">
                {prices.sum.estimate !== undefined ? <><b>{formatPrice(prices.sum.estimate)} {unit?.primary === "divine" || !unit ? "div" : unit.primary}</b> <span className="muted small">asking, from the cheapest listings</span></> : <span className="muted">{prices.sum.total ? "Listed, but in currencies we can't convert" : "Nobody is selling one like this. Untick a mod or two and check again."}</span>}
              </div>
              {prices.sum.listings.length > 0 && (
                <table className="ts-list">
                  <tbody>
                    {prices.sum.listings.slice(0, compact ? 5 : 10).map((l, i) => (
                      <tr key={i}>
                        <td className="num">{formatPrice(l.amount)} {l.currency}</td>
                        <td className="muted">{l.ilvl ? `ilvl ${l.ilvl}` : ""}{l.corrupted ? " · corrupted" : ""}</td>
                        <td className="muted num">{ago(l.indexed)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div className="muted small">{prices.sum.total} listed{prices.stale ? " · mods changed, check again" : ""}</div>
            </>
          )}
        </div>
      )}
      <div className="st-inline">
        {desktop && <button className={prices.stale ? "primary" : ""} disabled={prices.busy} onClick={() => void check(mods)}>{prices.sum || prices.error ? "Check again" : "Check prices"}</button>}
        <a className="ts-go" href={url} target="_blank" rel="noreferrer">{desktop ? "Open on trade site ↗" : "Search on trade site ↗"}</a>
      </div>
    </div>
  );
}
