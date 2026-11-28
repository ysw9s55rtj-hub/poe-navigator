import { Fragment, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CATEGORIES, formatPrice, type PriceItem } from "@poe-nav/core";
import { useOverview } from "../hooks";
import { Change, Price, Sparkline, unitLabel } from "../components/Price";

type SortKey = "value" | "change" | "activity" | "name";
const GROUPS = ["Currency", "Endgame", "Uniques"] as const;

export function EconomyPage() {
  const [params, setParams] = useSearchParams();
  const category = params.get("c") ?? "Currency";
  const { data, error, loading } = useOverview(category);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("value");
  const [hideLow, setHideLow] = useState(true);
  const [open, setOpen] = useState<string>();

  const isStash = CATEGORIES.find((c) => c.id === category)?.source === "stash";
  const rows = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const activity = (i: PriceItem) => i.volume ?? i.listings ?? 0;
    return data.items
      .filter((i) => !hideLow || !i.lowConfidence)
      .filter((i) => !q || i.name.toLowerCase().includes(q) || i.baseType?.toLowerCase().includes(q) || i.mods?.some((m) => m.toLowerCase().includes(q)))
      .sort((a, b) =>
        sort === "name" ? a.name.localeCompare(b.name)
        : sort === "change" ? (b.change ?? -Infinity) - (a.change ?? -Infinity)
        : sort === "activity" ? activity(b) - activity(a)
        : b.value - a.value,
      );
  }, [data, query, sort, hideLow]);

  const hidden = data ? data.items.filter((i) => i.lowConfidence).length : 0;

  return (
    <div className="page">
      <aside className="cats">
        {GROUPS.map((g) => (
          <div key={g}>
            <h4>{g}</h4>
            {CATEGORIES.filter((c) => c.group === g).map((c) => (
              <button key={c.id} className={c.id === category ? "active" : ""} onClick={() => setParams({ c: c.id })}>
                {c.label}
              </button>
            ))}
          </div>
        ))}
      </aside>
      <section className="content">
        {data && (
          <div className="ratebar">
            1 {unitLabel(data.primary)} =
            {Object.entries(data.rates)
              .filter(([c]) => c !== data.primary)
              .map(([c, r]) => (
                <span key={c}> {formatPrice(r)} {unitLabel(c)}</span>
              ))}
          </div>
        )}
        <div className="toolbar">
          <input placeholder="Search name, base or mod…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="value">Sort: price</option>
            <option value="change">Sort: 7-day change</option>
            <option value="activity">Sort: {isStash ? "listings" : "volume"}</option>
            <option value="name">Sort: name</option>
          </select>
          <label className="check">
            <input type="checkbox" checked={hideLow} onChange={(e) => setHideLow(e.target.checked)} />
            Hide low-confidence{hidden ? ` (${hidden})` : ""}
          </label>
        </div>
        {error && <div className="banner error">{error}</div>}
        {loading && !data && <div className="muted pad">Loading prices…</div>}
        {data && (
          <table className="prices">
            <thead>
              <tr>
                <th>Item</th>
                <th className="num">Price</th>
                <th className="num">7 days</th>
                <th />
                <th className="num">{isStash ? "Listings" : "Volume"}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <Fragment key={i.id}>
                  <tr className={i.lowConfidence ? "low" : ""} onClick={() => i.mods?.length && setOpen(open === i.id ? undefined : i.id)}>
                    <td className="item">
                      {i.icon && <img src={i.icon} alt="" loading="lazy" />}
                      <span>
                        {i.name}
                        {i.baseType && <small className="muted"> {i.baseType}</small>}
                      </span>
                    </td>
                    <td className="num"><Price value={i.value} primary={data.primary} rates={data.rates} /></td>
                    <td className="num"><Change pct={i.change} /></td>
                    <td><Sparkline data={i.sparkline} /></td>
                    <td className="num muted">{isStash ? i.listings ?? "–" : formatPrice(i.volume)}</td>
                  </tr>
                  {open === i.id && (
                    <tr className="mods">
                      <td colSpan={5}>{i.mods!.map((m, k) => <div key={k}>{m}</div>)}</td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {!rows.length && (
                <tr><td colSpan={5} className="muted pad">No items match.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
