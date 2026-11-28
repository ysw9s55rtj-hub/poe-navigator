import { useEffect, useMemo, useState } from "react";
import {
  CATEGORIES, formatPrice, investmentMetrics, profitScenario, scoreInvestment,
  type InvestmentMetrics, type InvestmentScore, type PricePoint,
} from "@poe-nav/core";
import { useLeague } from "../hooks";
import { Change, Price, Sparkline } from "../components/Price";

interface HistoryEntry { id: string; name: string; icon?: string; series: PricePoint[] }
interface Row { e: HistoryEntry; m: InvestmentMetrics; s: InvestmentScore }

const EXCHANGE = CATEGORIES.filter((c) => c.source === "exchange");

type Preset = "best" | "rising" | "liquid" | "lowrisk" | "hold";
const PRESETS: Record<Preset, { label: string; sort: (a: Row, b: Row) => number; keep?: (r: Row) => boolean }> = {
  best: { label: "Best opportunities", sort: (a, b) => b.s.score - a.s.score },
  rising: { label: "Rising", sort: (a, b) => (b.s.change7d ?? 0) - (a.s.change7d ?? 0), keep: (r) => (r.s.change7d ?? 0) > 0 },
  liquid: { label: "Most liquid", sort: (a, b) => b.m.avgVolume - a.m.avgVolume },
  lowrisk: { label: "Low risk", sort: (a, b) => a.s.risk - b.s.risk || b.s.liquidity - a.s.liquidity, keep: (r) => r.s.liquidity >= 30 },
  hold: { label: "Hold list (top 50)", sort: (a, b) => (b.m.sinceFirstWeek ?? 0) - (a.m.sinceFirstWeek ?? 0), keep: (r) => (r.m.sinceFirstWeek ?? 0) > 0 },
};

function Chart({ series, width = 420, height = 150 }: { series: PricePoint[]; width?: number; height?: number }) {
  if (series.length < 2) return null;
  const vals = series.map((p) => p.value);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || hi || 1;
  const x = (i: number) => 30 + (i / (series.length - 1)) * (width - 40);
  const y = (v: number) => 8 + (1 - (v - lo) / span) * (height - 30);
  const d = series.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const up = vals[vals.length - 1] >= vals[0];
  const maxVol = Math.max(...series.map((p) => p.volume)) || 1;
  return (
    <svg width="100%" viewBox={`0 0 ${width} ${height}`} className="chart">
      {series.map((p, i) => (
        <rect key={i} x={x(i) - 2} width={4} y={height - 20 - (p.volume / maxVol) * 24} height={(p.volume / maxVol) * 24} fill="var(--line)" />
      ))}
      <path d={d} fill="none" stroke={up ? "var(--up)" : "var(--down)"} strokeWidth={1.8} />
      <text x={2} y={14} className="axis">{formatPrice(hi)}</text>
      <text x={2} y={height - 22} className="axis">{formatPrice(lo)}</text>
      <text x={30} y={height - 4} className="axis">{series[0].date.slice(5)}</text>
      <text x={width - 44} y={height - 4} className="axis">{series[series.length - 1].date.slice(5)}</text>
    </svg>
  );
}

function Tile({ label, value, good }: { label: string; value: number; good: boolean }) {
  return (
    <div className={`tile-score ${good ? "good" : value >= 40 ? "mid" : "bad"}`}>
      <span>{label}</span>
      <b>{value}<small>/100</small></b>
    </div>
  );
}

function Detail({ row, windowDays, rates }: { row: Row; windowDays: number; rates: Record<string, number> }) {
  const { e, m, s } = row;
  const [qty, setQty] = useState(5);
  const [buy, setBuy] = useState(() => +m.price.toPrecision(3));
  const [rise, setRise] = useState(10);
  useEffect(() => setBuy(+m.price.toPrecision(3)), [e.id]);
  const p = profitScenario(qty, buy, rise, m);
  return (
    <aside className="inv-detail card">
      <div className="inv-title">
        {e.icon && <img src={e.icon} alt="" width={32} height={32} />}
        <div>
          <b>{e.name}</b>
          <div className="muted small"><Price value={m.price} primary="divine" rates={rates} /> · {formatPrice(m.avgVolume)} div traded a day</div>
        </div>
      </div>
      <div className={`verdict v-${s.verdict.replace(/\s/g, "").toLowerCase()}`}>
        <span>{s.verdict}</span>
        <b>{s.score}<small>/100</small></b>
      </div>
      <h4>Price, last {windowDays} days (div)</h4>
      <Chart series={e.series.slice(-windowDays)} />
      <div className="tiles">
        <Tile label="Liquidity" value={s.liquidity} good={s.liquidity >= 60} />
        <Tile label="Risk" value={s.risk} good={s.risk <= 20} />
        <Tile label="Confidence" value={s.confidence} good={s.confidence >= 60} />
        <Tile label="Strength" value={s.strength} good={s.strength >= 40 && s.strength <= 60} />
      </div>
      <h4>Why</h4>
      <ul className="why">{s.why.map((w, i) => <li key={i}>{w}</li>)}</ul>
      <details className="muted small">
        <summary>How the scores work</summary>
        Liquidity = average daily volume on a log scale. Risk = 2 × the one-week 95% value at risk. Confidence = how
        well a straight line fits the trend (R²). Strength = 14-day RSI, where 50 is neutral. Score = 35% liquidity +
        25% (100 − risk) + 20% momentum + 20% confidence.
      </details>
      <h4>Profit calculator</h4>
      <div className="calc">
        <label>Quantity <input type="number" min={0} value={qty} onChange={(ev) => setQty(+ev.target.value)} /></label>
        <label>Buy at (div) <input type="number" min={0} step="0.001" value={buy} onChange={(ev) => setBuy(+ev.target.value)} /></label>
        <label>Expected rise % <input type="number" value={rise} onChange={(ev) => setRise(+ev.target.value)} /></label>
      </div>
      <div className="calc-out">
        <div>Cost <b>{formatPrice(p.cost)} div</b></div>
        <div>Profit <b className={p.profit >= 0 ? "up" : "down"}>{formatPrice(p.profit)} div</b></div>
        {p.daysAtTrend !== undefined && Number.isFinite(p.daysAtTrend) && <div>At the current trend <b>~{Math.ceil(p.daysAtTrend)} days</b></div>}
        {p.badWeekLoss !== undefined && <div>Bad-week loss <b className="down">−{formatPrice(p.badWeekLoss)} div</b></div>}
      </div>
      {p.tooBig && <div className="banner warn">That's more than about {formatPrice(m.maxPosition)} div a day can absorb, so buying it all at once will push the price up.</div>}
    </aside>
  );
}

export function InvestPage() {
  const { league } = useLeague();
  const [category, setCategory] = useState("Currency");
  const [windowDays, setWindowDays] = useState(30);
  const [preset, setPreset] = useState<Preset>("best");
  const [q, setQ] = useState("");
  const [minVolume, setMinVolume] = useState(1);
  const [minValue, setMinValue] = useState(0);
  const [maxRisk, setMaxRisk] = useState(100);
  const [data, setData] = useState<HistoryEntry[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [rates, setRates] = useState<Record<string, number>>({ divine: 1 });
  const [sel, setSel] = useState<string>();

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
    const ql = q.trim().toLowerCase();
    const out: Row[] = [];
    for (const e of data) {
      if (e.id === "divine") continue; // the unit of account can't gain against itself
      if (ql && !e.name.toLowerCase().includes(ql)) continue;
      const m = investmentMetrics(e.series, windowDays);
      if (!m || m.avgVolume < minVolume || m.price < minValue) continue;
      const s = scoreInvestment(m, e.series);
      if (s.risk > maxRisk) continue;
      out.push({ e, m, s });
    }
    const p = PRESETS[preset];
    return out.filter((r) => !p.keep || p.keep(r)).sort(p.sort).slice(0, preset === "hold" ? 50 : undefined);
  }, [data, windowDays, minVolume, minValue, maxRisk, q, preset]);

  const selected = rows.find((r) => r.e.id === sel) ?? rows[0];

  return (
    <div className="page single wide">
      <section className="content">
        <p className="intro">
          The league's daily prices, scored like a stock screener. Pick an item to see its chart, its scores and the
          reasons behind them, and to run a profit scenario. Every score's formula is shown, so there are no black boxes.
        </p>
        <div className="toolbar">
          <div className="seg">
            {(Object.keys(PRESETS) as Preset[]).map((k) => (
              <button key={k} className={k === preset ? "active" : ""} onClick={() => setPreset(k)}>{PRESETS[k].label}</button>
            ))}
          </div>
        </div>
        <div className="toolbar">
          <input placeholder="Search item…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXCHANGE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <select value={windowDays} onChange={(e) => setWindowDays(+e.target.value)}>
            <option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
          </select>
          <label>Min value <input type="number" min={0} step="0.01" value={minValue} onChange={(e) => setMinValue(+e.target.value)} /> div</label>
          <label>Min volume <input type="number" min={0} step="0.5" value={minVolume} onChange={(e) => setMinVolume(+e.target.value)} /> div/day</label>
          <label>Max risk <input type="number" min={0} max={100} value={maxRisk} onChange={(e) => setMaxRisk(+e.target.value)} /></label>
        </div>
        {preset === "hold" && <p className="muted small">The items that gained most since the league's first week. Early drops of these usually sell for more later.</p>}
        {error && <div className="banner error">{error}</div>}
        {loading && <div className="muted pad">Loading daily history… the first load of a category takes a few seconds.</div>}
        {!loading && (
          <div className="inv-grid">
            <table className="prices">
              <thead>
                <tr>
                  <th>Item</th><th className="num">Price</th><th className="num">24h</th><th className="num">7d</th>
                  <th className="num">{windowDays}d</th><th></th><th className="num">Vol/day</th><th>Verdict</th><th className="num">Score</th><th className="num">Risk</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.e.id} className={selected?.e.id === r.e.id ? "sel" : ""} onClick={() => setSel(r.e.id)}>
                    <td className="item">{r.e.icon && <img src={r.e.icon} alt="" loading="lazy" />}<span>{r.e.name}</span></td>
                    <td className="num"><Price value={r.m.price} primary="divine" rates={rates} /></td>
                    <td className="num"><Change pct={r.s.change24h} /></td>
                    <td className="num"><Change pct={r.s.change7d} /></td>
                    <td className="num"><Change pct={preset === "hold" ? r.m.sinceFirstWeek : r.m.change} /></td>
                    <td><Sparkline data={r.e.series.slice(-windowDays).map((p) => p.value)} width={70} /></td>
                    <td className="num muted">{formatPrice(r.m.avgVolume)}</td>
                    <td><span className={`sig v-${r.s.verdict.replace(/\s/g, "").toLowerCase()}`}>{r.s.verdict}</span></td>
                    <td className="num"><b>{r.s.score}</b></td>
                    <td className={`num ${r.s.risk > 50 ? "down" : r.s.risk < 20 ? "up" : ""}`}>{r.s.risk}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={10} className="muted pad">Nothing matches your filters.</td></tr>}
              </tbody>
            </table>
            {selected && <Detail key={selected.e.id} row={selected} windowDays={windowDays} rates={rates} />}
          </div>
        )}
      </section>
    </div>
  );
}
