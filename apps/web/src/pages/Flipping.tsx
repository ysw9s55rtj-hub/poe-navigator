import { useMemo, useState } from "react";
import { CATEGORIES, findFlips, formatPrice, marketSignals, type MarketSignal } from "@poe-nav/core";
import { useOverview } from "../hooks";
import { Change, Price, unitLabel } from "../components/Price";

const EXCHANGE = CATEGORIES.filter((c) => c.source === "exchange");

type View = "dips" | "risers" | "fallers" | "volatile";
const VIEWS: Record<View, { label: string; sort: (a: MarketSignal, b: MarketSignal) => number; hint: string }> = {
  dips: { label: "Near weekly low", hint: "Liquid items that swing a lot and sit close to their 7-day low. These are buy-low candidates.", sort: (a, b) => a.offLow - a.volatility * a.liquidity / 4 - (b.offLow - b.volatility * b.liquidity / 4) },
  risers: { label: "Biggest risers", hint: "Largest 7-day gains.", sort: (a, b) => b.change - a.change },
  fallers: { label: "Biggest fallers", hint: "Largest 7-day drops.", sort: (a, b) => a.change - b.change },
  volatile: { label: "Most volatile", hint: "Widest 7-day range, weighted by liquidity.", sort: (a, b) => b.volatility * b.liquidity - a.volatility * a.liquidity },
};

export function FlippingPage() {
  const [category, setCategory] = useState("Currency");
  const [minVolume, setMinVolume] = useState(5);
  const [minSpread, setMinSpread] = useState(3);
  const [budget, setBudget] = useState(10);
  const { data, error, loading } = useOverview(category);
  const [view, setView] = useState<View>("dips");
  const signals = useMemo(() => (data ? marketSignals(data, { minVolume }).sort(VIEWS[view].sort).slice(0, 40) : []), [data, minVolume, view]);
  const flips = useMemo(() => (data ? findFlips(data, { minVolume, minSpreadPct: minSpread }) : []), [data, minVolume, minSpread]);

  return (
    <div className="page single">
      <section className="content">
        <p className="intro">
          Find trades in two ways: <b>spreads</b>, where an item's Divine price and its price on its busiest pair disagree,
          and <b>movement</b>, where liquid items swing during the week. Spreads move fast, so always check the live
          exchange before you trade.
        </p>
        <div className="toolbar">
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {EXCHANGE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <label>Min volume <input type="number" min={0} value={minVolume} onChange={(e) => setMinVolume(+e.target.value)} /></label>
          <label>Min spread % <input type="number" min={0} value={minSpread} onChange={(e) => setMinSpread(+e.target.value)} /></label>
          <label>Budget ({data ? unitLabel(data.primary) : "div"}) <input type="number" min={0} value={budget} onChange={(e) => setBudget(+e.target.value)} /></label>
        </div>
        {error && <div className="banner error">{error}</div>}
        {loading && !data && <div className="muted pad">Loading…</div>}
        <h3>Spreads</h3>
        {data && (
          <table className="prices">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Divine price</th>
                <th className="num">Via pair</th>
                <th className="num">Spread</th>
                <th className="num">Liquidity</th>
                <th className="num">7 days</th>
                <th className="num">Est. profit</th>
                <th>Route</th>
              </tr>
            </thead>
            <tbody>
              {flips.map((f) => (
                <tr key={f.item.id}>
                  <td className="item">{f.item.icon && <img src={f.item.icon} alt="" loading="lazy" />}<span>{f.item.name}</span></td>
                  <td className="num"><Price value={f.item.value} primary={data.primary} rates={data.rates} /></td>
                  <td className="num"><Price value={f.impliedValue} primary={data.primary} rates={data.rates} /></td>
                  <td className="num"><b className={f.spreadPct > 0 ? "up" : "down"}>{f.spreadPct > 0 ? "+" : ""}{f.spreadPct.toFixed(1)}%</b></td>
                  <td className="num"><meter min={0} max={1} value={f.liquidity} title={`volume ${formatPrice(f.item.volume)}`} /></td>
                  <td className="num"><Change pct={f.momentum} /></td>
                  <td className="num">{formatPrice(f.profitFor(budget))} {unitLabel(data.primary)}</td>
                  <td className="muted">{f.route.replace(/\b(divine|exalted|chaos)\b/g, (c) => unitLabel(c))}</td>
                </tr>
              ))}
              {!flips.length && <tr><td colSpan={8} className="muted pad">No spreads above your thresholds right now. The market is in line, so check the movement table below.</td></tr>}
            </tbody>
          </table>
        )}
        <h3>Movement</h3>
        <div className="toolbar">
          <div className="seg">
            {(Object.keys(VIEWS) as View[]).map((v) => (
              <button key={v} className={v === view ? "active" : ""} onClick={() => setView(v)}>{VIEWS[v].label}</button>
            ))}
          </div>
          <span className="muted small">{VIEWS[view].hint}</span>
        </div>
        {data && (
          <table className="prices">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Price</th>
                <th className="num">7 days</th>
                <th className="num">Weekly range</th>
                <th className="num">Below high</th>
                <th className="num">Above low</th>
                <th className="num">Liquidity</th>
              </tr>
            </thead>
            <tbody>
              {signals.map((m) => (
                <tr key={m.item.id}>
                  <td className="item">{m.item.icon && <img src={m.item.icon} alt="" loading="lazy" />}<span>{m.item.name}</span></td>
                  <td className="num"><Price value={m.item.value} primary={data.primary} rates={data.rates} /></td>
                  <td className="num"><Change pct={m.change} /></td>
                  <td className="num">{m.volatility.toFixed(1)} pts</td>
                  <td className="num">{m.offHigh.toFixed(1)}%</td>
                  <td className="num">{m.offLow.toFixed(1)}%</td>
                  <td className="num"><meter min={0} max={1} value={m.liquidity} title={`volume ${formatPrice(m.item.volume)}`} /></td>
                </tr>
              ))}
              {!signals.length && <tr><td colSpan={7} className="muted pad">Not enough price history yet.</td></tr>}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
