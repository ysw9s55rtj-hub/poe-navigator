// Stash value: everything you've told the app you own, priced live. Three ways in:
// items you've listed on the trade site (desktop app, after signing in), items you copy in game,
// and currency you type in ("12 divine").

import { useEffect, useMemo, useRef, useState } from "react";
import { formatPrice, parseQuickAdd, summariseStash, valueStash, addEntry, type StashEntry, type StashSource, type ValueMode } from "@poe-nav/core";
import { useAllPrices, useLeague } from "../hooks";
import { Price, Sparkline, UnitToggle } from "../components/Price";
import { desktop } from "../desktop";
import { addCopiedText, loadHistory, recordSnapshot, useStashEntries } from "../stashStore";
import { StashScan } from "./StashScan";

const SOURCE_LABEL: Record<StashSource, string> = { trade: "Listed", copy: "Copied", manual: "Typed in", screen: "Scanned" };

function TradeSync({ league, onEntries }: { league: string; onEntries: (e: StashEntry[], total: number) => void }) {
  const [status, setStatus] = useState<{ signedIn: boolean; account: string; contact: string }>();
  const [account, setAccount] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [msg, setMsg] = useState<string>();
  useEffect(() => {
    if (!desktop) return;
    void desktop.tradeStatus().then((s) => { setStatus(s); setAccount(s.account); });
    return desktop.onTradeProgress(setProgress);
  }, []);
  if (!desktop) {
    return (
      <div className="st-pane">
        <p className="muted small">In the desktop app you can sign in to pathofexile.com and pull in every item you have listed for sale.</p>
      </div>
    );
  }
  const sync = async () => {
    setBusy(true);
    setMsg(undefined);
    setProgress(undefined);
    const r = await desktop!.tradeSync(account, league);
    setBusy(false);
    if ("error" in r && r.error) { setMsg(r.error); return; }
    if ("entries" in r) {
      onEntries(r.entries, r.total);
      setMsg(r.total > r.entries.length ? `Read your ${r.entries.length} newest listings out of ${r.total}. The trade site returns at most 100 per search.` : `Read ${r.entries.length} listed items.`);
    }
  };
  return (
    <div className="st-pane">
      {!status ? <span className="muted small">Checking…</span> : !status.signedIn ? (
        <>
          <p className="muted small">Sign in to pathofexile.com in a window from this app. Your login stays in that window and is only sent to pathofexile.com.</p>
          <button className="primary" onClick={async () => setStatus({ ...status, ...(await desktop!.tradeSignIn()) })}>Sign in to pathofexile.com</button>
        </>
      ) : (
        <>
          {!status.contact && <div className="st-warn">Add a contact email or URL under Settings → Trade site first. GGG asks every tool to send one.</div>}
          <div className="st-inline">
            <input placeholder="Account name, e.g. Eren#1234" value={account} onChange={(e) => setAccount(e.target.value)} />
            <button className="primary" disabled={busy || !account.trim() || !status.contact} onClick={sync}>{busy ? "Reading…" : "Read listed items"}</button>
          </div>
          {busy && progress && <div className="cg-bar"><div style={{ width: `${progress.total ? (100 * progress.done) / progress.total : 0}%` }} /></div>}
          <button className="linkish small" onClick={async () => setStatus({ ...status, ...(await desktop!.tradeSignOut()) })}>Sign out</button>
        </>
      )}
      {msg && <div className="muted small">{msg}</div>}
    </div>
  );
}

export function StashPage() {
  const { league } = useLeague();
  const { data, loading, error } = useAllPrices();
  const [entries, update] = useStashEntries(league);
  const [mode, setMode] = useState<ValueMode>(() => (localStorage.getItem("stash:mode") as ValueMode) ?? "market");
  useEffect(() => localStorage.setItem("stash:mode", mode), [mode]);
  const valued = useMemo(() => valueStash(entries, data, mode), [entries, data, mode]);
  const sum = useMemo(() => summariseStash(valued), [valued]);
  const cur = data.find((o) => o.category === "Currency") ?? data[0];
  const primary = cur?.primary ?? "divine";
  const rates = cur?.rates ?? { divine: 1 };

  // history: one point per hour, per league
  const [history, setHistory] = useState(loadHistory);
  useEffect(() => {
    if (!data.length || !entries.length) return;
    setHistory(recordSnapshot({ at: Date.now(), total: sum.total, league }));
  }, [sum.total, league, data.length, entries.length]);
  const mine = history.filter((h) => h.league === league);

  // quick add: "12 divine"
  const names = useMemo(() => [...new Set(data.filter((o) => o.category !== "UniqueWeapons" && !o.category.startsWith("Unique")).flatMap((o) => o.items.map((i) => i.name)))].sort(), [data]);
  const [quick, setQuick] = useState("");
  const guess = quick.trim() ? parseQuickAdd(quick, names) : undefined;
  const addQuick = () => {
    if (!guess) return;
    update((l) => addEntry(l, { id: `manual-${Date.now()}`, source: "manual", name: guess.name, stackSize: guess.count, rarity: "Currency", addedAt: Date.now() }));
    setQuick("");
  };

  // copied items
  const [note, setNote] = useState<string>();
  const [paste, setPaste] = useState("");
  const addText = (text: string) => {
    const n = addCopiedText(league, text);
    setNote(n ? `Added ${n}.` : "That isn't an item copied from the game (hover an item and press Ctrl+C).");
  };
  const readClipboard = async () => addText(desktop ? await desktop.readClipboard() : await navigator.clipboard.readText().catch(() => ""));
  const [watch, setWatch] = useState(false);
  const lastClip = useRef<string>(undefined);
  useEffect(() => {
    if (!watch || !desktop) return;
    let stop = false;
    void desktop.readClipboard().then((t) => (lastClip.current = t));
    const t = setInterval(async () => {
      const text = await desktop!.readClipboard();
      if (stop || text === lastClip.current) return;
      lastClip.current = text;
      addText(text);
    }, 700);
    return () => { stop = true; clearInterval(t); };
  }, [watch, league]);

  const [q, setQ] = useState("");
  const [src, setSrc] = useState<StashSource | "all">("all");
  const rows = valued
    .filter((v) => (src === "all" || v.entry.source === src) && (!q || (v.entry.name + " " + (v.entry.tab ?? "")).toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => (b.value ?? -1) - (a.value ?? -1));
  const [armed, setArmed] = useState<string>();
  const clear = (s: StashSource | "all") => {
    if (armed !== s) { setArmed(s); setTimeout(() => setArmed(undefined), 3000); return; }
    setArmed(undefined);
    update((l) => (s === "all" ? [] : l.filter((x) => x.source !== s)));
  };

  const [pane, setPane] = useState<"scan" | "listed" | "type" | "copy">(() => (localStorage.getItem("stash:pane") as "scan") ?? "scan");
  useEffect(() => localStorage.setItem("stash:pane", pane), [pane]);
  const icons = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of data) for (const i of o.items) if (i.icon && !m.has(i.name)) m.set(i.name, i.icon);
    return m;
  }, [data]);
  const change = mine.length > 1 && mine[0].total > 0 ? ((sum.total - mine[0].total) / mine[0].total) * 100 : undefined;

  return (
    <div className="page single wide">
      <div className="st">
        <section className="st-main">
          <div className="st-hero">
            <div className="st-hero-main">
              <div className="st-eyebrow">Stash value · {league}</div>
              <div className="st-total">{cur ? <Price value={sum.total} primary={primary} rates={rates} /> : "–"}</div>
              <div className="st-meta">
                {change !== undefined && <span className={`st-delta ${change >= 0 ? "up" : "down"}`}>{change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(1)}%</span>}
                <span>{sum.priced} priced{sum.unpriced ? ` · ${sum.unpriced} unpriced` : ""}</span>
                {loading && <span>loading prices…</span>}{error && <span>{error}</span>}
              </div>
            </div>
            {mine.length > 1 && (
              <div className="st-trend" title={`Total over time, one point per hour since ${new Date(mine[0].at).toLocaleDateString()}`}>
                <Sparkline data={mine.map((h) => h.total)} width={180} height={40} />
              </div>
            )}
            <div className="st-hero-opts">
              <div className="seg small-seg" title="How listed items are valued">
                <button className={mode === "market" ? "active" : ""} onClick={() => setMode("market")} title="poe.ninja price wherever there is one, your asking price otherwise">Market</button>
                <button className={mode === "listing" ? "active" : ""} onClick={() => setMode("listing")} title="Your asking price for listed items">Asking</button>
              </div>
              <UnitToggle />
            </div>
            {sum.byTab.length > 0 && (
              <div className="st-chips">
                {sum.byTab.slice(0, 12).map((t) => (
                  <button key={t.tab} className={`st-chip ${q === t.tab ? "on" : ""}`} onClick={() => setQ(q === t.tab ? "" : t.tab)} title={`${t.count} item${t.count === 1 ? "" : "s"}`}>
                    <span>{t.tab}</span>
                    <b>{cur ? <Price value={t.value} primary={primary} rates={rates} /> : formatPrice(t.value)}</b>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="st-bar">
            <input className="st-search" placeholder="Search items or tabs" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="st-filter">
              {(["all", "screen", "trade", "copy", "manual"] as const).map((k) => (
                <button key={k} className={src === k ? "on" : ""} onClick={() => setSrc(k)}>{k === "all" ? "All" : SOURCE_LABEL[k]}</button>
              ))}
            </div>
            <span className="spacer" />
            <button className="st-ghost" onClick={() => clear(src)} disabled={!entries.length}>{armed === src ? "Click again to remove" : src === "all" ? "Clear all" : `Clear ${SOURCE_LABEL[src].toLowerCase()}`}</button>
          </div>

          {entries.length === 0 ? (
            <div className="st-empty">
              <div className="st-empty-icon">◈</div>
              <b>Nothing counted yet</b>
              <span className="muted small">Scan a stash tab, read your listed items, copy items with Ctrl+C, or type in currency like <code>12 divine</code>.</span>
            </div>
          ) : (
            <div className="st-list">
              <div className="st-row st-row-head">
                <span>Item</span><span className="num">Qty</span><span className="num">Each</span><span className="num">Value</span><span />
              </div>
              {rows.map((v) => {
                const icon = icons.get(v.entry.name) ?? v.entry.icon;
                return (
                  <div key={v.entry.id} className={`st-row ${v.value === undefined ? "unpriced" : ""}`}>
                    <span className="st-item">
                      {icon ? <img src={`/api/icon?u=${encodeURIComponent(icon)}`} alt="" loading="lazy" /> : <i className="st-noicon" />}
                      <span className="st-item-text">
                        <span className={`st-name ${v.entry.rarity?.toLowerCase() ?? ""}`}>{v.entry.name}</span>
                        <span className="st-sub">
                          {[v.entry.baseType && v.entry.baseType !== v.entry.name ? v.entry.baseType : "", v.entry.tab ?? "", SOURCE_LABEL[v.entry.source], v.entry.listed ? `asking ${formatPrice(v.entry.listed.amount)} ${v.entry.listed.currency}` : ""].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                    </span>
                    <span className="num">
                      {v.entry.source === "trade" ? v.entry.stackSize : (
                        <input className="st-qty" type="number" min={1} value={v.entry.stackSize} onChange={(e) => update((l) => l.map((x) => (x.id === v.entry.id ? { ...x, stackSize: Math.max(1, Number(e.target.value) || 1) } : x)))} />
                      )}
                    </span>
                    <span className="num muted">{v.value !== undefined && cur ? <Price value={v.value / v.entry.stackSize} primary={primary} rates={rates} /> : ""}</span>
                    <span className="num">
                      {v.value !== undefined && cur ? <Price value={v.value} primary={primary} rates={rates} /> : <span className="muted small" title="Rares are priced by their mods; list it on the trade site and its asking price is used">no price</span>}
                    </span>
                    <button className="st-x" onClick={() => update((l) => l.filter((x) => x.id !== v.entry.id))} title="Remove">✕</button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className="st-side">
          <div className="st-add">
            <div className="st-add-head">Add items</div>
            <div className="st-tabsel">
              {([["scan", "Scan"], ["listed", "Listed"], ["type", "Type"], ["copy", "Copy"]] as const).map(([k, l]) => (
                <button key={k} className={pane === k ? "on" : ""} onClick={() => setPane(k)}>{l}</button>
              ))}
            </div>
            {pane === "scan" && <StashScan overviews={data} names={names} onAdd={(tab, got) => update((l) => [...l.filter((x) => !(x.source === "screen" && x.tab === tab)), ...got])} />}
            {pane === "listed" && <TradeSync league={league} onEntries={(got) => update((l) => [...l.filter((x) => x.source !== "trade"), ...got])} />}
            {pane === "type" && (
              <div className="st-pane">
                <div className="st-inline">
                  <input list="st-names" placeholder="12 divine, 40 chaos…" value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addQuick()} />
                  <button className="primary" onClick={addQuick} disabled={!guess}>Add</button>
                </div>
                <datalist id="st-names">{names.slice(0, 400).map((n) => <option key={n} value={n} />)}</datalist>
                <div className="muted small">{guess ? `Adds ${guess.count} × ${guess.name}` : "Same items stack up."}</div>
              </div>
            )}
            {pane === "copy" && (
              <div className="st-pane">
                <div className="st-inline">
                  <button className="primary" onClick={readClipboard}>Add what I copied</button>
                  {desktop && (
                    <label className="check small" title="While this is open, every item you copy with Ctrl+C is added">
                      <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} /> Auto-add
                    </label>
                  )}
                </div>
                {!desktop && (
                  <textarea className="st-paste" placeholder="…or paste an item here (Ctrl+C on it in game)" value={paste} onChange={(e) => setPaste(e.target.value)} onBlur={() => { if (paste.trim()) { addText(paste); setPaste(""); } }} />
                )}
                <div className="muted small">{note ?? (desktop ? "The price popup (Ctrl+D) also has an Add to stash button." : "Hover an item in game and press Ctrl+C.")}</div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
