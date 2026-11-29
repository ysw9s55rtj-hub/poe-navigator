// Opens the official trade site with the item's base and chosen mods already filled in.
// For anything poe.ninja doesn't price: rares, magic items, unidentified uniques, bases.

import { useEffect, useMemo, useState } from "react";
import { tradeMods, tradeSearchUrl, tradeStatIndex, type ParsedItem, type TradeMod } from "@poe-nav/core";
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

export function TradeSearch({ parsed, league, compact }: { parsed: ParsedItem; league: string; compact?: boolean }) {
  const [stats, setStats] = useState<Map<string, string>>();
  useEffect(() => { let live = true; void loadStats().then((s) => live && setStats(s)); return () => { live = false; }; }, []);
  const initial = useMemo(() => tradeMods(parsed, stats ?? new Map()), [parsed, stats]);
  const [mods, setMods] = useState<TradeMod[]>(initial);
  useEffect(() => setMods(initial), [initial]);
  const url = tradeSearchUrl(parsed, league, mods);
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
      <a className="ts-go" href={url} target="_blank" rel="noreferrer">Search on trade site ↗</a>
    </div>
  );
}
