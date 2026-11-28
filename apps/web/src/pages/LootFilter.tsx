import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_TIERS, applyAutoTiers, applyOverrides, buildAutoTiers, type Override, conditionValues, getStyle, isAction, parseFilter, serializeFilter, setStyle,
  type BlockStyle, type FilterBlock, type FilterFile, type Rgba, type TierDef, type Visibility,
} from "@poe-nav/core";
import { useAllPrices, useLeague } from "../hooks";
import { desktop } from "../desktop";

const STORE = "lootfilter:text";
const PAGE = 60;
const BEAMS = ["", "Red", "Green", "Blue", "Brown", "White", "Yellow", "Cyan", "Grey", "Orange", "Pink", "Purple"];
const SHAPES = ["Circle", "Diamond", "Hexagon", "Square", "Star", "Triangle", "Cross", "Moon", "Raindrop", "Kite", "Pentagon", "UpsideDownHouse"];

const css = (c?: Rgba, fallback = "transparent") => (c ? `rgba(${c.r},${c.g},${c.b},${(c.a / 255).toFixed(2)})` : fallback);
const hex = (c?: Rgba) => (c ? "#" + [c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, "0")).join("") : "#000000");
const fromHex = (h: string, a = 255): Rgba => ({ r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16), a });

function Preview({ block }: { block: FilterBlock }) {
  const s = getStyle(block);
  const base = block.lines.find((l) => l.keyword === "BaseType");
  const name = (base && conditionValues(base)[0]) || block.lines.find((l) => l.keyword === "Class")?.args.replace(/^==\s*/, "").replace(/"/g, "") || "Item";
  const size = Math.max(11, Math.min(26, ((s.fontSize ?? 32) / 45) * 22));
  return (
    <span
      className={`fl-preview ${block.visibility === "Hide" ? "hidden" : ""}`}
      style={{ color: css(s.text, "#c8c8c8"), background: css(s.background, "rgba(0,0,0,0.7)"), borderColor: css(s.border, "transparent"), fontSize: size }}
    >
      {name}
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
      <label>Font size <input type="number" min={1} max={45} value={style.fontSize ?? ""} placeholder="32" onChange={(e) => onChange({ ...style, fontSize: e.target.value ? +e.target.value : undefined })} /></label>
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
        <select value={style.icon ? `${style.icon.color}|${style.icon.shape}` : ""} onChange={(e) => {
          if (!e.target.value) return onChange({ ...style, icon: undefined });
          const [color, shape] = e.target.value.split("|");
          onChange({ ...style, icon: { size: style.icon?.size ?? 1, color, shape } });
        }}>
          <option value="">none</option>
          {BEAMS.filter(Boolean).flatMap((c) => SHAPES.map((s) => <option key={c + s} value={`${c}|${s}`}>{c} {s}</option>))}
        </select>
      </label>
    </div>
  );
}

function BlockCard({ block, onChange, onDelete }: { block: FilterBlock; onChange: (b: FilterBlock) => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const conds = block.lines.filter((l) => !isAction(l.keyword));
  const [condText, setCondText] = useState(() => conds.map((l) => `${l.keyword} ${l.args}`.trim()).join("\n"));
  const summary = conds.map((l) => `${l.keyword} ${l.args}`).join(" · ");
  const applyConds = () => {
    const parsed = parseFilter(`Show\n${condText}`).blocks[0]?.lines ?? [];
    const actions = block.lines.filter((l) => isAction(l.keyword));
    onChange({ ...block, lines: [...parsed.filter((l) => !isAction(l.keyword)), ...actions] });
  };
  return (
    <div className={`fl-block ${block.visibility.toLowerCase()}`}>
      <div className="fl-head" onClick={() => setOpen(!open)}>
        <span className={`fl-vis vis-${block.visibility.toLowerCase()}`}>{block.visibility}</span>
        <Preview block={block} />
        <span className="fl-label">{block.label ?? ""}</span>
        <span className="fl-summary muted">{summary}</span>
      </div>
      {open && (
        <div className="fl-body">
          <div className="toolbar">
            <select value={block.visibility} onChange={(e) => onChange({ ...block, visibility: e.target.value as Visibility })}>
              <option>Show</option><option>Minimal</option><option>Hide</option>
            </select>
            <input placeholder="Label" value={block.label ?? ""} onChange={(e) => onChange({ ...block, label: e.target.value || undefined })} />
            <button onClick={onDelete}>Delete block</button>
          </div>
          <label className="muted small">Conditions, one per line</label>
          <textarea rows={Math.max(2, conds.length + 1)} value={condText} onChange={(e) => setCondText(e.target.value)} onBlur={applyConds} spellCheck={false} />
          <StyleEditor style={getStyle(block)} onChange={(s) => onChange(setStyle(block, s))} />
        </div>
      )}
    </div>
  );
}

const OSTORE = "lootfilter:overrides";

function OverridesCard({ overrides, setOverrides, names }: { overrides: Override[]; setOverrides: (o: Override[]) => void; names: string[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string>();
  const ql = q.trim().toLowerCase();
  const have = new Set(overrides.map((o) => o.baseType));
  const hits = ql.length < 2 ? [] : names.filter((n) => n.toLowerCase().includes(ql) && !have.has(n)).slice(0, 8);
  const add = (baseType: string, action: Override["action"]) => {
    setOverrides([...overrides, { baseType, action, style: action === "style" ? { fontSize: 40, text: { r: 255, g: 255, b: 255, a: 255 }, background: { r: 180, g: 30, b: 30, a: 255 }, border: { r: 255, g: 255, b: 255, a: 255 } } : undefined }]);
    if (action === "style") setOpen(baseType);
    setQ("");
  };
  const update = (o: Override) => setOverrides(overrides.map((x) => (x.baseType === o.baseType ? o : x)));
  return (
    <div className="card">
      <h4>My overrides</h4>
      <p className="muted small">
        Hide or restyle single items on top of any filter. These are kept separately, so you can open a fresh
        NeverSink download and your changes are added back when you download it.
      </p>
      <div className="ov-search">
        <input placeholder="Find an item, e.g. Orb of Alchemy" value={q} onChange={(e) => setQ(e.target.value)} />
        {hits.length > 0 && (
          <div className="ov-hits">
            {hits.map((n) => (
              <div key={n} className="ov-hit">
                <span>{n}</span>
                <button onClick={() => add(n, "hide")}>Hide</button>
                <button onClick={() => add(n, "style")}>Restyle</button>
              </div>
            ))}
          </div>
        )}
      </div>
      {overrides.map((o) => (
        <div key={o.baseType} className="ov-row">
          <div className="ov-head">
            <span className={`fl-vis vis-${o.action === "hide" ? "hide" : "show"}`}>{o.action === "hide" ? "Hide" : "Style"}</span>
            {o.action === "style" ? (
              <Preview block={setStyle({ visibility: "Show", leading: [], lines: [{ keyword: "BaseType", args: `== "${o.baseType}"` }] }, o.style ?? {})} />
            ) : (
              <span className="muted">{o.baseType}</span>
            )}
            {o.action === "style" && <button onClick={() => setOpen(open === o.baseType ? undefined : o.baseType)}>{open === o.baseType ? "Done" : "Edit"}</button>}
            <button onClick={() => update({ ...o, action: o.action === "hide" ? "style" : "hide", style: o.style ?? { fontSize: 40 } })}>{o.action === "hide" ? "Restyle instead" : "Hide instead"}</button>
            <button onClick={() => setOverrides(overrides.filter((x) => x !== o))}>Remove</button>
          </div>
          {open === o.baseType && o.action === "style" && <StyleEditor style={o.style ?? {}} onChange={(st) => update({ ...o, style: st })} />}
        </div>
      ))}
    </div>
  );
}

export function LootFilterPage() {
  const { league } = useLeague();
  const prices = useAllPrices();
  const [filter, setFilter] = useState<FilterFile>(() => parseFilter(localStorage.getItem(STORE) ?? ""));
  const [fileName, setFileName] = useState(() => localStorage.getItem(STORE + ":name") ?? "poe-navigator.filter");
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [tiers, setTiers] = useState<TierDef[]>(DEFAULT_TIERS);
  const [note, setNote] = useState<string>();
  const [overrides, setOverrides] = useState<Override[]>(() => {
    try { return JSON.parse(localStorage.getItem(OSTORE) ?? "[]"); } catch { return []; }
  });
  useEffect(() => localStorage.setItem(OSTORE, JSON.stringify(overrides)), [overrides]);
  const itemNames = useMemo(() => [...new Set(prices.data.flatMap((o) => o.items.filter((i) => !i.baseType && !/\(Level \d+\)$/.test(i.name)).map((i) => i.name)))].sort(), [prices.data]);

  useEffect(() => {
    localStorage.setItem(STORE, serializeFilter(filter));
    localStorage.setItem(STORE + ":name", fileName);
  }, [filter, fileName]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () => filter.blocks.map((b, i) => ({ b, i })).filter(({ b }) => !q || (b.label ?? "").toLowerCase().includes(q) || b.lines.some((l) => `${l.keyword} ${l.args}`.toLowerCase().includes(q))),
    [filter, q],
  );

  const load = async (file: File) => {
    setFilter(parseFilter(await file.text()));
    setFileName(file.name);
    setShown(PAGE);
  };
  const download = () => {
    const blob = new Blob([serializeFilter(applyOverrides(filter, overrides))], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fileName.endsWith(".filter") ? fileName : fileName + ".filter";
    document.body.appendChild(a);
    a.click();
    a.remove();
    // revoking straight away can cancel the download in some browsers
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const autoTier = () => {
    const auto = buildAutoTiers(prices.data, { tiers });
    setFilter((f) => applyAutoTiers(f, auto));
    const tiered = auto.slice(0, -1); // last block is the end marker
    const n = tiered.reduce((a, b) => a + b.lines.filter((l) => l.keyword === "BaseType").reduce((x, l) => x + conditionValues(l).length, 0), 0);
    setNote(`Price tiers updated for ${league}: ${n} items in ${tiered.length} blocks, at the top of the filter.`);
  };
  const update = (i: number, b: FilterBlock) => setFilter((f) => ({ ...f, blocks: f.blocks.map((x, k) => (k === i ? b : x)) }));
  const remove = (i: number) => setFilter((f) => ({ ...f, blocks: f.blocks.filter((_, k) => k !== i) }));
  const add = () => setFilter((f) => ({ ...f, blocks: [{ visibility: "Show", label: "New block", leading: [], lines: [{ keyword: "BaseType", args: '== "Divine Orb"' }] }, ...f.blocks] }));

  return (
    <div className="page single">
      <section className="content">
        <p className="intro">
          Open your filter (in Documents/My Games/Path of Exile 2), edit blocks, and add price tiers that are rebuilt from
          current prices. Then download it back into that folder and pick it in the game's options. Your work is saved
          in this browser.
        </p>
        <div className="toolbar">
          <label className="filebtn">Open .filter<input type="file" accept=".filter,text/plain" onChange={(e) => e.target.files?.[0] && load(e.target.files[0])} /></label>
          <input value={fileName} onChange={(e) => setFileName(e.target.value)} />
          <button onClick={download} disabled={!filter.blocks.length && !overrides.length}>Download{overrides.length ? ` (+${overrides.length} overrides)` : ""}</button>
          {desktop && (
            <button
              disabled={!filter.blocks.length && !overrides.length}
              onClick={async () => setNote(`Saved to ${await desktop!.saveFilter(fileName, serializeFilter(applyOverrides(filter, overrides)))}. In game, pick it under Options, Game, Item Filter, or reload it if it's already selected.`)}
            >
              Save to game folder
            </button>
          )}
          <button onClick={add}>Add block</button>
          <button onClick={() => { setFilter({ blocks: [], trailing: [] }); setNote(undefined); }}>Clear</button>
        </div>

        <OverridesCard overrides={overrides} setOverrides={setOverrides} names={itemNames} />

        <div className="card fl-tiers">
          <h4>Price tiers ({league || "no league"})</h4>
          <div className="toolbar">
            {tiers.map((t, i) => (
              <label key={t.id}>
                {t.label} ≥ <input type="number" step="0.01" min={0} value={t.min} onChange={(e) => setTiers(tiers.map((x, k) => (k === i ? { ...x, min: +e.target.value } : x)))} /> div
              </label>
            ))}
            <button onClick={autoTier} disabled={!prices.data.length}>{prices.loading ? "Loading prices…" : "Add or refresh price tiers"}</button>
          </div>
          <p className="muted small">
            Unique bases are tiered by the most valuable unique on that base, since the game can't tell which unique
            dropped. Levelled items like uncut gems are left to your own rules.
          </p>
          {note && <div className="banner ok">{note}</div>}
        </div>

        <div className="toolbar">
          <input placeholder="Search blocks…" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} />
          <span className="muted">{visible.length} of {filter.blocks.length} blocks</span>
        </div>
        {!filter.blocks.length && <div className="muted pad">Open a filter or add a block to start.</div>}
        {visible.slice(0, shown).map(({ b, i }) => (
          <BlockCard key={`${i}:${filter.blocks.length}`} block={b} onChange={(nb) => update(i, nb)} onDelete={() => remove(i)} />
        ))}
        {visible.length > shown && <button onClick={() => setShown(shown + PAGE)}>Show more</button>}
      </section>
    </div>
  );
}
