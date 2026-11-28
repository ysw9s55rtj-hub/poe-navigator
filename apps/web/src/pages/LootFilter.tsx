// Loot filter editor, item first: find an item (or scan the ones on screen), see it exactly as your
// filter shows it, and click to restyle or hide it. Changes are kept as overrides on top of the base
// filter, either for this filter or for every filter ("master"), so a fresh NeverSink download
// never loses them.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  DEFAULT_TIERS, applyAutoTiers, applyOverrides, buildAutoTiers, conditionValues, defaultTextColor, filterCatalog, filterClasses,
  getStyle, isAction, matchFilter, matchScannedText, parseFilter, parseItemText, serializeFilter,
  type BlockStyle, type FilterFile, type FilterItem, type FilterMatch, type FilterRarity, type Override, type Rgba, type TierDef,
} from "@poe-nav/core";
import { useAllPrices, useLeague } from "../hooks";
import { desktop } from "../desktop";

// ---- storage ----
const K = {
  imported: "lootfilter:text",
  importedName: "lootfilter:text:name",
  source: "lootfilter:source",
  local: (src: string) => `lootfilter:local:${src}`,
  master: "lootfilter:master",
  legacy: "lootfilter:overrides",
  prefs: "lootfilter:prefs",
  loot: "lootfilter:loot",
  out: "lootfilter:out",
};
const read = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
};
const write = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

interface Prefs {
  applyMaster: boolean;
  holdAlt: boolean;
  autoArea: boolean;
  areaLevel: number;
  tiersOn: boolean;
  tierMins: number[];
  autoSave: boolean;
  scope: "filter" | "master";
}
const DEFAULT_PREFS: Prefs = {
  applyMaster: true, holdAlt: true, autoArea: true, areaLevel: 65, tiersOn: false,
  tierMins: DEFAULT_TIERS.map((t) => t.min), autoSave: true, scope: "filter",
};

interface LootEntry { baseType: string; itemClass?: string; rarity?: FilterRarity; stackSize?: number }
interface Overrides { local: Override[]; master: Override[] }

// the overrides written before master overrides existed become master overrides
function initialMaster(): Override[] {
  const m = read<Override[] | null>(K.master, null);
  if (m) return m;
  return read<Override[]>(K.legacy, []);
}

// ---- undo / redo ----
function useHistory<T>(init: () => T) {
  const [h, setH] = useState(() => ({ past: [] as T[], now: init(), future: [] as T[] }));
  return {
    now: h.now,
    set: (fn: (t: T) => T) => setH((s) => ({ past: [...s.past.slice(-99), s.now], now: fn(s.now), future: [] })),
    reset: (t: T) => setH({ past: [], now: t, future: [] }),
    undo: () => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past[s.past.length - 1], future: [s.now, ...s.future] } : s)),
    redo: () => setH((s) => (s.future.length ? { past: [...s.past, s.now], now: s.future[0], future: s.future.slice(1) } : s)),
    canUndo: h.past.length > 0,
    canRedo: h.future.length > 0,
  };
}

// ---- drawing labels the way the game does ----
const css = (c?: Rgba, fallback = "transparent") => (c ? `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(2)})` : fallback);
const hex = (c?: Rgba) => (c ? "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("") : "#000000");
const fromHex = (h: string, a = 255): Rgba => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16), a });
const GAME_COLORS: Record<string, string> = {
  Red: "#ff4040", Green: "#40d040", Blue: "#4080ff", Brown: "#a0703a", White: "#ffffff", Yellow: "#ffe040",
  Cyan: "#40e0e0", Grey: "#a0a0a0", Orange: "#ff9020", Pink: "#ff80c0", Purple: "#b060ff",
};
const SHAPE_GLYPH: Record<string, string> = {
  Circle: "●", Diamond: "◆", Hexagon: "⬢", Square: "■", Star: "★", Triangle: "▲", Cross: "✚", Moon: "☾",
  Raindrop: "⬮", Kite: "⬧", Pentagon: "⬟", UpsideDownHouse: "⌂",
};
const BEAMS = ["", ...Object.keys(GAME_COLORS)];
const SHAPES = Object.keys(SHAPE_GLYPH);

function Label({ item, match, scale = 1, title }: { item: FilterItem; match: FilterMatch; scale?: number; title?: string }) {
  const s = match.style;
  const size = Math.round(Math.max(11, Math.min(26, 8 + ((s.fontSize ?? 32) / 45) * 16)) * scale);
  const hidden = match.visibility === "Hide";
  return (
    <span
      className={`lf-label ${hidden ? "hidden" : ""} ${match.visibility === "Minimal" ? "minimal" : ""}`}
      title={title}
      style={{
        color: css(s.text, css(defaultTextColor(item))),
        background: css(s.background, "rgba(0,0,0,0.72)"),
        borderColor: css(s.border, "transparent"),
        fontSize: size,
      }}
    >
      {item.stackSize && item.stackSize > 1 ? `${item.stackSize}x ` : ""}
      {item.baseType}
    </span>
  );
}

function Extras({ style }: { style: BlockStyle }) {
  return (
    <span className="lf-extras">
      {style.beam && <span title={`${style.beam} light beam`} className="lf-beam" style={{ background: GAME_COLORS[style.beam] ?? "#fff" }} />}
      {style.icon && <span title={`Map icon: ${style.icon.color} ${style.icon.shape}`} style={{ color: GAME_COLORS[style.icon.color] ?? "#fff" }}>{SHAPE_GLYPH[style.icon.shape] ?? "●"}</span>}
      {style.sound && <span title={`Alert sound ${style.sound.id}`}>♪{style.sound.id}</span>}
    </span>
  );
}

function ColorInput({ label, value, onChange }: { label: string; value?: Rgba; onChange: (c?: Rgba) => void }) {
  return (
    <label className="fl-color">
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked ? value ?? { r: 255, g: 255, b: 255, a: 255 } : undefined)} />
      {label}
      <input type="color" disabled={!value} value={hex(value)} onChange={(e) => onChange(fromHex(e.target.value, value?.a ?? 255))} />
    </label>
  );
}

function StyleEditor({ style, onChange }: { style: BlockStyle; onChange: (s: BlockStyle) => void }) {
  return (
    <div className="fl-style">
      <label>Size <input type="range" min={18} max={45} value={style.fontSize ?? 32} onChange={(e) => onChange({ ...style, fontSize: +e.target.value })} /> {style.fontSize ?? 32}</label>
      <ColorInput label="Text" value={style.text} onChange={(text) => onChange({ ...style, text })} />
      <ColorInput label="Border" value={style.border} onChange={(border) => onChange({ ...style, border })} />
      <ColorInput label="Background" value={style.background} onChange={(background) => onChange({ ...style, background })} />
      <label>Sound
        <select value={style.sound?.id ?? ""} onChange={(e) => onChange({ ...style, sound: e.target.value ? { id: e.target.value, volume: style.sound?.volume ?? 300 } : undefined })}>
          <option value="">none</option>
          {Array.from({ length: 16 }, (_, i) => <option key={i} value={String(i + 1)}>{i + 1}</option>)}
        </select>
      </label>
      <label>Beam
        <select value={style.beam ?? ""} onChange={(e) => onChange({ ...style, beam: e.target.value || undefined })}>
          {BEAMS.map((b) => <option key={b} value={b}>{b || "none"}</option>)}
        </select>
      </label>
      <label>Map icon
        <select value={style.icon?.color ?? ""} onChange={(e) => onChange({ ...style, icon: e.target.value ? { size: style.icon?.size ?? 1, color: e.target.value, shape: style.icon?.shape ?? "Circle" } : undefined })}>
          <option value="">none</option>
          {BEAMS.filter(Boolean).map((c) => <option key={c}>{c}</option>)}
        </select>
        {style.icon && (
          <select value={style.icon.shape} onChange={(e) => onChange({ ...style, icon: { ...style.icon!, shape: e.target.value } })}>
            {SHAPES.map((s) => <option key={s} value={s}>{SHAPE_GLYPH[s]} {s}</option>)}
          </select>
        )}
      </label>
    </div>
  );
}

// ---- the page ----
export function LootFilterPage() {
  const { league } = useLeague();
  const prices = useAllPrices();
  const [prefs, setPrefsRaw] = useState<Prefs>(() => ({ ...DEFAULT_PREFS, ...read<Partial<Prefs>>(K.prefs, {}) }));
  const setPrefs = (p: Partial<Prefs>) => setPrefsRaw((x) => ({ ...x, ...p }));
  // bumped by your own edits; auto-save only runs after one
  const [touched, setTouched] = useState(0);
  const touch = () => setTouched((t) => t + 1);
  useEffect(() => write(K.prefs, prefs), [prefs]);

  // where the base filter comes from: "imported" or "game:<file name>"
  const [sources, setSources] = useState<{ id: string; label: string }[]>([]);
  const [source, setSource] = useState<string>(() => localStorage.getItem(K.source) ?? "imported");
  const [baseText, setBaseText] = useState("");
  const [outName, setOutName] = useState(() => localStorage.getItem(K.out) ?? "POE Navigator");
  const [status, setStatus] = useState<{ kind: "ok" | "err" | "info"; text: string }>();
  const ov = useHistory<Overrides>(() => ({ local: read(K.local(source), []), master: initialMaster() }));

  const refreshSources = async () => {
    const list: { id: string; label: string }[] = [];
    if (desktop) {
      for (const f of await desktop.listFilters()) {
        const own = f.name.replace(/\.filter$/i, "") === outName;
        list.push({ id: `game:${f.name}`, label: f.name.replace(/\.filter$/i, "") + (own ? " (saved by POE Navigator)" : "") });
      }
    }
    if (localStorage.getItem(K.imported) !== null) list.push({ id: "imported", label: `Imported: ${localStorage.getItem(K.importedName) ?? "filter"}` });
    list.push({ id: "blank", label: "Blank (only your changes and price tiers)" });
    setSources(list);
    // the remembered filter may have been deleted: fall back to the newest one
    setSource((cur) => (list.some((x) => x.id === cur) ? cur : list[0].id));
  };
  useEffect(() => { void refreshSources(); }, []);

  // load the base filter when the source changes
  useEffect(() => {
    localStorage.setItem(K.source, source);
    let cancelled = false;
    (async () => {
      let text = "";
      if (source === "imported") text = localStorage.getItem(K.imported) ?? "";
      else if (source.startsWith("game:") && desktop) {
        try { text = await desktop.readFilter(source.slice(5)); } catch (e) { setStatus({ kind: "err", text: `Couldn't read ${source.slice(5)}: ${e}` }); }
      }
      if (!cancelled) setBaseText(text);
    })();
    ov.reset({ local: read(K.local(source), []), master: ov.now.master });
    return () => { cancelled = true; };
  }, [source]);
  useEffect(() => {
    write(K.local(source), ov.now.local);
    write(K.master, ov.now.master);
  }, [ov.now]);
  useEffect(() => localStorage.setItem(K.out, outName), [outName]);

  const base = useMemo(() => parseFilter(baseText), [baseText]);
  const tiers: TierDef[] = useMemo(() => DEFAULT_TIERS.map((t, i) => ({ ...t, min: prefs.tierMins[i] ?? t.min })), [prefs.tierMins]);
  const autoBlocks = useMemo(() => (prefs.tiersOn && prices.data.length ? buildAutoTiers(prices.data, { tiers }) : []), [prefs.tiersOn, prices.data, tiers]);
  const activeOverrides = useMemo(() => {
    const mine = new Set(ov.now.local.map((o) => o.baseType));
    return [...ov.now.local, ...(prefs.applyMaster ? ov.now.master.filter((o) => !mine.has(o.baseType)) : [])];
  }, [ov.now, prefs.applyMaster]);
  const effective: FilterFile = useMemo(
    () => applyOverrides(autoBlocks.length ? applyAutoTiers(base, autoBlocks) : base, activeOverrides),
    [base, autoBlocks, activeOverrides],
  );

  // every item we know about: from the filter, plus everything poe.ninja prices
  const catalog = useMemo(() => {
    const m = new Map<string, { baseType: string; itemClass?: string; icon?: string; unique?: boolean }>();
    for (const c of filterCatalog(base)) m.set(c.baseType, { ...c });
    for (const o of prices.data) {
      for (const it of o.items) {
        if (/\(Level \d+\)$/.test(it.name)) continue;
        const name = it.baseType ?? it.name;
        const prev = m.get(name);
        const cls = o.category === "Currency" || o.category === "Essences" ? "Stackable Currency" : undefined;
        if (!prev) m.set(name, { baseType: name, itemClass: cls, icon: it.baseType ? undefined : it.icon, unique: !!it.baseType });
        else if (!prev.icon && !it.baseType) m.set(name, { ...prev, icon: it.icon, itemClass: prev.itemClass ?? cls });
      }
    }
    return m;
  }, [base, prices.data]);
  const names = useMemo(() => [...catalog.keys()].sort((a, b) => a.localeCompare(b)), [catalog]);
  // identified uniques show their own name on the ground; the filter only sees the base
  const uniqueBases = useMemo(() => {
    const m = new Map<string, string>();
    for (const o of prices.data) for (const it of o.items) if (it.baseType && !catalog.has(it.name)) m.set(it.name, it.baseType);
    return m;
  }, [prices.data, catalog]);
  const classes = useMemo(() => filterClasses(base), [base]);

  // the loot shelf: scanned, copied or picked items
  const [loot, setLoot] = useState<LootEntry[]>(() => read(K.loot, []));
  useEffect(() => write(K.loot, loot), [loot]);
  const [selected, setSelected] = useState<string | undefined>(() => read<LootEntry[]>(K.loot, [])[0]?.baseType);
  const toItem = (e: LootEntry): FilterItem => ({ ...e, itemClass: e.itemClass ?? catalog.get(e.baseType)?.itemClass, rarity: e.rarity ?? (catalog.get(e.baseType)?.unique ? "Unique" : undefined) });
  const addLoot = (entries: LootEntry[], select = true) => {
    if (!entries.length) return;
    setLoot((cur) => {
      const next = [...cur];
      for (const e of entries) {
        const i = next.findIndex((x) => x.baseType === e.baseType);
        if (i === -1) next.push(e);
        else next[i] = { ...next[i], ...Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) };
      }
      return next;
    });
    if (select) setSelected(entries[entries.length - 1].baseType);
  };

  // left column
  const [tab, setTab] = useState<"items" | "categories" | "blocks">("items");
  const [query, setQuery] = useState("");
  const [classFilter, setClassFilter] = useState<string>();
  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    const out: string[] = [];
    for (const n of names) {
      if (q && !n.toLowerCase().includes(q)) continue;
      if (classFilter && catalog.get(n)?.itemClass !== classFilter) continue;
      out.push(n);
      if (out.length >= 300) break;
    }
    return out;
  }, [names, query, classFilter, catalog]);

  // actions
  const [busy, setBusy] = useState<string>();
  const scan = async () => {
    if (!desktop) return;
    setBusy("Scanning visible loot…");
    try {
      const r = await desktop.scanLoot(prefs.holdAlt);
      if (r.error && !r.lines.length) return setStatus({ kind: "err", text: `Scan failed: ${r.error}` });
      const found = matchScannedText(r.lines, [...names, ...uniqueBases.keys()]);
      const merged = new Map<string, LootEntry>();
      for (const f of found) {
        const base = uniqueBases.get(f.baseType);
        const key = base ?? f.baseType;
        const prev = merged.get(key);
        merged.set(key, { baseType: key, rarity: base ? "Unique" : prev?.rarity, stackSize: Math.max(prev?.stackSize ?? 0, f.stackSize ?? 0) || undefined });
      }
      setLoot([...merged.values()]);
      setSelected([...merged.keys()][0]);
      setStatus({ kind: found.length ? "ok" : "info", text: found.length ? `Found ${merged.size} items on screen.` : `Read ${r.lines.length} lines of text but none matched an item name. Try holding Alt, or move closer.` });
    } finally {
      setBusy(undefined);
    }
  };
  const useCopied = async () => {
    let text = "";
    try {
      text = desktop ? await desktop.readClipboard() : await navigator.clipboard.readText();
    } catch {
      return setStatus({ kind: "err", text: "Couldn't read the clipboard. Copy an item in game with Ctrl+C first." });
    }
    const p = parseItemText(text);
    if (!p) return setStatus({ kind: "err", text: "The clipboard doesn't hold an item. Hover an item in game and press Ctrl+C." });
    const rarity = (["Normal", "Magic", "Rare", "Unique"] as const).find((r) => r === p.rarity);
    addLoot([{ baseType: p.baseType, itemClass: p.itemClass, rarity, stackSize: p.stackSize }]);
    setStatus({ kind: "ok", text: `Added ${p.baseType} from the clipboard.` });
  };
  const importFile = async (file: File) => {
    localStorage.setItem(K.imported, await file.text());
    localStorage.setItem(K.importedName, file.name);
    await refreshSources();
    if (source === "imported") setBaseText(localStorage.getItem(K.imported) ?? "");
    else setSource("imported");
  };
  const saveText = () => serializeFilter(effective);
  const save = async (quiet = false) => {
    if (!desktop) return;
    try {
      const path = await desktop.saveFilter(outName, saveText());
      if (!quiet) setStatus({ kind: "ok", text: `Saved to ${path}. In game pick "${outName}" under Options, Game, Item Filter (once), then reload it after changes.` });
      else setStatus({ kind: "info", text: `Saved ${outName}.filter ${new Date().toLocaleTimeString()}` });
    } catch (e) {
      setStatus({ kind: "err", text: `Couldn't save: ${e}` });
    }
  };
  const download = () => {
    const blob = new Blob([saveText()], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${outName}.filter`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  // save to the game folder a moment after each change you make (not just from opening the page)
  useEffect(() => {
    if (!touched || !desktop || !prefs.autoSave) return;
    const t = setTimeout(() => void save(true), 800);
    return () => clearTimeout(t);
  }, [effective, outName, touched]);

  // area level from the game's log
  const [area, setArea] = useState<string>();
  useEffect(() => {
    if (!desktop || !prefs.autoArea) return;
    let alive = true;
    const tick = async () => {
      const a = await desktop!.gameArea();
      if (!alive) return;
      if (a.level) {
        setArea(`${a.name ?? a.id} · level ${a.level}`);
        setPrefsRaw((p) => (p.areaLevel === a.level ? p : { ...p, areaLevel: a.level! }));
      } else setArea(a.error);
    };
    void tick();
    const t = setInterval(tick, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [prefs.autoArea]);

  // overrides for one item
  const ctx = { areaLevel: prefs.areaLevel };
  const setOverride = (baseType: string, o: Override | undefined, scope = prefs.scope) => {
    touch();
    ov.set((cur) => {
      const key = scope === "master" ? "master" : "local";
      const list = cur[key].filter((x) => x.baseType !== baseType);
      return { ...cur, [key]: o ? [...list, o] : list };
    });
  };

  const sel = loot.find((l) => l.baseType === selected) ?? (selected ? { baseType: selected } : undefined);
  const selItem = sel && toItem(sel);
  const selMatch = selItem && matchFilter(effective, selItem, ctx);
  const baseMatch = selItem && matchFilter(base, selItem, ctx);
  const selLocal = sel && ov.now.local.find((o) => o.baseType === sel.baseType);
  const selMaster = sel && ov.now.master.find((o) => o.baseType === sel.baseType);
  const selOverride = selLocal ?? (prefs.applyMaster ? selMaster : undefined);
  const scope = selLocal ? "filter" : selMaster ? "master" : prefs.scope;

  const describe = (m?: FilterMatch): ReactNode => {
    if (!m || m.block === undefined) return "No rule in the filter matches it, so the game uses its default look.";
    const b = effective.blocks[m.block];
    const verb = m.visibility === "Hide" ? "Hidden" : m.visibility === "Minimal" ? "Shown small" : "Shown";
    return <>{verb} by <b>{b?.label ?? `block ${m.block + 1}`}</b>{m.blocks.length > 1 ? ` (plus ${m.blocks.length - 1} earlier block${m.blocks.length > 2 ? "s" : ""} with Continue)` : ""}.</>;
  };

  const [showMaster, setShowMaster] = useState(false);
  const empty = !base.blocks.length && source !== "blank";

  return (
    <div className="lf">
      <div className="lf-bar">
        <select value={source} onChange={(e) => { touch(); setSource(e.target.value); }} title="Base filter">
          {sources.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <button onClick={() => { touch(); ov.undo(); }} disabled={!ov.canUndo} title="Undo">↶</button>
        <button onClick={() => { touch(); ov.redo(); }} disabled={!ov.canRedo} title="Redo">↷</button>
        <button className={showMaster ? "on" : ""} onClick={() => setShowMaster(!showMaster)}>My changes ({ov.now.local.length + ov.now.master.length})</button>
        {desktop && <button onClick={scan} disabled={!!busy || !names.length}>Scan loot</button>}
        <button onClick={useCopied}>Use copied item</button>
        {desktop && <button onClick={() => desktop!.openFilterDir()}>Open filter folder</button>}
        <label className="filebtn">Import .filter<input type="file" accept=".filter,text/plain" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} /></label>
        <details className="lf-tiers">
          <summary className={prefs.tiersOn ? "on" : ""}>Price tiers: {prefs.tiersOn ? "on" : "off"}</summary>
          <div className="lf-pop">
            <label className="check"><input type="checkbox" checked={prefs.tiersOn} onChange={(e) => { touch(); setPrefs({ tiersOn: e.target.checked }); }} /> Style currency and unique bases by current {league || ""} prices</label>
            {DEFAULT_TIERS.map((t, i) => (
              <label key={t.id} className="lf-tier">
                <Label item={{ baseType: t.label, itemClass: "Stackable Currency" }} match={{ visibility: "Show", style: t.style, blocks: [] }} scale={0.7} />
                worth at least <input type="number" step="0.01" min={0} value={prefs.tierMins[i] ?? t.min} onChange={(e) => { touch(); setPrefs({ tierMins: DEFAULT_TIERS.map((_, k) => (k === i ? +e.target.value : prefs.tierMins[k] ?? DEFAULT_TIERS[k].min)) }); }} /> div
              </label>
            ))}
            <div className="muted small">{prices.loading ? "Loading prices…" : `${autoBlocks.length ? autoBlocks.length - 1 : 0} tier blocks in use.`} Your own changes always win over tiers.</div>
          </div>
        </details>
      </div>
      <div className="lf-bar lf-opts">
        <label className="check"><input type="checkbox" checked={prefs.applyMaster} onChange={(e) => { touch(); setPrefs({ applyMaster: e.target.checked }); }} /> Apply master changes</label>
        {desktop && <label className="check"><input type="checkbox" checked={prefs.holdAlt} onChange={(e) => setPrefs({ holdAlt: e.target.checked })} /> Hold Alt while scanning</label>}
        {desktop && <label className="check"><input type="checkbox" checked={prefs.autoArea} onChange={(e) => setPrefs({ autoArea: e.target.checked })} /> Area from game log</label>}
        <label>Area level <input type="number" min={1} max={100} value={prefs.areaLevel} disabled={!!desktop && prefs.autoArea && !!area && !area.startsWith("Couldn")} onChange={(e) => setPrefs({ areaLevel: +e.target.value || 1 })} /></label>
        {area && <span className="muted small">{area}</span>}
        <span className="spacer" />
        <label>Save as <input className="lf-out" value={outName} onChange={(e) => { touch(); setOutName(e.target.value.replace(/\.filter$/i, "")); }} />.filter</label>
        {desktop ? (
          <>
            <label className="check"><input type="checkbox" checked={prefs.autoSave} onChange={(e) => setPrefs({ autoSave: e.target.checked })} /> Auto-save</label>
            <button className="primary" onClick={() => save()}>Save to game folder</button>
          </>
        ) : (
          <button className="primary" onClick={download}>Download</button>
        )}
      </div>
      {(status || busy) && <div className={`lf-status ${busy ? "info" : status!.kind}`}>{busy ?? status!.text}</div>}

      <div className="lf-main">
        <aside className="lf-side">
          <div className="seg lf-tabs">
            <button className={tab === "items" ? "active" : ""} onClick={() => setTab("items")}>Items</button>
            <button className={tab === "categories" ? "active" : ""} onClick={() => setTab("categories")}>Categories</button>
            <button className={tab === "blocks" ? "active" : ""} onClick={() => setTab("blocks")}>Blocks</button>
          </div>
          {tab === "items" && (
            <>
              <input className="lf-search" placeholder="Search items…" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
              {classFilter && <button className="lf-chip" onClick={() => setClassFilter(undefined)}>{classFilter} ✕</button>}
              <div className="lf-list">
                {listed.map((n) => {
                  const c = catalog.get(n)!;
                  return (
                    <button key={n} className={selected === n ? "sel" : ""} onClick={() => { addLoot([{ baseType: n }]); }}>
                      {c.icon ? <img src={c.icon} alt="" width={22} height={22} /> : <span className="lf-noicon" />}
                      <span>{n}</span>
                      {c.itemClass && <small className="muted">{c.itemClass}</small>}
                    </button>
                  );
                })}
                {!listed.length && <div className="muted pad small">{names.length ? "Nothing matches." : "Loading item names…"}</div>}
              </div>
            </>
          )}
          {tab === "categories" && (
            <div className="lf-list">
              {classes.map((c) => (
                <button key={c} className={classFilter === c ? "sel" : ""} onClick={() => { setClassFilter(c); setTab("items"); }}>
                  <span>{c}</span>
                  <small className="muted">{names.filter((n) => catalog.get(n)?.itemClass === c).length || ""}</small>
                </button>
              ))}
              {!classes.length && <div className="muted pad small">Pick a base filter to see its categories.</div>}
            </div>
          )}
          {tab === "blocks" && <BlockList filter={effective} />}
        </aside>

        <section className="lf-right">
          {showMaster ? (
            <ChangesList ov={ov.now} catalog={catalog} applyMaster={prefs.applyMaster} remove={(o, s) => setOverride(o.baseType, undefined, s)} pick={(b) => { addLoot([{ baseType: b }]); setShowMaster(false); }} />
          ) : (
            <>
              <div className="lf-addrow">
                <span className="muted">Loot</span>
                <AddItem names={names} onAdd={(n) => addLoot([{ baseType: n }])} />
                <button onClick={() => { setLoot([]); setSelected(undefined); }} disabled={!loot.length} title="Clear">✕</button>
              </div>
              {empty && <div className="lf-empty">Pick a base filter above{desktop ? " (filters in your game folder are listed)" : ""}, or use <b>Import .filter</b>. You can also pick <b>Blank</b> and only add your own changes and price tiers.</div>}
              <div className="lf-loot">
                {loot.map((e) => {
                  const it = toItem(e);
                  const m = matchFilter(effective, it, ctx);
                  const icon = catalog.get(e.baseType)?.icon;
                  return (
                    <button key={e.baseType} className={`lf-drop ${selected === e.baseType ? "sel" : ""}`} onClick={() => setSelected(e.baseType)}>
                      {icon ? <img src={icon} alt="" width={30} height={30} /> : <span className="lf-noicon big" />}
                      <Label item={it} match={m} title={m.label} />
                      <Extras style={m.style} />
                    </button>
                  );
                })}
                {!loot.length && <div className="muted pad">Click items on the left, type a name above{desktop ? ", or press Scan loot to read the items on your screen" : ""}.</div>}
              </div>

              {sel && selItem && selMatch && (
                <div className="lf-editor">
                  <div className="lf-ed-head">
                    <Label item={selItem} match={selMatch} scale={1.15} />
                    <Extras style={selMatch.style} />
                    <span className="spacer" />
                    <button onClick={() => { setLoot(loot.filter((l) => l.baseType !== sel.baseType)); setSelected(undefined); }}>Remove from loot</button>
                  </div>
                  <div className="muted small">
                    {selItem.itemClass ?? "Unknown category"} · {describe(selMatch)}
                    {selOverride && baseMatch && <> Without your change: {baseMatch.visibility === "Hide" ? "hidden" : "shown"} by {baseMatch.block !== undefined ? <b>{base.blocks[baseMatch.block]?.label ?? `block ${baseMatch.block + 1}`}</b> : "the default look"}.</>}
                  </div>
                  <div className="lf-ed-actions">
                    <div className="seg">
                      <button className={!selOverride ? "active" : ""} onClick={() => setOverride(sel.baseType, undefined, scope)}>As the filter has it</button>
                      <button className={selOverride?.action === "style" ? "active" : ""} onClick={() => setOverride(sel.baseType, { baseType: sel.baseType, action: "style", style: selOverride?.style ?? (selMatch.visibility === "Hide" ? DEFAULT_TIERS[2].style : selMatch.style) }, scope)}>Restyle</button>
                      <button className={selOverride?.action === "hide" ? "active" : ""} onClick={() => setOverride(sel.baseType, { baseType: sel.baseType, action: "hide" }, scope)}>Hide</button>
                    </div>
                    <div className="seg" title="Where the change applies">
                      <button className={scope === "filter" ? "active" : ""} onClick={() => { if (selOverride) { setOverride(sel.baseType, undefined, "master"); setOverride(sel.baseType, selOverride, "filter"); } setPrefs({ scope: "filter" }); }}>This filter</button>
                      <button className={scope === "master" ? "active" : ""} onClick={() => { if (selOverride) { setOverride(sel.baseType, undefined, "filter"); setOverride(sel.baseType, selOverride, "master"); } setPrefs({ scope: "master" }); }}>All filters</button>
                    </div>
                  </div>
                  {selOverride?.action === "style" && (
                    <>
                      <div className="lf-presets">
                        <span className="muted small">Quick looks:</span>
                        {DEFAULT_TIERS.map((t) => (
                          <button key={t.id} className="lf-preset" onClick={() => setOverride(sel.baseType, { ...selOverride, style: t.style }, scope)}>
                            <Label item={selItem} match={{ visibility: "Show", style: t.style, blocks: [] }} scale={0.6} />
                          </button>
                        ))}
                      </div>
                      <StyleEditor style={selOverride.style ?? {}} onChange={(st) => setOverride(sel.baseType, { ...selOverride, style: st }, scope)} />
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function AddItem({ names, onAdd }: { names: string[]; onAdd: (n: string) => void }) {
  const [v, setV] = useState("");
  const [open, setOpen] = useState(false);
  const q = v.trim().toLowerCase();
  const hits = q.length < 2 ? [] : names.filter((n) => n.toLowerCase().includes(q)).slice(0, 8);
  const pick = (n: string) => { onAdd(n); setV(""); setOpen(false); };
  return (
    <div className="lf-add">
      <input
        placeholder="Add an item by name…"
        value={v}
        onChange={(e) => { setV(e.target.value); setOpen(true); }}
        onKeyDown={(e) => e.key === "Enter" && hits[0] && pick(hits[0])}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {open && hits.length > 0 && (
        <div className="ov-hits">
          {hits.map((n) => <div key={n} className="ov-hit" onMouseDown={() => pick(n)}><span>{n}</span></div>)}
        </div>
      )}
    </div>
  );
}

function ChangesList({ ov, catalog, applyMaster, remove, pick }: {
  ov: Overrides;
  catalog: Map<string, { itemClass?: string }>;
  applyMaster: boolean;
  remove: (o: Override, scope: "filter" | "master") => void;
  pick: (baseType: string) => void;
}) {
  const row = (o: Override, scope: "filter" | "master") => {
    const item: FilterItem = { baseType: o.baseType, itemClass: catalog.get(o.baseType)?.itemClass };
    return (
      <div key={scope + o.baseType} className="lf-change">
        {o.action === "hide" ? <span className="lf-label hidden">{o.baseType}</span> : <Label item={item} match={{ visibility: "Show", style: o.style ?? {}, blocks: [] }} scale={0.8} />}
        <span className="muted small">{o.action === "hide" ? "hidden" : "restyled"}</span>
        <span className="spacer" />
        <button onClick={() => pick(o.baseType)}>Edit</button>
        <button onClick={() => remove(o, scope)}>Remove</button>
      </div>
    );
  };
  return (
    <div className="lf-changes">
      <h4>This filter ({ov.local.length})</h4>
      {ov.local.length ? ov.local.map((o) => row(o, "filter")) : <div className="muted small">No changes for this filter yet.</div>}
      <h4>All filters, the master list ({ov.master.length}){!applyMaster && " · switched off"}</h4>
      <p className="muted small">Master changes are added to every filter you pick, so a fresh NeverSink download keeps your hides and colours. A change made for this filter wins over a master change for the same item.</p>
      {ov.master.length ? ov.master.map((o) => row(o, "master")) : <div className="muted small">No master changes yet.</div>}
    </div>
  );
}

function BlockList({ filter }: { filter: FilterFile }) {
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(80);
  const ql = q.trim().toLowerCase();
  const rows = useMemo(
    () => filter.blocks.map((b, i) => ({ b, i })).filter(({ b }) => !ql || (b.label ?? "").toLowerCase().includes(ql) || b.lines.some((l) => `${l.keyword} ${l.args}`.toLowerCase().includes(ql))),
    [filter, ql],
  );
  return (
    <>
      <input className="lf-search" placeholder="Search blocks…" value={q} onChange={(e) => { setQ(e.target.value); setShown(80); }} />
      <div className="lf-list lf-blocks">
        {rows.slice(0, shown).map(({ b, i }) => {
          const bt = b.lines.find((l) => l.keyword === "BaseType");
          const name = (bt && conditionValues(bt)[0]) || b.label || `Block ${i + 1}`;
          const conds = b.lines.filter((l) => !isAction(l.keyword)).map((l) => `${l.keyword} ${l.args}`).join(" · ");
          return (
            <div key={i} className="lf-block" title={conds}>
              <span className={`fl-vis vis-${b.visibility.toLowerCase()}`}>{b.visibility}</span>
              <Label item={{ baseType: name }} match={{ visibility: b.visibility, style: getStyle(b), blocks: [] }} scale={0.6} />
              <small className="muted">{b.label}</small>
            </div>
          );
        })}
        {rows.length > shown && <button onClick={() => setShown(shown + 80)}>Show more</button>}
        <div className="muted small pad">{rows.length} of {filter.blocks.length} blocks, as they'll be saved.</div>
      </div>
    </>
  );
}
