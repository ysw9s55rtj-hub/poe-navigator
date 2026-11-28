// Crafting bench: pick or paste an item, see every mod it can roll with tiers and chances, try
// currency by hand with the odds of each one shown, and simulate a whole recipe for its cost.

import { useEffect, useMemo, useState } from "react";
import {
  BONES, Crafter, OMENS, actionCurrency, actionLabel, actionOdds, formatPrice, goalHits, goalMet, hasTarget, modTable, modText, parseCraftItem, solveGoal,
  seededRng, simulate, toggleFracture, withMod, withoutMod,
  type Action, type ActionKind, type ActionOdds, type CraftData, type CraftItem, type CurrencyTier, type ModGroupRow, type Recipe, type RecipeStep, type SimSummary, type SolveResult, type Target,
} from "@poe-nav/core";
import { useAllPrices } from "../hooks";
import { desktop } from "../desktop";

// ---- data ----
let dataPromise: Promise<CraftData> | undefined;
function useCraftData() {
  const [data, setData] = useState<CraftData>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    dataPromise ??= fetch("/data/craft-poe2.json").then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
    dataPromise.then(setData, (e) => setError(String(e)));
  }, []);
  return { data, error };
}

/** price in divines and picture by item name, from every exchange category */
function usePriceMap() {
  const prices = useAllPrices();
  return useMemo(() => {
    const m: Record<string, number> = {};
    const icons: Record<string, string> = {};
    for (const o of prices.data) for (const it of o.items) if (!it.baseType && m[it.name] === undefined) { m[it.name] = it.value; if (it.icon) icons[it.name] = it.icon; }
    return { prices: m, icons };
  }, [prices.data]);
}

// ---- saved crafts and share links ----
interface SavedCraft extends Recipe { name: string; notes?: string }
const SAVED = "craft:saved";
const readSaved = (): SavedCraft[] => {
  try { return JSON.parse(localStorage.getItem(SAVED) ?? "[]"); } catch { return []; }
};
const encode = (c: SavedCraft) => btoa(unescape(encodeURIComponent(JSON.stringify(c)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const decode = (s: string): SavedCraft | undefined => {
  try { return JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/"))))); } catch { return undefined; }
};

// ---- labels ----
const ACTIONS: { kind: ActionKind; label: string; tiered?: boolean }[] = [
  { kind: "transmute", label: "Transmutation", tiered: true },
  { kind: "augment", label: "Augmentation", tiered: true },
  { kind: "regal", label: "Regal", tiered: true },
  { kind: "alchemy", label: "Alchemy" },
  { kind: "exalt", label: "Exalted", tiered: true },
  { kind: "chaos", label: "Chaos", tiered: true },
  { kind: "annul", label: "Annulment" },
  { kind: "divine", label: "Divine" },
  { kind: "fracture", label: "Fracturing" },
];
const RARITY_COLOR = { Normal: "#c8c8c8", Magic: "#8888ff", Rare: "#ffff77" };
const pct = (p: number) => (p <= 0 ? "–" : p >= 0.995 ? "100%" : p < 0.001 ? "<0.1%" : `${(p * 100).toFixed(p < 0.1 ? 1 : 0)}%`);
const iconUrl = (u?: string) => (u ? `/api/icon?u=${encodeURIComponent(u)}` : undefined);

function ItemCard({ c, item, edit }: { c: Crafter; item: CraftItem; edit?: { remove: (i: number) => void; fracture: (i: number) => void; corrupt: () => void } }) {
  const b = c.bases.get(item.base);
  const order = item.mods.map((m, i) => ({ m, i })).sort((x, y) => (c.affixOf(x.m) === "P" ? 0 : 1) - (c.affixOf(y.m) === "P" ? 0 : 1));
  return (
    <div className={`cr-item ${item.rarity.toLowerCase()}`}>
      <div className="cr-item-name" style={{ color: RARITY_COLOR[item.rarity] }}>{item.base}</div>
      <div className="cr-item-sub">{item.rarity} {b?.cls}{b?.sub ? ` · ${b.sub}` : ""} · ilvl {item.ilvl}</div>
      <div className="cr-mods">
        {!order.length && <div className="cr-empty-mods">No modifiers</div>}
        {order.map(({ m, i }) => {
          if (m.unrevealed) return <div key={i} className="cr-mod desecrated"><span className="cr-tag">{m.affix} ?</span><span>Unrevealed desecrated {m.affix === "P" ? "prefix" : "suffix"}{m.lord ? ` (${m.lord})` : ""}</span></div>;
          const def = c.byId.get(m.id);
          const p = c.tierOf(item, m.id);
          return (
            <div key={i} className={`cr-mod ${m.fractured ? "fractured" : ""} ${m.desecrated ? "desecrated" : ""} ${m.essence ? "essence" : ""}`} title={`${def?.a ?? ""} · level ${def?.l}`}>
              <span className="cr-tag">{def?.t ?? "?"}{p ? `${p.tier}` : ""}</span>
              <span className="cr-mod-text">{def ? modText(def, m.values).join(" / ") : m.id}</span>
              {edit && (
                <span className="cr-mod-tools">
                  <button title={m.fractured ? "Unfracture" : "Fracture"} className={m.fractured ? "on" : ""} onClick={() => edit.fracture(i)}>◆</button>
                  <button title="Remove" onClick={() => edit.remove(i)}>✕</button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      {item.corrupted && <div className="cr-corrupted">Corrupted</div>}
      {edit && <button className="cr-corrupt-toggle" onClick={edit.corrupt}>{item.corrupted ? "Uncorrupt" : "Mark corrupted"}</button>}
    </div>
  );
}

export function CraftPage() {
  const { data, error } = useCraftData();
  const c = useMemo(() => (data ? new Crafter(data) : undefined), [data]);
  if (error) return <div className="page single"><div className="banner error">Couldn't load crafting data: {error}</div></div>;
  if (!c) return <div className="page single"><div className="muted pad">Loading game data…</div></div>;
  return <Bench c={c} />;
}

type Panel = "mods" | "odds" | "sim";

function Bench({ c }: { c: Crafter }) {
  const { prices, icons } = usePriceMap();
  const initial = useMemo<SavedCraft | undefined>(() => {
    const m = /craft=([^&]+)/.exec(location.hash);
    return m ? decode(m[1]) : undefined;
  }, []);
  const [cls, setCls] = useState(() => c.bases.get(initial?.base ?? "")?.cls ?? "Ring");
  const [base, setBase] = useState(initial?.base ?? c.data.bases.find((b) => b.cls === "Ring")!.name);
  const [ilvl, setIlvl] = useState(initial?.ilvl ?? 82);
  const [baseQuery, setBaseQuery] = useState("");
  const [basesOpen, setBasesOpen] = useState(false);
  const [history, setHistory] = useState<{ action?: Action; label: string; item: CraftItem }[]>(() => [{ label: "New item", item: { base, ilvl, rarity: "Normal", mods: [] } }]);
  const [pos, setPos] = useState(0);
  const item = history[pos].item;
  const [tier, setTier] = useState<CurrencyTier>("");
  const [omens, setOmens] = useState<string[]>([]);
  const [essence, setEssence] = useState("");
  const [bone, setBone] = useState("Preserved Rib");
  const [choices, setChoices] = useState<string[]>();
  const [msg, setMsg] = useState<string>();
  const [rng] = useState(() => seededRng(Date.now() % 1e9));
  const [targets, setTargets] = useState<Target[]>(initial?.targets ?? []);
  const [need, setNeed] = useState<number>(initial?.need ?? 0);
  const [steps, setSteps] = useState<RecipeStep[]>(initial?.steps ?? []);
  const [baseCost, setBaseCost] = useState(initial?.baseCost ?? 0);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [saved, setSaved] = useState<SavedCraft[]>(readSaved);
  const [runs, setRuns] = useState(1000);
  const [sim, setSim] = useState<SimSummary>();
  const [running, setRunning] = useState(false);
  const [panel, setPanel] = useState<Panel>(() => (localStorage.getItem("craft:panel") as Panel) ?? "mods");
  useEffect(() => localStorage.setItem("craft:panel", panel), [panel]);
  const [paste, setPaste] = useState<string>();

  const classes = useMemo(() => [...new Set(c.data.bases.map((b) => b.cls))].sort(), [c]);
  const bases = useMemo(() => {
    const q = baseQuery.trim().toLowerCase();
    return c.data.bases.filter((b) => (q ? b.name.toLowerCase().includes(q) : b.cls === cls)).sort((a, b) => b.lvl - a.lvl);
  }, [c, cls, baseQuery]);

  const start = (next: CraftItem, label = "New item") => {
    setHistory([{ label, item: next }]);
    setPos(0);
    setChoices(undefined);
    setMsg(undefined);
  };
  const reset = (b = base, l = ilvl) => start({ base: b, ilvl: l, rarity: "Normal", mods: [] });
  const pickBase = (b: string) => {
    setBase(b);
    setCls(c.bases.get(b)?.cls ?? cls);
    reset(b, ilvl);
    setSim(undefined);
    setBasesOpen(false);
    setBaseQuery("");
  };

  const push = (action: Action | undefined, label: string, next: CraftItem) => {
    setHistory((h) => [...h.slice(0, pos + 1), { action, label, item: next }]);
    setPos((p) => p + 1);
  };
  const run = (a: Action) => {
    setChoices(undefined);
    const used = (a.omens ?? []).filter((o) => OMENS[o]?.action === a.kind);
    const act = { ...a, omens: used.length ? used : undefined };
    const r = c.apply(item, act, rng);
    if (!r.ok) return setMsg(r.reason);
    setMsg(undefined);
    if (r.choices) return r.choices.length ? setChoices(r.choices) : setMsg("No desecrated mod fits this item.");
    push(act, actionLabel(act), r.item);
    if (used.length) setOmens((o) => o.filter((x) => !used.includes(x)));
  };
  const reveal = (id: string) => {
    push({ kind: "reveal" }, `Revealed ${c.byId.get(id)?.a ?? "desecrated mod"}`, c.reveal(item, id, rng));
    setChoices(undefined);
  };
  const edit = {
    remove: (i: number) => push(undefined, "Removed a mod", withoutMod(item, i)),
    fracture: (i: number) => push(undefined, "Fractured by hand", toggleFracture(item, i)),
    corrupt: () => push(undefined, item.corrupted ? "Uncorrupted" : "Corrupted", { ...item, corrupted: !item.corrupted }),
  };

  const importText = (text: string) => {
    const got = parseCraftItem(c, text);
    if (!got) { setMsg("That isn't an item copied from the game, or its base isn't craftable here."); return; }
    setBase(got.item.base);
    setCls(c.bases.get(got.item.base)?.cls ?? cls);
    setIlvl(got.item.ilvl);
    start(got.item, "Pasted item");
    setSim(undefined);
    setPaste(undefined);
    setMsg(got.unknown.length ? `Couldn't place ${got.unknown.length} line${got.unknown.length > 1 ? "s" : ""}: ${got.unknown.join("; ")}` : `Read ${got.item.mods.length} mods.`);
  };
  const pasteFromClipboard = async () => {
    const t = desktop ? await desktop.readClipboard() : await navigator.clipboard.readText().catch(() => "");
    if (t.trim()) importText(t); else setPaste("");
  };

  // the mod table, for the item as it is now
  const table = useMemo(() => modTable(c, item), [c, item]);
  const [modQuery, setModQuery] = useState("");
  const [openGroup, setOpenGroup] = useState<string>();
  const shown = useMemo(() => {
    const q = modQuery.trim().toLowerCase();
    return q ? table.filter((r) => r.label.toLowerCase().includes(q) || r.tags.some((t) => t.includes(q))) : table;
  }, [table, modQuery]);
  const isTarget = (r: ModGroupRow) => targets.findIndex((t) => t.group === r.group && t.affix === r.affix);
  const toggleTarget = (r: ModGroupRow, maxTier = Math.min(2, r.tiers.length)) => {
    const i = isTarget(r);
    if (i >= 0) removeTarget(i);
    else setTargets([...targets, { group: r.group, affix: r.affix, maxTier }]);
  };
  const removeTarget = (i: number) => {
    setTargets(targets.filter((_, k) => k !== i));
    setSteps(steps.map((s) => ({ ...s, check: s.check?.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)) })));
  };
  const groupOf = (t: Target) => table.find((g) => g.group === t.group && g.affix === t.affix);
  const tLabel = (t: Target) => groupOf(t)?.label ?? t.group;

  const essences = useMemo(() => {
    const b = c.bases.get(base)!;
    return c.data.essences.filter((e) => e.mods[b.cls] || (b.sub && e.mods[b.sub])).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
  }, [c, base]);
  const bones = Object.keys(BONES);
  const omenList = Object.entries(OMENS);

  // odds of reaching the goal with every currency (and omen and essence) from here
  const goal = useMemo(() => ({ targets, need: need || undefined }), [targets, need]);
  const [odds, setOdds] = useState<ActionOdds[]>();
  useEffect(() => {
    if (!targets.length || goalMet(c, item, goal)) { setOdds(undefined); return; }
    const t = setTimeout(() => {
      const acts: Action[] = [];
      for (const a of ACTIONS) {
        if (a.kind === "divine" || a.kind === "fracture") continue;
        const tiers: CurrencyTier[] = a.tiered ? ["", "Greater", "Perfect"] : [""];
        for (const tr of tiers) {
          acts.push({ kind: a.kind, tier: tr || undefined });
          for (const [o, d] of omenList) if (d.action === a.kind && !tr) acts.push({ kind: a.kind, omens: [o] });
        }
      }
      for (const e of essences) acts.push({ kind: "essence", item: e.name });
      setOdds(actionOdds(c, item, goal, acts, prices, 600).filter((o) => o.p > 0 || o.closer > 0).slice(0, 14));
    }, 120);
    return () => clearTimeout(t);
  }, [c, item, goal, essences, prices]);
  // exact best route from here (state model, see craftsolve.ts)
  const [route, setRoute] = useState<SolveResult | null>();
  useEffect(() => {
    if (!targets.length || targets.length > 6 || goalMet(c, item, goal)) { setRoute(undefined); return; }
    setRoute(null);
    const t = setTimeout(() => setRoute(solveGoal(c, item, targets, { need: need || undefined, prices, baseCost }) ?? undefined), 150);
    return () => clearTimeout(t);
  }, [c, item, targets, need, prices, baseCost]);
  const plainOdds = (k: ActionKind, tr: CurrencyTier) => odds?.find((o) => o.action.kind === k && (o.action.tier ?? "") === tr && !o.action.omens);

  const recipe = (): Recipe => ({ base, ilvl, targets, need: need || undefined, steps, baseCost });
  const runSim = () => {
    setRunning(true);
    setTimeout(() => {
      setSim(simulate(c, recipe(), { runs, seed: Date.now() % 1e9, prices }));
      setRunning(false);
    }, 20);
  };
  const fromHistory = () =>
    setSteps(history.slice(1, pos + 1).filter((h) => h.action && h.action.kind !== "reveal").map((h) => ({ action: h.action!, onFail: "continue" })));

  const current: SavedCraft = { name: name || `${base} craft`, base, ilvl, targets, need: need || undefined, steps, baseCost, notes };
  const save = () => {
    const list = [...saved.filter((s) => s.name !== current.name), current];
    setSaved(list);
    localStorage.setItem(SAVED, JSON.stringify(list));
    setMsg(`Saved "${current.name}".`);
  };
  const load = (s: SavedCraft) => {
    setName(s.name);
    setCls(c.bases.get(s.base)?.cls ?? cls);
    setBase(s.base);
    setIlvl(s.ilvl);
    setTargets(s.targets);
    setNeed(s.need ?? 0);
    setSteps(s.steps);
    setBaseCost(s.baseCost ?? 0);
    setNotes(s.notes ?? "");
    reset(s.base, s.ilvl);
    setSim(undefined);
  };
  const share = async () => {
    const url = `${location.origin}/craft#craft=${encode(current)}`;
    try { await navigator.clipboard.writeText(url); setMsg("Share link copied."); } catch { setMsg(url); }
  };

  const hits = goalHits(c, item, goal);
  const needN = need || targets.length;

  return (
    <div className="page single wide"><div className="cr">
      {/* ---- item ---- */}
      <section className="cr-col cr-left">
        <div className="cr-base-pick">
          <button className="cr-base-btn" onClick={() => setBasesOpen(!basesOpen)}>
            <span><small>{cls}</small>{base}</span><span className="muted">▾</span>
          </button>
          <label className="cr-ilvl" title="Item level">ilvl <input type="number" min={1} max={86} value={ilvl} onChange={(e) => { const v = Math.max(1, Math.min(86, +e.target.value || 1)); setIlvl(v); reset(base, v); }} /></label>
        </div>
        {basesOpen && (
          <div className="cr-base-menu">
            <div className="cr-inline">
              <select value={cls} onChange={(e) => { setCls(e.target.value); setBaseQuery(""); }}>{classes.map((x) => <option key={x}>{x}</option>)}</select>
              <input autoFocus placeholder="Search all bases…" value={baseQuery} onChange={(e) => setBaseQuery(e.target.value)} />
            </div>
            <div className="cr-bases">
              {bases.slice(0, 120).map((b) => (
                <button key={b.name} className={b.name === base ? "sel" : ""} onClick={() => pickBase(b.name)}>
                  <span>{b.name}</span><small className="muted">{baseQuery ? `${b.cls} · ` : ""}{b.sub ? `${b.sub} · ` : ""}lvl {b.lvl}</small>
                </button>
              ))}
            </div>
          </div>
        )}
        <ItemCard c={c} item={item} edit={edit} />
        {choices && (
          <div className="cr-choices">
            <div className="muted small">Pick a desecrated mod:</div>
            {choices.map((id) => <button key={id} onClick={() => reveal(id)}>{modText(c.byId.get(id)!).join(" / ")}</button>)}
          </div>
        )}
        <div className="cr-inline">
          <button onClick={pasteFromClipboard} title="Copy an item in game with Ctrl+C, then press this">Paste item</button>
          <button onClick={() => reset()}>New base</button>
          <span className="spacer" />
          <button className="cr-icon" disabled={pos === 0} onClick={() => { setPos(pos - 1); setChoices(undefined); }} title="Undo">↶</button>
          <button className="cr-icon" disabled={pos >= history.length - 1} onClick={() => setPos(pos + 1)} title="Redo">↷</button>
        </div>
        {paste !== undefined && (
          <textarea className="cr-paste" autoFocus placeholder="Paste the item text here (Ctrl+C on it in game, then Ctrl+V)" value={paste} onChange={(e) => setPaste(e.target.value)} onPaste={(e) => { const t = e.clipboardData.getData("text"); if (t.trim()) { e.preventDefault(); importText(t); } }} />
        )}
        {msg && <div className="cr-msg">{msg}</div>}
        <ol className="cr-history">
          {history.map((h, i) => (
            <li key={i} className={i === pos ? "sel" : i > pos ? "future" : ""} onClick={() => setPos(i)}>{h.label}</li>
          ))}
        </ol>
      </section>

      {/* ---- bench ---- */}
      <section className="cr-col cr-mid">
        <div className="cr-head">
          <h3>Currency</h3>
          <div className="cr-seg">
            {(["", "Greater", "Perfect"] as CurrencyTier[]).map((t) => <button key={t || "normal"} className={tier === t ? "on" : ""} onClick={() => setTier(t)}>{t || "Normal"}</button>)}
          </div>
        </div>
        <div className="cr-currency">
          {ACTIONS.map((a) => {
            const act: Action = { kind: a.kind, tier: a.tiered ? tier || undefined : undefined };
            const cur = actionCurrency(act)!;
            const o = plainOdds(a.kind, a.tiered ? tier : "");
            return (
              <button key={a.kind} onClick={() => run({ ...act, omens })} title={cur}>
                {icons[cur] ? <img src={iconUrl(icons[cur])} alt="" /> : <i />}
                <span className="cr-cur-name">{a.tiered && tier ? `${tier} ` : ""}{a.label}</span>
                <span className="cr-cur-meta">
                  {prices[cur] !== undefined && <span>{formatPrice(prices[cur])} div</span>}
                  {o && o.p > 0 && <b title="Chance one use reaches your goal">{pct(o.p)}</b>}
                </span>
              </button>
            );
          })}
        </div>
        <div className="cr-inline">
          <select value={essence} onChange={(e) => setEssence(e.target.value)}>
            <option value="">Essence…</option>
            {essences.map((e) => <option key={e.name}>{e.name}</option>)}
          </select>
          <button disabled={!essence} onClick={() => run({ kind: "essence", item: essence, omens })}>Use</button>
        </div>
        <div className="cr-inline">
          <select value={bone} onChange={(e) => setBone(e.target.value)}>{bones.map((b) => <option key={b}>{b}</option>)}</select>
          <button onClick={() => run({ kind: "desecrate", item: bone, omens })}>Desecrate</button>
          <button disabled={!item.mods.some((m) => m.unrevealed)} onClick={() => run({ kind: "reveal" })}>Reveal</button>
        </div>
        <div className="cr-omen-head">Omens <span className="muted">{omens.length ? `${omens.length} active, used up on the next matching currency` : "click to activate"}</span></div>
        <div className="cr-omens">
          {omenList.map(([o, d]) => (
            <button key={o} className={omens.includes(o) ? "on" : ""} title={d.text} onClick={() => setOmens(omens.includes(o) ? omens.filter((x) => x !== o) : [...omens, o])}>
              {icons[o] && <img src={iconUrl(icons[o])} alt="" />}{o.replace(/^Omen of (the )?/, "")}
            </button>
          ))}
        </div>
        <textarea className="cr-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes: what you're going for, what to watch out for…" />
      </section>

      {/* ---- mods / odds / simulate ---- */}
      <section className="cr-col cr-right">
        <div className="cr-tabs">
          {([["mods", "Mods"], ["odds", `Goal & odds${targets.length ? ` (${hits}/${needN})` : ""}`], ["sim", "Simulate"]] as const).map(([k, l]) => (
            <button key={k} className={panel === k ? "on" : ""} onClick={() => setPanel(k)}>{l}</button>
          ))}
        </div>

        {panel === "mods" && (
          <>
            <div className="cr-inline">
              <input placeholder="Filter mods: life, fire, attack…" value={modQuery} onChange={(e) => setModQuery(e.target.value)} />
            </div>
            <div className="muted small">Chance = odds the next added mod is this one, given what's on the item. Click a row for tiers; click a tier to put it on the item. ☆ adds it to your goal.</div>
            <div className="cr-modtable">
              {(["P", "S"] as const).map((af) => (
                <div key={af} className="cr-modcol">
                  <div className="cr-modcol-head"><span>{af === "P" ? "Prefixes" : "Suffixes"}</span><span>{c.count(item, af)}/3</span></div>
                  {shown.filter((r) => r.affix === af).map((r) => {
                    const ti = isTarget(r);
                    return (
                      <div key={r.key} className={`cr-mg ${r.status}`}>
                        <div className="cr-mg-row" onClick={() => setOpenGroup(openGroup === r.key ? undefined : r.key)}>
                          <button className={`cr-star ${ti >= 0 ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); toggleTarget(r); }} title={ti >= 0 ? "Remove from goal" : "Add to goal"}>{ti >= 0 ? "★" : "☆"}</button>
                          <span className="cr-mg-label">{r.label}</span>
                          {r.current && <span className="cr-mg-cur">T{r.current}</span>}
                          <span className="cr-mg-chance">{r.status === "open" ? pct(r.chance) : r.status === "on-item" ? "on item" : "–"}</span>
                        </div>
                        {openGroup === r.key && (
                          <div className="cr-tiers">
                            {r.tiers.map((t) => (
                              <button key={t.pool.def.id} className={r.current === t.pool.tier ? "cur" : ""} onClick={() => push(undefined, `Added ${t.pool.def.a ?? "mod"} (T${t.pool.tier})`, withMod(c, item, t.pool.def.id, rng))} title="Put this tier on the item">
                                <span className="cr-tier-n">T{t.pool.tier}</span>
                                <span className="cr-tier-name">{t.pool.def.a}</span>
                                <span className="cr-tier-text">{t.pool.def.x.join(" / ")}</span>
                                <span className="cr-tier-l">ilvl {t.pool.def.l}</span>
                                <span className="cr-tier-c">{pct(t.chance)}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </>
        )}

        {panel === "odds" && (
          <>
            {!targets.length && <div className="cr-hint">Star the mods you want in the <button className="linkish" onClick={() => setPanel("mods")}>Mods</button> tab. Then this shows, for every currency, omen and essence, the chance one use gets you there and what that costs on average.</div>}
            {targets.length > 0 && (
              <div className="cr-goal">
                {targets.map((t, i) => {
                  const g = groupOf(t);
                  const got = hasTarget(c, item, t);
                  return (
                    <div key={i} className={`cr-target ${got ? "got" : ""}`}>
                      <span className="cr-target-mark">{got ? "✓" : i + 1}</span>
                      <span className="cr-target-label">{tLabel(t)}<small>{t.affix === "P" ? "prefix" : "suffix"}</small></span>
                      <select value={t.maxTier} onChange={(e) => setTargets(targets.map((x, k) => (k === i ? { ...x, maxTier: +e.target.value } : x)))}>
                        {(g?.tiers ?? []).map((p) => <option key={p.pool.tier} value={p.pool.tier}>{p.pool.tier === 1 ? "T1" : `T${p.pool.tier}+`} · ilvl {p.pool.def.l}</option>)}
                      </select>
                      <button className="cr-icon" onClick={() => removeTarget(i)}>✕</button>
                    </div>
                  );
                })}
                {targets.length > 1 && (
                  <label className="cr-need">Need
                    <select value={need || targets.length} onChange={(e) => setNeed(+e.target.value === targets.length ? 0 : +e.target.value)}>
                      {targets.map((_, k) => <option key={k} value={k + 1}>{k + 1 === targets.length ? `all ${targets.length}` : `any ${k + 1}`}</option>)}
                    </select>
                    of these
                  </label>
                )}
              </div>
            )}
            {targets.length > 0 && goalMet(c, item, goal) && <div className="cr-done">✓ The item has what you asked for.</div>}
            {targets.length > 0 && !goalMet(c, item, goal) && (
              <div className="cr-route">
                <div className="cr-route-head">
                  <span>Best route</span>
                  <label className="cr-lab" title="What a fresh base costs you">base <input type="number" step="0.01" min={0} value={baseCost} onChange={(e) => setBaseCost(+e.target.value)} /> div</label>
                </div>
                {route === null && <div className="muted small">Working it out…</div>}
                {route && Number.isFinite(route.fromHere) && (
                  <>
                    <div className="cr-route-stats">
                      <div><b>{formatPrice(route.fromHere)}</b><span>div expected from here</span></div>
                      <div><b>{formatPrice(route.fromFresh)}</b><span>div from a new base</span></div>
                      {route.costs.length > 0 && <div><b>{formatPrice(route.costs[Math.floor(route.costs.length * 0.9)])}</b><span>div if unlucky (1 in 10)</span></div>}
                    </div>
                    {route.next && (
                      <button className="cr-route-next" onClick={() => route.next!.reset ? reset() : run(route.next!)}>
                        Next: <b>{route.next.reset ? "start over on a new base" : actionLabel(route.next)}</b> <span className="muted">click to do it</span>
                      </button>
                    )}
                    {route.path.length > 1 && (
                      <div className="cr-route-path">
                        <span className="muted small">The plan when rolls go your way (it re-plans after every step):</span>
                        <ol>{route.path.map((p, i) => <li key={i}>{p.label}</li>)}</ol>
                      </div>
                    )}
                    <div className="cr-used">
                      {Object.entries(route.avgUsed).sort((a, b) => b[1] * (prices[b[0]] ?? baseCost) - a[1] * (prices[a[0]] ?? baseCost)).slice(0, 8).map(([k, n]) => (
                        <div key={k}><span>{k}</span><span>{n.toFixed(n < 10 ? 1 : 0)}×</span><span>{k === "New base" ? `${formatPrice(n * baseCost)} div` : prices[k] !== undefined ? `${formatPrice(prices[k] * n)} div` : ""}</span></div>
                      ))}
                    </div>
                    <div className="muted small">Exact maths over the item's possible states, re-planned after every step: it picks whatever is cheapest on average from where you are, including starting over. Leaves out essences, desecration and fracturing (use Simulate for those).{route.unpriced.length ? ` No price for ${route.unpriced.slice(0, 4).join(", ")}, so they're not used.` : ""}</div>
                  </>
                )}
                {route && !Number.isFinite(route.fromHere) && <div className="muted small">No route with priced currency reaches this from here. Try a lower tier, another base or a higher item level.</div>}
              </div>
            )}
            {odds && (
              <div className="cr-oddtable">
                <div className="cr-odd head"><span>From this item, one use of</span><span>Done</span><span>Closer</span><span>Loses</span><span>Avg cost</span></div>
                {odds.map((o, i) => (
                  <div key={i} className={`cr-odd ${i === 0 && o.p > 0 ? "best" : ""}`}>
                    <span className="cr-odd-name">
                      {icons[o.label] && <img src={iconUrl(icons[o.label])} alt="" />}
                      {actionLabel(o.action)}
                    </span>
                    <span><b>{pct(o.p)}</b></span>
                    <span>{pct(o.closer)}</span>
                    <span className={o.loses > 0 ? "down" : "muted"}>{o.loses > 0 ? pct(o.loses) : "–"}</span>
                    <span title={o.costPerHit === undefined && o.costPerStep !== undefined ? "Average cost to get one wanted mod closer" : undefined}>{o.costPerHit !== undefined ? `${formatPrice(o.costPerHit)} div` : o.costPerStep !== undefined ? <span className="muted">{formatPrice(o.costPerStep)} / step</span> : o.price === undefined ? "no price" : "–"}</span>
                  </div>
                ))}
                {!odds.length && <div className="muted small pad">No single currency gets closer from here. Try adding mods first, or a different base.</div>}
                <div className="muted small">Done = reaches your goal. Closer = hits at least one more wanted mod. Loses = removes a wanted mod you had. Avg cost = price ÷ chance of finishing, if you could keep trying from this item; "/ step" = price ÷ chance of getting closer.</div>
              </div>
            )}
          </>
        )}

        {panel === "sim" && (
          <>
            <div className="cr-inline">
              <button onClick={fromHistory} disabled={pos === 0}>Use my bench steps</button>
              <button onClick={() => setSteps([...steps, { action: { kind: "chaos" }, onFail: "continue" }])}>Add step</button>
            </div>
            {steps.map((s, i) => (
              <div key={i} className="cr-step">
                <span className="cr-step-n">{i + 1}</span>
                <select value={s.action.kind} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, action: { kind: e.target.value as ActionKind, item: e.target.value === "essence" ? essences[0]?.name : e.target.value === "desecrate" ? bone : undefined } } : x)))}>
                  {ACTIONS.map((a) => <option key={a.kind} value={a.kind}>{a.label}</option>)}
                  <option value="essence">Essence</option>
                  <option value="desecrate">Desecrate</option>
                  <option value="reveal">Reveal</option>
                </select>
                {ACTIONS.find((a) => a.kind === s.action.kind)?.tiered && (
                  <select value={s.action.tier ?? ""} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, action: { ...x.action, tier: (e.target.value || undefined) as CurrencyTier } } : x)))}>
                    <option value="">Normal</option><option>Greater</option><option>Perfect</option>
                  </select>
                )}
                {s.action.kind === "essence" && (
                  <select value={s.action.item} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, action: { ...x.action, item: e.target.value } } : x)))}>
                    {essences.map((e) => <option key={e.name}>{e.name}</option>)}
                  </select>
                )}
                {s.action.kind === "desecrate" && (
                  <select value={s.action.item} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, action: { ...x.action, item: e.target.value } } : x)))}>
                    {bones.map((b) => <option key={b}>{b}</option>)}
                  </select>
                )}
                <select value={s.action.omens?.[0] ?? ""} title="Omen" onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, action: { ...x.action, omens: e.target.value ? [e.target.value] : undefined } } : x)))}>
                  <option value="">no omen</option>
                  {omenList.filter(([, d]) => d.action === s.action.kind).map(([o]) => <option key={o} value={o}>{o.replace(/^Omen of /, "")}</option>)}
                </select>
                <span className="cr-check">
                  {targets.map((t, ti) => (
                    <label key={ti} title={`Must have: ${tLabel(t)}`}>
                      <input type="checkbox" checked={!!s.check?.includes(ti)} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, check: e.target.checked ? [...(x.check ?? []), ti] : x.check?.filter((v) => v !== ti) } : x)))} />
                      {ti + 1}
                    </label>
                  ))}
                </span>
                {!!s.check?.length && (
                  <select value={s.onFail ?? "continue"} onChange={(e) => setSteps(steps.map((x, k) => (k === i ? { ...x, onFail: e.target.value as RecipeStep["onFail"] } : x)))}>
                    <option value="repeat">else repeat</option>
                    <option value="restart">else new base</option>
                    <option value="continue">else carry on</option>
                  </select>
                )}
                <button className="cr-icon" onClick={() => setSteps(steps.filter((_, k) => k !== i))}>✕</button>
              </div>
            ))}
            {!steps.length && <div className="cr-hint">Craft on the bench and press "Use my bench steps", or add steps. Tick the goal mods (1, 2…) a step must hit and choose what happens when it misses: repeat it (Chaos spam), start over on a new base, or carry on.</div>}
            <div className="cr-inline">
              <label className="cr-lab">Base <input type="number" step="0.01" min={0} value={baseCost} onChange={(e) => setBaseCost(+e.target.value)} /> div</label>
              <select value={runs} onChange={(e) => setRuns(+e.target.value)}>{[200, 1000, 5000].map((n) => <option key={n} value={n}>{n} runs</option>)}</select>
              <span className="spacer" />
              <button className="primary" disabled={!steps.length || !targets.length || running} onClick={runSim}>{running ? "Simulating…" : "Simulate"}</button>
            </div>
            {!targets.length && <div className="muted small">Star the mods you want first (Mods tab).</div>}
            {sim && <SimResult sim={sim} prices={prices} />}
            <div className="cr-sub-head">Saved crafts</div>
            <div className="cr-inline">
              <input placeholder="Name this craft" value={name} onChange={(e) => setName(e.target.value)} />
              <button onClick={save}>Save</button>
              <button onClick={share}>Share link</button>
            </div>
            {saved.map((s) => (
              <div key={s.name} className="cr-saved">
                <button className="linkish" onClick={() => load(s)}>{s.name}</button>
                <span className="muted small">{s.base} · {s.targets.length} mods · {s.steps.length} steps</span>
                <button className="cr-icon" onClick={() => { const l = saved.filter((x) => x !== s); setSaved(l); localStorage.setItem(SAVED, JSON.stringify(l)); }}>✕</button>
              </div>
            ))}
          </>
        )}
        <p className="cr-note">
          Mods, tiers and item levels come from game data ({c.data.source}). GGG doesn't publish how often each mod rolls, so chances are estimates
          (each tier 0.7× as common as the one below). Use them to compare options rather than as exact numbers.
        </p>
      </section>
    </div></div>
  );
}

function SimResult({ sim, prices }: { sim: SimSummary; prices: Record<string, number> }) {
  const bins = 24;
  const max = sim.costs[Math.floor(sim.costs.length * 0.95)] ?? 0;
  const hist = Array.from({ length: bins }, () => 0);
  for (const x of sim.costs) hist[Math.min(bins - 1, Math.floor((x / (max || 1)) * bins))]++;
  const top = Math.max(1, ...hist);
  return (
    <div className="cr-sim">
      <div className="cr-sim-head">
        <div><b>{(sim.successRate * 100).toFixed(sim.successRate < 0.995 ? 1 : 0)}%</b><span>succeed</span></div>
        <div><b>{formatPrice(sim.p50)}</b><span>typical div</span></div>
        <div><b>{formatPrice(sim.p90)}</b><span>unlucky div</span></div>
        <div><b>{sim.avgBases.toFixed(1)}</b><span>bases</span></div>
      </div>
      <div className="cr-hist" title="Spread of costs across successful runs">
        {hist.map((h, i) => <span key={i} style={{ height: `${(h / top) * 100}%` }} />)}
      </div>
      <div className="muted small">Lucky runs (1 in 10) cost under {formatPrice(sim.p10)} div; the middle half {formatPrice(sim.p50)} to {formatPrice(sim.p75)} div. Unlucky = 9 in 10 cost less.</div>
      <div className="cr-used">
        {Object.entries(sim.avgUsed).sort((a, b) => b[1] * (prices[b[0]] ?? 0) - a[1] * (prices[a[0]] ?? 0)).map(([k, n]) => (
          <div key={k}><span>{k}</span><span>{n.toFixed(n < 10 ? 1 : 0)}×</span><span>{prices[k] !== undefined ? `${formatPrice(prices[k] * n)} div` : "no price"}</span></div>
        ))}
      </div>
      {sim.unpriced.length > 0 && <div className="muted small">No current price for {sim.unpriced.join(", ")}, so they count as free.</div>}
      {sim.successRate < 1 && <div className="muted small">Runs that gave up (after 2,000 bases or 5,000 steps) aren't in the costs.</div>}
    </div>
  );
}
