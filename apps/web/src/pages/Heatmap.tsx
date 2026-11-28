import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, changeColor, formatPrice, squarify, type PriceItem } from "@poe-nav/core";
import { useOverviews } from "../hooks";
import { Change, Price } from "../components/Price";

type SizeBy = "volume" | "value";

const PRESETS: Record<string, string[]> = {
  "Currency & crafting": ["Currency", "Essences", "Runes", "SoulCores", "Idols"],
  Gems: ["UncutGems", "LineageSupportGems"],
  Endgame: ["Fragments", "Expedition", "Verisium", "Delirium", "Breach", "Ritual", "Abyss"],
  Uniques: CATEGORIES.filter((c) => c.group === "Uniques").map((c) => c.id),
};

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 560 });
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: Math.max(420, Math.min(760, e.contentRect.width * 0.6)) }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

export function HeatmapPage() {
  const [preset, setPreset] = useState("Currency & crafting");
  const cats = PRESETS[preset];
  const isUniques = preset === "Uniques";
  const [sizeBy, setSizeBy] = useState<SizeBy>("volume");
  const { data, error, loading } = useOverviews(cats);
  const [ref, size] = useSize();
  const [hover, setHover] = useState<PriceItem>();

  const ov = data[0];
  const items = useMemo(() => data.flatMap((o) => o.items).filter((i) => !i.lowConfidence), [data]);
  // uniques have listings rather than volume: weight by listings x value (market cap of listed supply)
  const weight = (i: PriceItem) =>
    sizeBy === "value" ? i.value : isUniques ? (i.listings ?? 0) * i.value : i.volume ?? 0;
  const tiles = useMemo(
    () => squarify(items.slice().sort((a, b) => weight(b) - weight(a)).slice(0, 150), weight, { x: 0, y: 0, w: size.w, h: size.h }),
    [items, sizeBy, size.w, size.h],
  );

  return (
    <div className="page single">
      <section className="content">
        <div className="toolbar">
          <div className="seg">
            {Object.keys(PRESETS).map((p) => (
              <button key={p} className={p === preset ? "active" : ""} onClick={() => setPreset(p)}>{p}</button>
            ))}
          </div>
          <select value={sizeBy} onChange={(e) => setSizeBy(e.target.value as SizeBy)}>
            <option value="volume">Size: {isUniques ? "listed supply value" : "traded volume"}</option>
            <option value="value">Size: unit price</option>
          </select>
          <span className="legend">
            <i style={{ background: changeColor(-30) }} /> falling
            <i style={{ background: changeColor(0) }} /> flat
            <i style={{ background: changeColor(30) }} /> rising (7 days)
          </span>
        </div>
        {error && <div className="banner error">{error}</div>}
        {loading && !data.length && <div className="muted pad">Loading…</div>}
        <div className="heatmap" ref={ref} style={{ height: size.h }}>
          {tiles.map((t) => (
            <div
              key={t.datum.category + t.datum.id}
              className="tile"
              style={{ left: t.x, top: t.y, width: t.w, height: t.h, background: changeColor(t.datum.change) }}
              onMouseEnter={() => setHover(t.datum)}
              onMouseLeave={() => setHover(undefined)}
            >
              {t.w > 48 && t.h > 34 && (
                <>
                  {t.datum.icon && t.h > 64 && t.w > 64 && <img src={t.datum.icon} alt="" />}
                  <span className="tname">{t.datum.name}</span>
                  {t.h > 50 && <span className="tchg">{t.datum.change !== undefined ? `${t.datum.change > 0 ? "+" : ""}${t.datum.change.toFixed(1)}%` : ""}</span>}
                </>
              )}
            </div>
          ))}
        </div>
        <div className="hoverinfo">
          {hover && ov ? (
            <>
              <b>{hover.name}</b> · <Price value={hover.value} primary={ov.primary} rates={ov.rates} /> · <Change pct={hover.change} /> ·{" "}
              {hover.volume !== undefined ? `volume ${formatPrice(hover.volume)}` : `${hover.listings ?? 0} listings`}
            </>
          ) : (
            <span className="muted">Hover a tile for details. Showing the top 150 items; low-confidence prices are left out.</span>
          )}
        </div>
      </section>
    </div>
  );
}
