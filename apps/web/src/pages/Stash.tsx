// Stash value: everything you've told the app you own, priced live. Three ways in:
// items you've listed on the trade site (desktop app, after signing in), items you copy in game,
// and currency you type in ("12 divine").

import { useEffect, useMemo, useRef, useState } from "react";
import { formatPrice, parseQuickAdd, summariseStash, valueStash, addEntry, type StashEntry, type StashSource, type ValueMode } from "@poe-nav/core";
import { useAllPrices, useLeague } from "../hooks";
import { Price, Sparkline, UnitToggle } from "../components/Price";
import { desktop } from "../desktop";
import { addCopiedText, loadHistory, recordSnapshot, useStashEntries } from "../stashStore";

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
      <div className="st-card">
        <h4>Listed items</h4>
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
    <div className="st-card">
      <h4>Listed items <span className="muted small">from the trade site</span></h4>
      {!status ? <span className="muted small">Checking…</span> : !status.signedIn ? (
        <>
          <p className="muted small">Sign in to pathofexile.com in a window from this app. Your login stays in that window and is only sent to pathofexile.com.</p>
          <button className="primary" onClick={async () => setStatus({ ...status, ...(await desktop!.tradeSignIn()) })}>Sign in to pathofexile.com</button>
        </>
      ) : (
        <>
          {!status.contact && <div className="st-warn">Add a contact email or URL under Settings → Trade site first. GGG asks every tool to send one.</div>}
          <div className="toolbar">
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

  return (
    <div className="page single wide">
      <div className="st">
        <section className="st-main">
          <div className="st-head">
            <div>
              <div className="muted small">Stash value · {league}</div>
              <div className="st-total">{cur ? <Price value={sum.total} primary={primary} rates={rates} /> : "–"}</div>
              <div className="muted small">
                {sum.priced} priced{sum.unpriced ? `, ${sum.unpriced} without a price` : ""}
                {loading && " · loading prices…"}{error && ` · ${error}`}
              </div>
            </div>
            {mine.length > 1 && (
              <div className="st-history" title="Total over time (one point per hour)">
                <Sparkline data={mine.map((h) => h.total)} width={220} height={48} />
                <div className="muted small">{mine.length} points since {new Date(mine[0].at).toLocaleDateString()}</div>
              </div>
            )}
            <span className="spacer" />
            <div className="seg" title="How listed items are valued">
              <button className={mode === "market" ? "active" : ""} onClick={() => setMode("market")} title="poe.ninja price wherever there is one, your asking price otherwise">Market price</button>
              <button className={mode === "listing" ? "active" : ""} onClick={() => setMode("listing")} title="Your asking price for listed items">My asking price</button>
            </div>
            <UnitToggle />
          </div>

          <div className="st-tabs">
            {sum.byTab.slice(0, 12).map((t) => (
              <div key={t.tab} className="st-tab">
                <span className="st-tab-name">{t.tab}</span>
                <b>{cur ? <Price value={t.value} primary={primary} rates={rates} /> : formatPrice(t.value)}</b>
                <span className="muted small">{t.count} item{t.count === 1 ? "" : "s"}</span>
              </div>
            ))}
          </div>

          <div className="toolbar">
            <input placeholder="Search items or tabs" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="seg">
              {(["all", "trade", "copy", "manual"] as const).map((s) => (
                <button key={s} className={src === s ? "active" : ""} onClick={() => setSrc(s)}>{s === "all" ? "All" : SOURCE_LABEL[s]}</button>
              ))}
            </div>
            <span className="spacer" />
            <button onClick={() => clear(src)} disabled={!entries.length}>{armed === src ? "Click again to remove" : src === "all" ? "Remove everything" : `Remove ${SOURCE_LABEL[src].toLowerCase()}`}</button>
          </div>

          {entries.length === 0 ? (
            <div className="st-empty">
              <h3>Nothing here yet</h3>
              <p className="muted">Read your listed items, copy items in game with Ctrl+C, or type in currency like <code>12 divine</code> on the right.</p>
            </div>
          ) : (
            <table className="st-table">
              <thead>
                <tr><th>Item</th><th>Qty</th><th>Tab</th><th>From</th><th>Each</th><th>Value</th><th>Asking</th><th /></tr>
              </thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.entry.id} className={v.value === undefined ? "unpriced" : ""}>
                    <td>
                      <span className={`st-name ${v.entry.rarity?.toLowerCase() ?? ""}`}>{v.entry.name}</span>
                      {v.entry.baseType && v.entry.baseType !== v.entry.name && <span className="muted small"> {v.entry.baseType}</span>}
                    </td>
                    <td>
                      {v.entry.source === "trade" ? v.entry.stackSize : (
                        <input type="number" min={1} value={v.entry.stackSize} onChange={(e) => update((l) => l.map((x) => (x.id === v.entry.id ? { ...x, stackSize: Math.max(1, Number(e.target.value) || 1) } : x)))} />
                      )}
                    </td>
                    <td className="muted">{v.entry.tab ?? ""}</td>
                    <td className="muted small">{SOURCE_LABEL[v.entry.source]}</td>
                    <td>{v.value !== undefined && cur ? <Price value={v.value / v.entry.stackSize} primary={primary} rates={rates} /> : ""}</td>
                    <td>
                      {v.value !== undefined && cur ? <Price value={v.value} primary={primary} rates={rates} /> : <span className="muted small" title="Rares are priced by their mods; list it on the trade site and its asking price is used">no price</span>}
                      {v.basis === "listing" && <span className="muted small" title="Valued at your asking price"> (asking)</span>}
                    </td>
                    <td className="muted">{v.entry.listed ? `${formatPrice(v.entry.listed.amount)} ${v.entry.listed.currency}` : ""}</td>
                    <td><button className="st-x" onClick={() => update((l) => l.filter((x) => x.id !== v.entry.id))} title="Remove">✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <aside className="st-side">
          <TradeSync league={league} onEntries={(got) => update((l) => [...l.filter((x) => x.source !== "trade"), ...got])} />
          <div className="st-card">
            <h4>Type in currency</h4>
            <div className="toolbar">
              <input list="st-names" placeholder="e.g. 12 divine, 40 chaos" value={quick} onChange={(e) => setQuick(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addQuick()} />
              <button onClick={addQuick} disabled={!guess}>Add</button>
            </div>
            <datalist id="st-names">{names.slice(0, 400).map((n) => <option key={n} value={n} />)}</datalist>
            {guess && <div className="muted small">Adds {guess.count} × {guess.name}</div>}
            <div className="muted small">Quickest way to count a currency tab: read the numbers off it and type them in. Same items stack up.</div>
          </div>
          <div className="st-card">
            <h4>Copied items</h4>
            <div className="toolbar">
              <button onClick={readClipboard}>Add what I copied</button>
              {desktop && (
                <label className="check" title="While this is open, every item you copy with Ctrl+C is added">
                  <input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} /> Add every item I copy
                </label>
              )}
            </div>
            {!desktop && (
              <textarea className="st-paste" placeholder="…or paste an item here (Ctrl+C on it in game)" value={paste} onChange={(e) => setPaste(e.target.value)} onBlur={() => { if (paste.trim()) { addText(paste); setPaste(""); } }} />
            )}
            {desktop && <div className="muted small">The price popup (Ctrl+D) also has an "Add to stash" button.</div>}
            {note && <div className="muted small">{note}</div>}
          </div>
          <div className="st-card">
            <h4>Screen reading</h4>
            <div className="muted small">Reading a currency tab straight off the screen is coming next. It needs a screenshot of a real tab to learn the layout.</div>
          </div>
        </aside>
      </div>
    </div>
  );
}
