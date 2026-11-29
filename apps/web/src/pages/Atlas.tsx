// Atlas mapper: screenshots of the endgame atlas stitched into one map you can pan and zoom,
// with every node found on them (completed / can run), their content icons (Delirium,
// Corruption, map boss …), tooltips read in game, and your own names, notes and bookmarks,
// all searchable.

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent } from "react";
import { ICON_KINDS, atlasEntries, iconLabel, searchAtlas, type AtlasEntry, type IconExample, type NodeNote, type NodeStatus } from "@poe-nav/core";
import { addShot, buildAtlas, clearAtlas, deleteShot, getKv, onAtlasChanged, setKv, type AtlasBuild } from "../atlas/store";
import { desktop } from "../desktop";

const KIND_COLOR: Record<string, string> = {
  delirium: "#e8cf8a",
  corruption: "#e0443c",
  boss: "#f2f2f2",
  "blue-orb": "#4aa8ff",
  "blue-claws": "#7fd0ff",
  "purple-orb": "#b45cff",
  crystal: "#bfe6ff",
  cube: "#b9a58a",
  runes: "#e8913a",
  figures: "#ff8a1f",
  "red-beast": "#c45a4a",
  pale: "#c9b38e",
  unknown: "#888",
};
const kindColor = (k: string) => KIND_COLOR[k] ?? `hsl(${[...k].reduce((h, c) => h + c.charCodeAt(0) * 37, 0) % 360} 70% 60%)`;
const STATUS_LABEL: Record<NodeStatus, string> = { completed: "Completed", available: "Can run", unknown: "Not marked" };
const STATUS_COLOR: Record<NodeStatus, string> = { completed: "#3fd46b", available: "#57a8ff", unknown: "#aaa" };

const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function entryKey(e: AtlasEntry) {
  return e.note?.id ?? `${Math.round(e.x)}:${Math.round(e.y)}`;
}

export function AtlasPage() {
  const [build, setBuild] = useState<AtlasBuild>();
  const [imageUrl, setImageUrl] = useState<string>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<string>();
  const [notes, setNotes] = useState<NodeNote[]>([]);
  const [iconNames, setIconNames] = useState<Record<string, string>>({});
  const [examples, setExamples] = useState<IconExample[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [statusOn, setStatusOn] = useState<Record<NodeStatus, boolean>>({ completed: true, available: true, unknown: true });
  const [kindFilter, setKindFilter] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [showShots, setShowShots] = useState(false);
  const running = useRef(false);
  const again = useRef(false);

  useEffect(() => {
    void (async () => {
      setNotes(await getKv<NodeNote[]>("notes", []));
      setIconNames(await getKv<Record<string, string>>("iconNames", {}));
      setExamples(await getKv<IconExample[]>("iconExamples", []));
      setLoaded(true);
    })();
  }, []);

  const rebuild = useCallback(async (ex: IconExample[]) => {
    if (running.current) { again.current = true; return; }
    running.current = true;
    try {
      do {
        again.current = false;
        const b = await buildAtlas(ex, setBusy);
        setBuild(b);
        setError(undefined);
      } while (again.current);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy("");
    } finally {
      running.current = false;
    }
  }, []);

  useEffect(() => {
    if (loaded) void rebuild(examples);
  }, [loaded, examples, rebuild]);
  useEffect(() => onAtlasChanged(() => void rebuild(examples)), [examples, rebuild]);

  useEffect(() => {
    if (!build?.image) { setImageUrl(undefined); return; }
    const u = URL.createObjectURL(build.image);
    setImageUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [build?.image]);

  const saveNotes = (n: NodeNote[]) => { setNotes(n); void setKv("notes", n); };
  const saveNames = (n: Record<string, string>) => { setIconNames(n); void setKv("iconNames", n); };
  const saveExamples = (e: IconExample[]) => { setExamples(e); void setKv("iconExamples", e); };

  const add = async (files: Iterable<Blob>) => {
    for (const f of files) if (f.type.startsWith("image/")) await addShot(f, { takenAt: (f as File).lastModified || Date.now() });
    void rebuild(examples);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
      if (files.length) { e.preventDefault(); void add(files); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const entries = useMemo(() => (build ? atlasEntries(build.nodes, notes) : []), [build, notes]);
  const kinds = useMemo(() => {
    const ids = new Set<string>([...ICON_KINDS.map((k) => k.id), ...examples.map((e) => e.kind)]);
    const count = new Map<string, number>();
    for (const e of entries) for (const k of e.node?.icons ?? []) count.set(k, (count.get(k) ?? 0) + 1);
    if (count.has("unknown")) ids.add("unknown");
    return [...ids].map((id) => ({ id, label: iconLabel(id, iconNames), n: count.get(id) ?? 0 })).sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  }, [entries, examples, iconNames]);

  const shown = useMemo(() => {
    let list = searchAtlas(entries, query, iconNames);
    list = list.filter((e) => !e.node || statusOn[e.node.status]);
    if (kindFilter) list = list.filter((e) => e.node?.icons.includes(kindFilter));
    return [...list].sort((a, b) => rank(a) - rank(b));
  }, [entries, query, iconNames, statusOn, kindFilter]);
  const filtering = !!query.trim() || !!kindFilter || !Object.values(statusOn).every(Boolean);

  const sel = entries.find((e) => entryKey(e) === selected);

  const updateNote = (e: AtlasEntry, patch: Partial<NodeNote>) => {
    const cur = e.note ?? { id: crypto.randomUUID(), x: e.x, y: e.y, updated: Date.now() };
    const next = { ...cur, ...patch, updated: Date.now() };
    saveNotes([...notes.filter((n) => n.id !== cur.id), next]);
    if (!e.note) setSelected(next.id);
  };

  const teach = (e: AtlasEntry, i: number, kind: string) => {
    const f = e.node?.iconF[i];
    if (!f) return;
    saveExamples([...examples, { kind, f }]);
  };

  const counts = useMemo(() => {
    const c = { completed: 0, available: 0, unknown: 0 } as Record<NodeStatus, number>;
    for (const e of entries) if (e.node) c[e.node.status]++;
    return c;
  }, [entries]);

  const starred = entries.filter((e) => e.note?.starred);
  const nShots = build?.shots.length ?? 0;
  const unplaced = build ? build.shots.filter((s) => !build.places.get(s.id)).length : 0;

  return (
    <div className="page atlas-page">
      <aside className="atlas-side">
        <input className="atlas-search" placeholder="Search name, biome, t15, delirium, note…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="atlas-chips">
          {(Object.keys(STATUS_LABEL) as NodeStatus[]).map((s) => (
            <button key={s} className={`chip ${statusOn[s] ? "on" : ""}`} onClick={() => setStatusOn({ ...statusOn, [s]: !statusOn[s] })}>
              <span className="dot" style={{ background: STATUS_COLOR[s] }} /> {STATUS_LABEL[s]} <span className="muted">{counts[s]}</span>
            </button>
          ))}
        </div>
        <div className="atlas-kinds">
          {kinds.filter((k) => k.n || examples.some((e) => e.kind === k.id)).map((k) => (
            <KindRow key={k.id} id={k.id} label={k.label} n={k.n} active={kindFilter === k.id} onPick={() => setKindFilter(kindFilter === k.id ? undefined : k.id)} onRename={(label) => saveNames({ ...iconNames, [k.id]: label })} />
          ))}
        </div>
        {starred.length > 0 && !filtering && (
          <>
            <h4 className="atlas-h">★ Bookmarks</h4>
            <EntryList list={starred} names={iconNames} selected={selected} onPick={setSelected} />
          </>
        )}
        <h4 className="atlas-h">{filtering ? `${shown.length} found` : `${entries.length} nodes`}</h4>
        <EntryList list={shown.slice(0, 300)} names={iconNames} selected={selected} onPick={setSelected} />
      </aside>

      <div className="content atlas-main">
        <div className="toolbar">
          <label className="filebtn">
            Add screenshots
            <input type="file" accept="image/*" multiple onChange={(e) => { if (e.target.files) void add([...e.target.files]); e.target.value = ""; }} />
          </label>
          <span className="muted small">
            {desktop ? `or press ${"Ctrl+Shift+A"} on the atlas in game, ` : ""}or paste (Ctrl+V)
          </span>
          <button onClick={() => setShowShots(!showShots)}>{nShots} shot{nShots === 1 ? "" : "s"}{unplaced ? ` (${unplaced} not linked)` : ""}</button>
          {busy && <span className="muted small">{busy}</span>}
          {error && <span className="down small">{error}</span>}
        </div>
        {showShots && build && (
          <ShotList build={build} onDelete={async (id) => { await deleteShot(id, build.places); void rebuild(examples); }} onClear={async () => { await clearAtlas(); void rebuild(examples); }} />
        )}
        {!nShots && !busy ? (
          <div className="card intro">
            <p><b>Map your atlas.</b> Take screenshots of the endgame atlas, moving the view a bit between shots so each overlaps the last (about a third is plenty). Zoom doesn't have to match. They're stitched into one map, and every node is marked: green for maps you've completed, blue for ones you can run, with the content icons over them.</p>
            <p>In the desktop app, open the atlas and press <b>Ctrl+Shift+A</b>. Hover a node first and its tooltip (name, biome, tier) is read too, so you can search by name later. Everything stays on this computer.</p>
          </div>
        ) : (
          <AtlasView
            build={build}
            imageUrl={imageUrl}
            entries={filtering ? shown : entries}
            dimOthers={filtering}
            selected={selected}
            onSelect={setSelected}
            onPin={(x, y) => {
              const n: NodeNote = { id: crypto.randomUUID(), x, y, name: "", updated: Date.now() };
              saveNotes([...notes, n]);
              setSelected(n.id);
            }}
          />
        )}
        {sel && (
          <Details
            entry={sel}
            names={iconNames}
            kinds={kinds}
            onNote={(p) => updateNote(sel, p)}
            onTeach={(i, k) => teach(sel, i, k)}
            onNewKind={(i, label) => { const id = slug(label) || "custom"; saveNames({ ...iconNames, [id]: label }); teach(sel, i, id); }}
            onRemovePin={() => { saveNotes(notes.filter((n) => n.id !== sel.note?.id)); setSelected(undefined); }}
            onClose={() => setSelected(undefined)}
          />
        )}
      </div>
    </div>
  );
}

function KindRow({ id, label, n, active, onPick, onRename }: { id: string; label: string; n: number; active: boolean; onPick: () => void; onRename: (l: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(label);
  return (
    <div className={`atlas-kind ${active ? "on" : ""}`}>
      <span className="dot" style={{ background: kindColor(id) }} />
      {edit ? (
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { setEdit(false); if (v.trim()) onRename(v.trim()); }} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
      ) : (
        <button className="link" onClick={onPick} title="Show only nodes with this icon">{label}</button>
      )}
      <span className="muted small">{n}</span>
      <button className="link small muted" title="Rename this icon kind" onClick={() => { setV(label); setEdit(true); }}>✎</button>
    </div>
  );
}

function entryTitle(e: AtlasEntry, names: Record<string, string>): string {
  if (e.name) return e.name;
  if (!e.node) return "Pin";
  if (e.node.icons.length) return [...new Set(e.node.icons.map((k) => iconLabel(k, names)))].join(" + ");
  return `${STATUS_LABEL[e.node.status]} node`;
}

/** Bookmarks and named nodes first, then nodes with content, then the rest. */
function rank(e: AtlasEntry): number {
  return (e.note?.starred ? 0 : 4) + (e.name ? 0 : 2) + (e.node?.icons.length ? 0 : 1);
}

function EntryList({ list, names, selected, onPick }: { list: AtlasEntry[]; names: Record<string, string>; selected?: string; onPick: (k: string) => void }) {
  return (
    <div className="atlas-list">
      {list.map((e) => {
        const k = entryKey(e);
        return (
          <button key={k} className={`atlas-row ${selected === k ? "on" : ""}`} onClick={() => onPick(k)}>
            <span className="dot" style={{ background: e.node ? STATUS_COLOR[e.node.status] : "#e6c35c" }} />
            <span className="atlas-row-name">{e.note?.starred ? "★ " : ""}{entryTitle(e, names)}</span>
            {e.node?.tip?.tier ? <span className="muted small">T{e.node.tip.tier}</span> : null}
            <span className="atlas-row-icons">{e.node?.icons.map((ic, i) => <span key={i} className="dot sm" title={iconLabel(ic, names)} style={{ background: kindColor(ic) }} />)}</span>
          </button>
        );
      })}
    </div>
  );
}

function ShotList({ build, onDelete, onClear }: { build: AtlasBuild; onDelete: (id: string) => void; onClear: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <div className="card atlas-shots">
      {build.shots.map((s, i) => {
        const p = build.places.get(s.id);
        return (
          <div key={s.id} className="atlas-shot">
            <span>Shot {i + 1}</span>
            <span className="muted small">{new Date(s.takenAt).toLocaleString()}</span>
            <span className={`small ${p ? "up" : "down"}`}>{i === 0 ? "reference" : p ? `linked (${p.inliers} matches)` : "doesn't overlap the others yet"}</span>
            {s.tip && <span className="small">tooltip: {s.tip.name}</span>}
            <span className="muted small">{s.det ? `${s.det.marks.length} markers, ${s.det.badges.length} icons` : "…"}</span>
            <button className="link small" onClick={() => onDelete(s.id)}>Remove</button>
          </div>
        );
      })}
      <p className="muted small">A shot that doesn't overlap any other shot can't be placed. Take one more in between and it links up.</p>
      {sure ? (
        <span className="small">Remove every shot? Notes and bookmarks stay. <button className="link down" onClick={() => { setSure(false); onClear(); }}>Yes, remove all</button> <button className="link" onClick={() => setSure(false)}>Cancel</button></span>
      ) : (
        <button className="link small" onClick={() => setSure(true)}>Remove all shots</button>
      )}
    </div>
  );
}

interface View { x: number; y: number; z: number }

function AtlasView({ build, imageUrl, entries, dimOthers, selected, onSelect, onPin }: {
  build?: AtlasBuild;
  imageUrl?: string;
  entries: AtlasEntry[];
  dimOthers: boolean;
  selected?: string;
  onSelect: (k: string | undefined) => void;
  onPin: (x: number, y: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });
  const [view, setView] = useState<View>();
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | undefined>(undefined);
  const b = build?.bounds;
  const sc = build?.scale ?? 1;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // fit the whole atlas the first time
  useEffect(() => {
    if (!b?.width || view) return;
    const z = Math.min(size.w / b.width, size.h / b.height);
    setView({ z, x: (size.w - b.width * z) / 2, y: (size.h - b.height * z) / 2 });
  }, [b, size, view]);

  // jump to the selected node
  useEffect(() => {
    if (!selected || !b || !view) return;
    const e = entries.find((x) => entryKey(x) === selected);
    if (!e) return;
    const sx = (e.x - b.x) * view.z + view.x, sy = (e.y - b.y) * view.z + view.y;
    if (sx < 40 || sy < 40 || sx > size.w - 40 || sy > size.h - 40) {
      const z = Math.max(view.z, 0.5);
      setView({ z, x: size.w / 2 - (e.x - b.x) * z, y: size.h / 2 - (e.y - b.y) * z });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  if (!b?.width || !view) return <div ref={box} className="atlas-view"><p className="muted pad">{build ? "None of the shots could be placed yet." : "Loading…"}</p></div>;

  const toAtlas = (cx: number, cy: number) => [(cx - view.x) / view.z + b.x, (cy - view.y) / view.z + b.y] as const;
  const onWheel = (e: RWheelEvent) => {
    const r = box.current!.getBoundingClientRect();
    const cx = e.clientX - r.left, cy = e.clientY - r.top;
    const z = Math.min(4, Math.max(0.05, view.z * Math.exp(-e.deltaY * 0.0015)));
    setView({ z, x: cx - ((cx - view.x) * z) / view.z, y: cy - ((cy - view.y) * z) / view.z });
  };
  const onDown = (e: RPointerEvent) => {
    if ((e.target as HTMLElement).closest(".atlas-mark")) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) d.moved = true;
    setView({ ...view, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y });
  };
  const onUp = (e: RPointerEvent) => {
    const d = drag.current;
    drag.current = undefined;
    if (d && !d.moved) onSelect(undefined);
    void e;
  };
  const onDouble = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest(".atlas-mark")) return;
    const r = box.current!.getBoundingClientRect();
    const [x, y] = toAtlas(e.clientX - r.left, e.clientY - r.top);
    onPin(x, y);
  };

  const showNames = view.z > 0.45;
  return (
    <div ref={box} className="atlas-view" onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={onDouble}>
      {imageUrl && (
        <img
          className="atlas-img"
          src={imageUrl}
          alt=""
          draggable={false}
          style={{ width: b.width * view.z, height: b.height * view.z, transform: `translate(${view.x}px, ${view.y}px)` }}
        />
      )}
      {entries.map((e) => {
        const k = entryKey(e);
        const sx = (e.x - b.x) * view.z + view.x, sy = (e.y - b.y) * view.z + view.y;
        if (sx < -30 || sy < -30 || sx > size.w + 30 || sy > size.h + 30) return null;
        const st = e.node?.status;
        const name = e.name;
        return (
          <button
            key={k}
            className={`atlas-mark ${selected === k ? "on" : ""} ${dimOthers ? "hit" : ""}`}
            style={{ left: sx, top: sy, borderColor: st ? STATUS_COLOR[st] : "#e6c35c" }}
            onClick={() => onSelect(k)}
            title={name || undefined}
          >
            {e.note?.starred && <span className="atlas-star">★</span>}
            {e.node && e.node.icons.length > 0 && (
              <span className="atlas-icons">
                {e.node.icons.map((ic, i) => <span key={i} className="dot sm" style={{ background: kindColor(ic) }} />)}
              </span>
            )}
            {name && (showNames || selected === k || e.note?.starred) && <span className="atlas-name">{name}</span>}
          </button>
        );
      })}
      <div className="atlas-hint muted small">Scroll to zoom, drag to move, double-click to drop a pin. Atlas picture at {Math.round(sc * 100)}% size.</div>
    </div>
  );
}

function Details({ entry, names, kinds, onNote, onTeach, onNewKind, onRemovePin, onClose }: {
  entry: AtlasEntry;
  names: Record<string, string>;
  kinds: { id: string; label: string }[];
  onNote: (p: Partial<NodeNote>) => void;
  onTeach: (i: number, kind: string) => void;
  onNewKind: (i: number, label: string) => void;
  onRemovePin: () => void;
  onClose: () => void;
}) {
  const n = entry.node, tip = n?.tip;
  const [newKind, setNewKind] = useState<{ i: number; v: string }>();
  return (
    <div className="card atlas-details">
      <div className="atlas-details-head">
        <input className="atlas-name-input" placeholder={tip?.name ?? (n ? "Name this node" : "Pin name")} value={entry.note?.name ?? ""} onChange={(e) => onNote({ name: e.target.value })} />
        <button className={`chip ${entry.note?.starred ? "on" : ""}`} title="Bookmark this node" onClick={() => onNote({ starred: !entry.note?.starred })}>{entry.note?.starred ? "★ Saved" : "☆ Save"}</button>
        <button className="link" onClick={onClose}>✕</button>
      </div>
      {n && (
        <p className="small">
          <span style={{ color: STATUS_COLOR[n.status] }}>{STATUS_LABEL[n.status]}</span>
          {tip && <> · {tip.name}{tip.biome ? ` · ${tip.biome}` : ""}{tip.tier ? ` · Tier ${tip.tier}` : ""}</>}
          <span className="muted"> · seen {new Date(n.seen).toLocaleDateString()}</span>
        </p>
      )}
      {tip?.details.map((d, i) => <p key={i} className="small muted">{d}</p>)}
      {n && n.icons.length > 0 && (
        <div className="atlas-icon-edit">
          {n.icons.map((ic, i) => (
            <span key={i} className="atlas-icon-pick">
              <span className="dot" style={{ background: kindColor(ic) }} />
              {newKind?.i === i ? (
                <input autoFocus placeholder="Name, e.g. Breach" value={newKind.v} onChange={(e) => setNewKind({ i, v: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && newKind.v.trim()) { onNewKind(i, newKind.v.trim()); setNewKind(undefined); } }} onBlur={() => setNewKind(undefined)} />
              ) : (
                <select value={ic} onChange={(e) => (e.target.value === "__new" ? setNewKind({ i, v: "" }) : onTeach(i, e.target.value))} title="Wrong? Pick the right kind and similar icons follow">
                  {!kinds.some((k) => k.id === ic) && <option value={ic}>{iconLabel(ic, names)}</option>}
                  {kinds.filter((k) => k.id !== "unknown" || ic === "unknown").map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                  <option value="__new">New kind…</option>
                </select>
              )}
            </span>
          ))}
        </div>
      )}
      <textarea className="atlas-note" placeholder="Notes: what you ran here, what dropped, tablets used…" value={entry.note?.note ?? ""} onChange={(e) => onNote({ note: e.target.value })} />
      <TagInput key={entry.note?.id ?? "new"} tags={entry.note?.tags ?? []} onChange={(tags) => onNote({ tags })} />
      {!n && <button className="link small down" onClick={onRemovePin}>Remove pin</button>}
    </div>
  );
}

function TagInput({ tags, onChange }: { tags: string[]; onChange: (t: string[]) => void }) {
  const [v, setV] = useState(tags.join(", "));
  const commit = () => onChange(v.split(",").map((t) => t.trim()).filter(Boolean));
  return <input className="atlas-tags" placeholder="Tags, comma separated (juice, boss rush …)" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />;
}
