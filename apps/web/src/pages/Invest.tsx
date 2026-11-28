import { useEffect, useMemo, useState } from "react";
import { CATEGORIES, formatPrice, investmentMetrics, type InvestmentMetrics, type PricePoint } from "@poe-nav/core";
import { useLeague } from "../hooks";
import { Change, Price, Sparkline } from "../components/Price";

interface HistoryEntry { id: string; name: string; icon?: string; series: PricePoint[] }
interface Row { e: HistoryEntry; m: InvestmentMetrics }

const EXCHANGE = CATEGORIES.filter((c) => c.source === "exchange");
const RATES = { divine: 1, exalted: 0, chaos: 0 };

type Col = "price" | "change" | "var95Week" | "liquidity" | "trendPerDay" | "rsi" | "maxPosition" | "sinceFirstWeek";
const COLS: { key: Col; label: string; tip: string }[] = [
  { key: "price", label: "Price", tip: "Latest daily price" },
  { key: "change", label: "Change", tip: "Change over the window" },
  { key: "var95Week", label: "Risk", tip: "95% one-week value at risk: in 19 weeks out of 20 you'd lose less than this" },
  { key: "liquidity", label: "Liquidity", tip: "Average daily traded volume" },
  { key: "trendPerDay", label: "Trend", tip: "Straight-line trend in % per day. Faded when the fit is weak" },
  { key: "rsi", label: "RSI", tip: "14-day relative strength: under 30 is oversold, over 70 is overbought" },
  { key: "maxPosition", label: "Max buy/day", tip: "About 10% of daily volume: roughly how much you can buy in a day without pushing the price" },
  { key: "sinceFirstWeek", label: "Since week 1", tip: "Change from the league's first week to now" },
];

export function InvestPage() {
  const { league } = useLeague();
  const [category, setCategory] = useState("Currency");
  const [windowDays, setWindowDays] = useState(30);
  const [view, setView] = useState<"all" | "hold">("all");
  const [minVolume, setMinVolume] = useState(1);
  const [sort, setSort] = useState<{ key: Col; dir: 1 | -1 }>({ key: "liquidity", dir: -1 });
  const [data, setData] = useState<HistoryEntry[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [rates, setRates] = useState(RATES);

  useEffect(() => {
    if (!league) return;
    let live = true;
    setLoading(true);
    setError(undefined);
    fetch(`/api/history/${encodeURIComponent(league)}/${category}`)
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json()).error))))
      .then((d) => live && (setData(d), setLoading(false)), (e) => live && (setError(String(e.message ?? e)), setLoading(false)));
    fetch(`/api/economy/${encodeURIComponent(league)}/Currency`).then((r) => r.json()).then((o) => live && o.rates && setRates(o.rates)).catch(() => {});
    return () => { live = false; };
  }, [league, category]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const e of data) {
      const m = investmentMetrics(e.series, windowDays);
      if (m && m.avgVolume >= minVolume) out.push({ e, m });
    }
    if (view === "hold") {
      return out
        .filter((r) => r.m.sinceFirstWeek !== undefined && r.m.sinceFirstWeek > 0)
        .sort((a, b) => (b.m.sinceFirstWeek ?? 0) - (a.m.sinceFirstWeek ?? 0))
        .slice(0, 50);
    }
    const v = (r: Row) => (r.m[sort.key] ?? -Infinity) as number;
    return out.sort((a, b) => (v(a) - v(b)) * sort.dir);
  }, [data, windowDays, minVolume, sort, view]);

  const head = (c: (typeof COLS)[number]) => (
    <th key={c.key} className="num sortable" title={c.tip} onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? (-s.dir as 1 | -1) : -1 }))}>
      {c.label}{sort.key === c.key && view === "all" ? (sort.dir === -1 ? " ▾" : " ▴") : ""}
    </th>
  );

  return (
    <div className="page single">
      <section className="content">
        <p className="intro">
          Daily prices for the league so far, scored like a stock screener. <b>Risk</b> is how much you could lose in a
          bad week, <b>liquidity</b> is how easily it sells, and <b>max buy/day</b> is how much you can buy before your
          own buying moves the price. Hover a column header for details.
        </p>
        <div className="toolbar">
          <div className="seg">
            <button className={view === "all" ? "active" : ""} onClick={() => setView("all")}>Screener</button>
            <button className={view === "hold" ? "active" : ""} onClick={() => setView("hold")}>Hold list (top 50)</button>
          </div>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXCHANGE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <select value={windowDays} onChange={(e) => setWindowDays(+e.target.value)}>
            <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
          </select>
          <label>Min daily volume <input type="number" min={0} step="0.5" value={minVolume} onChange={(e) => setMinVolume(+e.target.value)} /> div</label>
        </div>
        {view === "hold" && (
          <p className="muted small">
            Items that have gained the most since the league's first week. Early drops of these usually sell for more
            later, so think twice before selling them right away.
          </p>
        )}
        {error && <div className="banner error">{error}</div>}
        {loading && <div className="muted pad">Loading daily history… the first load of a category takes a few seconds.</div>}
        {!loading && (
          <table className="prices">
            <thead>
              <tr>
                <th>Item</th>
                <th>{windowDays} days</th>
                {COLS.map(head)}
                <th>Signal</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ e, m }) => (
                <tr key={e.id}>
                  <td className="item">{e.icon && <img src={e.icon} alt="" loading="lazy" />}<span>{e.name}</span></td>
                  <td><Sparkline data={e.series.slice(-windowDays).map((p) => p.value)} width={90} /></td>
                  <td className="num"><Price value={m.price} primary="divine" rates={rates} /></td>
                  <td className="num"><Change pct={m.change} /></td>
                  <td className={`num ${m.var95Week > 30 ? "down" : m.var95Week < 10 ? "up" : ""}`}>{m.var95Week.toFixed(0)}%</td>
                  <td className="num"><meter min={0} max={1} value={m.liquidity} title={`${formatPrice(m.avgVolume)} div/day`} /></td>
                  <td className="num" style={{ opacity: 0.35 + 0.65 * m.trendFit }} title={`fit ${m.trendFit.toFixed(2)}`}>{m.trendPerDay > 0 ? "+" : ""}{m.trendPerDay.toFixed(2)}%/d</td>
                  <td className={`num ${m.rsi < 30 ? "up" : m.rsi > 70 ? "down" : ""}`}>{m.rsi.toFixed(0)}</td>
                  <td className="num">{formatPrice(m.maxPosition)} div</td>
                  <td className="num"><Change pct={m.sinceFirstWeek} /></td>
                  <td><span className={`sig sig-${m.signal.toLowerCase()}`}>{m.signal}</span></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={11} className="muted pad">Nothing matches. Try lowering the minimum volume.</td></tr>}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
