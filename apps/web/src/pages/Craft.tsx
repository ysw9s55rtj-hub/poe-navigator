// Crafting bench and simulator: try currencies on a base by hand, set the mods you want, and run a
// recipe thousands of times to see what it typically costs at today's prices.

import { useEffect, useMemo, useState } from "react";
import {
  BONES, Crafter, OMENS, actionCurrency, actionLabel, formatPrice, hasTarget, hitChance, modText, seededRng, simulate,
  type Action, type ActionKind, type CraftData, type CraftItem, type CurrencyTier, type PoolMod, type Recipe, type RecipeStep, type SimSummary, type Target,
} from "@poe-nav/core";
import { useAllPrices } from "../hooks";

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

/** price in divines by item name, from every exchange category */
function usePriceMap() {
  const prices = useAllPrices();
  return useMemo(() => {
    const m: Record<string, number> = {};
    for (const o of prices.data) for (const it of o.items) if (!it.baseType && m[it.name] === undefined) m[it.name] = it.value;
    return m;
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
const ADDS: ActionKind[] = ["transmute", "augment", "regal", "exalt"];
const groupLabel = (p: PoolMod) => p.def.x.map((l) => l.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, "#")).join(" / ");
const RARITY_COLOR = { Normal: "#c8c8c8", Magic: "#8888ff", Rare: "#ffff77" };

function ItemCard({ c, item }: { c: Crafter; item: CraftItem }) {
  const b = c.bases.get(item.base);
  const mods = [...item.mods].sort((x, y) => (c.affixOf(x) === "P" ? 0 : 1) - (c.affixOf(y) === "P" ? 0 : 1));
  return (
    <div className="cr-item">
      <div className="cr-item-name" style={{ color: RARITY_COLOR[item.rarity] }}>{item.rarity === "Normal" ? item.base : `${item.rarity} ${item.base}`}</div>
      <div className="muted small">{b?.cls}{b?.sub ? ` · ${b.sub}` : ""} · item level {item.ilvl}{item.corrupted ? " · corrupted" : ""}</div>
      <div className="cr-mods">
        {!mods.length && <div className="muted small">No modifiers.</div>}
        {mods.map((m, i) => {
          if (m.unrevealed) return <div key={i} className="cr-mod desecrated"><span className="cr-tag">{m.affix === "P" ? "P" : "S"} ?</span> Unrevealed desecrated {m.affix === "P" ? "prefix" : "suffix"}{m.lord ? ` (${m.lord})` : ""}</div>;
          const def = c.byId.get(m.id);
          const p = c.tierOf(item, m.id);
          return (
            <div key={i} className={`cr-mod ${m.fractured ? "fractured" : ""} ${m.desecrated ? "desecrated" : ""} ${m.essence ? "essence" : ""}`} title={`${def?.a ?? ""} · ${def?.g} · level ${def?.l}`}>
              <span className="cr-tag">{def?.t ?? "?"}{p ? ` T${p.tier}` : ""}</span>
              {def ? modText(def, m.values).join(" / ") : m.id}
              {m.fractured && <span className="cr-badge">fractured</span>}
              {m.essence && <span className="cr-badge">essence</span>}
              {m.desecrated && <span className="cr-badge">desecrated</span>}
            </div>
          );
        })}
      </div>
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

function Bench({ c }: { c: Crafter }) {
  const prices = usePriceMap();
  const initial = useMemo<SavedCraft | undefined>(() => {
    const m = /craft=([^&]+)/.exec(location.hash);
    return m ? decode(m[1]) : undefined;
  }, []);
  const [cls, setCls] = useState(() => c.bases.get(initial?.base ?? "")?.cls ?? "Ring");
  const [base, setBase] = useState(initial?.base ?? c.data.bases.find((b) => b.cls === "Ring")!.name);
  const [ilvl, setIlvl] = useState(initial?.ilvl ?? 82);
  const [baseQuery, setBaseQuery] = useState("");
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
  const [steps, setSteps] = useState<RecipeStep[]>(initial?.steps ?? []);
  const [baseCost, setBaseCost] = useState(initial?.baseCost ?? 0);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [name, setName] = useState(initial?.name ?? "");
  const [saved, setSaved] = useState<SavedCraft[]>(readSaved);
  const [runs, setRuns] = useState(1000);
  const [sim, setSim] = useState<SimSummary>();
  const [running, setRunning] = useState(false);

  const classes = useMemo(() => [...new Set(c.data.bases.map((b) => b.cls))].sort(), [c]);
  const bases = useMemo(() => {
    const q = baseQuery.trim().toLowerCase();
    return c.data.bases.filter((b) => b.cls === cls && (!q || b.name.toLowerCase().includes(q))).sort((a, b) => b.lvl - a.lvl);
  }, [c, cls, baseQuery]);

  const reset = (b = base, l = ilvl) => {
    setHistory([{ label: "New item", item: { base: b, ilvl: l, rarity: "Normal", mods: [] } }]);
    setPos(0);
    setChoices(undefined);
    setMsg(undefined);
  };
  const pickBase = (b: string) => { setBase(b); reset(b, ilvl); setSim(undefined); };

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
    // omens are used up, like in the game
    if (used.length) setOmens((o) => o.filter((x) => !used.includes(x)));
  };
  const reveal = (id: string) => {
    const next = c.reveal(item, id, rng);
    push({ kind: "reveal" }, `Revealed ${c.byId.get(id)?.a ?? "desecrated mod"}`, next);
    setChoices(undefined);
  };

  // what can roll, grouped, for picking targets
  const pool = useMemo(() => c.pool({ base, ilvl, rarity: "Rare", mods: [] }), [c, base, ilvl]);
  const groups = useMemo(() => {
    const m = new Map<string, PoolMod[]>();
    for (const p of pool) m.set(`${p.def.t}:${p.def.g}`, [...(m.get(`${p.def.t}:${p.def.g}`) ?? []), p]);
    const total = { P: 0, S: 0 } as Record<string, number>;
    for (const p of pool) total[p.def.t!] += p.weight;
    return [...m.entries()]
      .map(([k, list]) => {
        list.sort((a, b) => a.tier - b.tier);
        return { key: k, affix: list[0].def.t!, group: list[0].def.g, label: groupLabel(list[0]), tiers: list, share: list.reduce((a, p) => a + p.weight, 0) / total[list[0].def.t!] };
      })
      .sort((a, b) => a.affix.localeCompare(b.affix) || a.label.localeCompare(b.label));
  }, [pool]);
  const [targetPick, setTargetPick] = useState("");

  const essences = useMemo(() => {
    const b = c.bases.get(base)!;
    return c.data.essences.filter((e) => e.mods[b.cls] || (b.sub && e.mods[b.sub])).sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
  }, [c, base]);
  const bones = Object.keys(BONES);

  const nextOdds = useMemo(() => {
    if (!targets.length) return [];
    return ADDS.map((k) => {
      const a: Action = { kind: k, tier: tier || undefined };
      const probe = c.apply(item, a, seededRng(1));
      if (!probe.ok) return undefined;
      const minLevel = tier ? (k === "transmute" || k === "augment" ? (tier === "Greater" ? 55 : 70) : tier === "Greater" ? 35 : 50) : undefined;
      const virtual: CraftItem = k === "transmute" ? { ...item, rarity: "Magic" } : k === "regal" ? { ...item, rarity: "Rare" } : item;
      const side = omens.includes("Omen of Sinistral Exaltation") && k === "exalt" ? "P" : omens.includes("Omen of Dextral Exaltation") && k === "exalt" ? "S" : undefined;
      return { label: actionCurrency(a)!, p: hitChance(c, item, targets, c.candidates(virtual, { minLevel, affix: side })) };
    }).filter(Boolean) as { label: string; p: number }[];
  }, [c, item, targets, tier, omens]);

  const recipe = (): Recipe => ({ base, ilvl, targets, steps, baseCost });
  const runSim = () => {
    setRunning(true);
    setTimeout(() => {
      setSim(simulate(c, recipe(), { runs, seed: Date.now() % 1e9, prices }));
      setRunning(false);
    }, 20);
  };
  const fromHistory = () =>
    setSteps(history.slice(1, pos + 1).filter((h) => h.action && h.action.kind !== "reveal").map((h) => ({ action: h.action!, onFail: "continue" })));

  const current: SavedCraft = { name: name || `${base} craft`, base, ilvl, targets, steps, baseCost, notes };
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

  const omenList = Object.entries(OMENS);
  const tLabel = (t: Target) => groups.find((g) => g.group === t.group && g.affix === t.affix)?.label ?? t.group;

  return (
    <div className="page single wide"><div className="cr">
      <section className="cr-col">
        <h3>Item</h3>
        <div className="toolbar">
          <select value={cls} onChange={(e) => { setCls(e.target.value); const first = c.data.bases.filter((b) => b.cls === e.target.value).sort((a, b) => b.lvl - a.lvl)[0]; if (first) pickBase(first.name); }}>
            {classes.map((x) => <option key={x}>{x}</option>)}
          </select>
          <label>Item level <input type="number" min={1} max={86} value={ilvl} onChange={(e) => { const v = Math.max(1, Math.min(86, +e.target.value || 1)); setIlvl(v); reset(base, v); }} /></label>
        </div>
        <input placeholder="Find a base…" value={baseQuery} onChange={(e) => setBaseQuery(e.target.value)} />
        <div className="cr-bases">
          {bases.slice(0, 80).map((b) => (
            <button key={b.name} className={b.name === base ? "sel" : ""} onClick={() => pickBase(b.name)}>
              <span>{b.name}</span><small className="muted">{b.sub ?? ""} · lvl {b.lvl}</small>
            </button>
          ))}
        </div>
        <ItemCard c={c} item={item} />
        {choices && (
          <div className="cr-choices">
            <div className="muted small">Pick one of these desecrated mods:</div>
            {choices.map((id) => <button key={id} onClick={() => reveal(id)}>{modText(c.byId.get(id)!).join(" / ")}</button>)}
          </div>
        )}
      </section>

      <section className="cr-col">
        <h3>Bench</h3>
        <div className="seg small-seg">
          {(["", "Greater", "Perfect"] as CurrencyTier[]).map((t) => <button key={t || "normal"} className={tier === t ? "active" : ""} onClick={() => setTier(t)}>{t || "Normal"}</button>)}
        </div>
        <div className="cr-currency">
          {ACTIONS.map((a) => (
            <button key={a.kind} onClick={() => run({ kind: a.kind, tier: a.tiered ? tier || undefined : undefined, omens })} title={actionCurrency({ kind: a.kind, tier: a.tiered ? tier : undefined })}>
              {a.tiered && tier ? `${tier} ` : ""}{a.label}
              {prices[actionCurrency({ kind: a.kind, tier: a.tiered ? tier : undefined }) ?? ""] !== undefined && (
                <small className="muted"> {formatPrice(prices[actionCurrency({ kind: a.kind, tier: a.tiered ? tier : undefined })!])} div</small>
              )}
            </button>
          ))}
        </div>
        <div className="toolbar">
          <select value={essence} onChange={(e) => setEssence(e.target.value)}>
            <option value="">Essence…</option>
            {essences.map((e) => <option key={e.name}>{e.name}</option>)}
          </select>
          <button disabled={!essence} onClick={() => run({ kind: "essence", item: essence, omens })}>Apply</button>
        </div>
        <div className="toolbar">
          <select value={bone} onChange={(e) => setBone(e.target.value)}>{bones.map((b) => <option key={b}>{b}</option>)}</select>
          <button onClick={() => run({ kind: "desecrate", item: bone, omens })}>Desecrate</button>
          <button disabled={!item.mods.some((m) => m.unrevealed)} onClick={() => run({ kind: "reveal" })}>Reveal</button>
        </div>
        <details className="cr-omens">
          <summary>Omens {omens.length ? `(${omens.length} active)` : ""}</summary>
          {omenList.map(([o, d]) => (
            <label key={o} className="check" title={d.text}>
              <input type="checkbox" checked={omens.includes(o)} onChange={(e) => setOmens(e.target.checked ? [...omens, o] : omens.filter((x) => x !== o))} />
              {o.replace(/^Omen of /, "")} <span className="muted small">{d.text}</span>
            </label>
          ))}
        </details>
        {msg && <div className="lf-status info">{msg}</div>}
        {nextOdds.length > 0 && (
          <div className="cr-odds">
            <b>Chance the next roll hits a missing target</b>
            {nextOdds.map((o) => <div key={o.label}><span>{o.label}</span><span>{(o.p * 100).toFixed(o.p < 0.01 ? 2 : 1)}%</span></div>)}
          </div>
        )}
        <h4>History</h4>
        <div className="toolbar">
          <button disabled={pos === 0} onClick={() => { setPos(pos - 1); setChoices(undefined); }}>◀ Back</button>
          <button disabled={pos >= history.length - 1} onClick={() => setPos(pos + 1)}>Forward ▶</button>
          <button onClick={() => reset()}>New item</button>
        </div>
        <ol className="cr-history">
          {history.map((h, i) => (
            <li key={i} className={i === pos ? "sel" : i > pos ? "future" : ""} onClick={() => setPos(i)}>{h.label}</li>
          ))}
        </ol>
        <h4>Notes</h4>
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What you're going for, what to watch out for…" />
      </section>

      <section className="cr-col">
        <h3>Goal and simulation</h3>
        <div className="toolbar">
          <select value={targetPick} onChange={(e) => setTargetPick(e.target.value)}>
            <option value="">Add a mod you want…</option>
            <optgroup label="Prefixes">{groups.filter((g) => g.affix === "P").map((g) => <option key={g.key} value={g.key}>{g.label} ({(g.share * 100).toFixed(1)}%)</option>)}</optgroup>
            <optgroup label="Suffixes">{groups.filter((g) => g.affix === "S").map((g) => <option key={g.key} value={g.key}>{g.label} ({(g.share * 100).toFixed(1)}%)</option>)}</optgroup>
          </select>
          <button disabled={!targetPick} onClick={() => { const g = groups.find((x) => x.key === targetPick)!; setTargets([...targets.filter((t) => !(t.group === g.group && t.affix === g.affix)), { group: g.group, affix: g.affix, maxTier: Math.min(2, g.tiers.length) }]); setTargetPick(""); }}>Add</button>
        </div>
        {targets.map((t, i) => {
          const g = groups.find((x) => x.group === t.group && x.affix === t.affix);
          return (
            <div key={i} className="cr-target">
              <span className={hasTarget(c, item, t) ? "up" : ""}>{hasTarget(c, item, t) ? "✓ " : ""}{tLabel(t)}</span>
              <select value={t.maxTier} onChange={(e) => setTargets(targets.map((x, k) => (k === i ? { ...x, maxTier: +e.target.value } : x)))}>
                {(g?.tiers ?? []).map((p) => <option key={p.tier} value={p.tier}>{p.tier === 1 ? "T1 only" : `T${p.tier} or better`} (lvl {p.def.l})</option>)}
              </select>
              <button onClick={() => { setTargets(targets.filter((_, k) => k !== i)); setSteps(steps.map((s) => ({ ...s, check: s.check?.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)) }))); }}>✕</button>
            </div>
          );
        })}

        <h4>Recipe</h4>
        <div className="toolbar">
          <button onClick={fromHistory} disabled={pos === 0}>Use my bench steps</button>
          <button onClick={() => setSteps([...steps, { action: { kind: "chaos" }, onFail: "continue" }])}>Add step</button>
        </div>
        {steps.map((s, i) => (
          <div key={i} className="cr-step">
            <span className="muted">{i + 1}.</span>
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
              {targets.length > 0 && <span className="muted small">needs</span>}
              {targets.map((t, ti) => (
                <label key={ti} className="check small" title={tLabel(t)}>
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
            <button onClick={() => setSteps(steps.filter((_, k) => k !== i))}>✕</button>
          </div>
        ))}
        {!steps.length && <p className="muted small">Add steps, or craft on the bench and press "Use my bench steps". Tick the targets a step must hit, then choose what happens when it misses: repeat it (Chaos spam), start over on a new base, or carry on.</p>}
        <div className="toolbar">
          <label>Base costs <input type="number" step="0.01" min={0} value={baseCost} onChange={(e) => setBaseCost(+e.target.value)} /> div</label>
          <label>Runs <select value={runs} onChange={(e) => setRuns(+e.target.value)}>{[200, 1000, 5000].map((n) => <option key={n}>{n}</option>)}</select></label>
          <button className="primary" disabled={!steps.length || !targets.length || running} onClick={runSim}>{running ? "Simulating…" : "Simulate"}</button>
        </div>
        {sim && <SimResult sim={sim} prices={prices} />}

        <h4>Saved crafts</h4>
        <div className="toolbar">
          <input placeholder="Name this craft" value={name} onChange={(e) => setName(e.target.value)} />
          <button onClick={save}>Save</button>
          <button onClick={share}>Copy share link</button>
        </div>
        {saved.map((s) => (
          <div key={s.name} className="cr-saved">
            <button className="link" onClick={() => load(s)}>{s.name}</button>
            <span className="muted small">{s.base} · {s.targets.length} targets · {s.steps.length} steps</span>
            <button onClick={() => { const l = saved.filter((x) => x !== s); setSaved(l); localStorage.setItem(SAVED, JSON.stringify(l)); }}>✕</button>
          </div>
        ))}
        <p className="muted small cr-note">
          Which mods can roll, at which item level and tier, comes from game data. How likely each one is, is an estimate: GGG doesn't publish
          mod weights, so each tier is assumed to be 0.7× as common as the one below it. Use costs to compare recipes rather than as exact numbers.
          Data: {c.data.source} ({c.data.built}).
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
        <div><b>{(sim.successRate * 100).toFixed(sim.successRate < 0.995 ? 1 : 0)}%</b><span className="muted small">of {sim.runs} runs succeed</span></div>
        <div><b>{formatPrice(sim.p50)} div</b><span className="muted small">typical cost (median)</span></div>
        <div><b>{formatPrice(sim.p90)} div</b><span className="muted small">unlucky (9 in 10 cost less)</span></div>
        <div><b>{sim.avgBases.toFixed(1)}</b><span className="muted small">bases used on average</span></div>
      </div>
      <div className="cr-hist" title="Spread of costs across successful runs">
        {hist.map((h, i) => <span key={i} style={{ height: `${(h / top) * 100}%` }} />)}
      </div>
      <div className="muted small">Lucky runs (1 in 10) cost under {formatPrice(sim.p10)} div; the middle half cost {formatPrice(sim.p50)} to {formatPrice(sim.p75)} div.</div>
      <table className="prices cr-used">
        <thead><tr><th>Used per craft (average)</th><th>Count</th><th>Each</th><th>Total</th></tr></thead>
        <tbody>
          {Object.entries(sim.avgUsed).sort((a, b) => b[1] * (prices[b[0]] ?? 0) - a[1] * (prices[a[0]] ?? 0)).map(([k, n]) => (
            <tr key={k}><td>{k}</td><td>{n.toFixed(n < 10 ? 1 : 0)}</td><td>{prices[k] !== undefined ? `${formatPrice(prices[k])} div` : "no price"}</td><td>{prices[k] !== undefined ? `${formatPrice(prices[k] * n)} div` : ""}</td></tr>
          ))}
        </tbody>
      </table>
      {sim.unpriced.length > 0 && <div className="muted small">No current price for {sim.unpriced.join(", ")}, so they count as free.</div>}
      {sim.successRate < 1 && <div className="muted small">Runs that gave up (after 2,000 bases or 5,000 steps) aren't in the costs.</div>}
    </div>
  );
}
