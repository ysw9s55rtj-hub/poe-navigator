// Campaign guide: every act's route as a checklist, a permanent-rewards tracker and a run timer.
// In the desktop app it follows you through the campaign by reading the game's log, and the
// overlay shows a compact "this zone, next zone" card you can pin over the game.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatDuration,
  isStep,
  levelAdvice,
  locateZone,
  rewardSteps,
  tallyRewards,
  zoneLevel,
  type CampaignData,
  type CampaignZone,
  type Seg,
  type ZonePos,
} from "@poe-nav/core";
import { desktop } from "../desktop";

let dataPromise: Promise<CampaignData> | undefined;
function useCampaign() {
  const [data, setData] = useState<CampaignData>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    dataPromise ??= fetch("/data/campaign-poe2.json").then((r) => {
      if (!r.ok) throw new Error(`Couldn't load the campaign route (${r.status})`);
      return r.json();
    });
    dataPromise.then(setData, (e) => setError(String(e.message ?? e)));
  }, []);
  return { data, error };
}

function useStored<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key);
      return s ? (JSON.parse(s) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(v)), [key, v]);
  // the small in-game window and the overlay share storage: pick up each other's changes
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key !== key || e.newValue === null) return;
      try { setV(JSON.parse(e.newValue) as T); } catch { /* ignore */ }
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, [key]);
  return [v, setV] as const;
}

interface Prefs {
  hideDone: boolean;
  /** skip everything marked optional */
  altRun: boolean;
  cues: boolean;
  tips: boolean;
  league: boolean;
  follow: boolean;
}
const DEFAULT_PREFS: Prefs = { hideDone: false, altRun: false, cues: true, tips: true, league: false, follow: true };

interface Run {
  start?: number;
  /** act index → ms since start when first reached */
  splits: Record<number, number>;
  finished?: number;
}

interface Live {
  area?: string;
  areaLevel?: number;
  character?: { name: string; class: string; level: number };
  error?: string;
}

function Segs({ segs }: { segs: Seg[] }) {
  return (
    <>
      {segs.map((s, i) =>
        s.k === "t" ? <Fragment key={i}>{s.s}</Fragment> : s.k === "opt" ? <span key={i} className="cg-opt">optional</span> : (
          <span key={i} className={s.k === "reward" ? `cg-reward ${s.v ?? ""}` : `cg-${s.k}`}>{s.s}</span>
        ),
      )}
    </>
  );
}

const noteShown = (type: string, league: string | undefined, p: Prefs) =>
  league ? p.league : type === "cue" ? p.cues : type === "tip" || type === "change" ? p.tips : true;

function Zone({
  zone, pos, here, done, toggle, prefs, setZoneDone, refEl, compact,
}: {
  zone: CampaignZone; pos: ZonePos; here: boolean; done: Set<string>; toggle: (id: string) => void; prefs: Prefs;
  setZoneDone: (z: CampaignZone, on: boolean) => void; refEl?: (el: HTMLElement | null) => void; compact?: boolean;
}) {
  const steps = zone.items.filter(isStep).filter((s) => !(prefs.altRun && s.opt));
  const n = steps.filter((s) => done.has(s.id)).length;
  const complete = steps.length > 0 && n === steps.length;
  return (
    <section ref={refEl} className={`cg-zone ${here ? "here" : ""} ${complete ? "complete" : ""}`} data-pos={`${pos.act}-${pos.zone}`}>
      {zone.phase && <div className="cg-phase">{zone.phase}</div>}
      <header>
        <h3>{zone.name}{zone.danger && <span className="cg-danger" title="Dangerous zone"> ⚠</span>}</h3>
        {zone.tags?.map((t) => <span key={t} className={`cg-tag ${/town/i.test(t) ? "town" : /waypoint/i.test(t) ? "wp" : ""}`}>{/waypoint/i.test(t) ? "WP" : t}</span>)}
        {zone.lvl && <span className="cg-lvl">Lvl {zone.lvl}</span>}
        {here && <span className="cg-here">You are here</span>}
        <span className="spacer" />
        {steps.length > 0 && (
          <button className="cg-count" onClick={() => setZoneDone(zone, !complete)} title={complete ? "Untick this zone" : "Tick off the whole zone"}>
            {n}/{steps.length}
          </button>
        )}
      </header>
      {zone.items.map((it, i) => {
        if (it.k === "note") {
          if (!noteShown(it.type, it.league, prefs) || (compact && it.type === "change")) return null;
          return (
            <div key={i} className={`cg-note ${it.type}`}>
              {it.label && <b className="cg-note-label">{it.league ? `${it.label} (league only)` : it.label}</b>}
              <Segs segs={it.segs} />
            </div>
          );
        }
        if (prefs.altRun && it.opt) return null;
        const d = done.has(it.id);
        if (prefs.hideDone && d) return null;
        return (
          <label key={it.id} className={`cg-step ${d ? "done" : ""}`}>
            <input type="checkbox" checked={d} onChange={() => toggle(it.id)} />
            <span><Segs segs={it.segs} /></span>
          </label>
        );
      })}
    </section>
  );
}

function LevelCard({ live, zone }: { live: Live; zone?: CampaignZone }) {
  const area = live.areaLevel ?? (zone ? zoneLevel(zone) : undefined);
  const adv = live.character && area ? levelAdvice(live.character.level, area) : undefined;
  return (
    <div className="cg-card">
      <h4>Right now</h4>
      {live.error ? <div className="muted small">{live.error}</div> : !live.area ? (
        <div className="muted small">{desktop ? "Waiting for the game: enter any zone and the guide jumps to it." : "In the desktop app the guide follows you through the campaign. Here, tick steps as you go."}</div>
      ) : (
        <>
          <div><b>{live.area}</b>{live.areaLevel ? <span className="muted"> · area level {live.areaLevel}</span> : null}</div>
          {live.character && <div className="muted small">{live.character.name}, level {live.character.level} {live.character.class}</div>}
          {adv && <div className={`cg-adv ${adv.kind}`}>{adv.text}</div>}
        </>
      )}
    </div>
  );
}

function RewardsCard({ data, done, toggle, jump }: { data: CampaignData; done: Set<string>; toggle: (id: string) => void; jump: (p: ZonePos) => void }) {
  const all = useMemo(() => rewardSteps(data), [data]);
  const got = all.filter((r) => done.has(r.step.id));
  const total = tallyRewards(all.flatMap((r) => r.rewards));
  const have = new Map(tallyRewards(got.flatMap((r) => r.rewards)).map((t) => [t.label + t.unit, t.value]));
  const [open, setOpen] = useState(false);
  return (
    <div className="cg-card">
      <h4>Permanent rewards <span className="muted small">{got.length}/{all.length}</span></h4>
      <div className="cg-tally">
        {total.slice(0, 8).map((t) => (
          <div key={t.label + t.unit} className={(have.get(t.label + t.unit) ?? 0) >= t.value ? "full" : ""}>
            <span>{t.label}</span>
            <b>{have.get(t.label + t.unit) ?? 0}{t.unit} / {t.value}{t.unit}</b>
          </div>
        ))}
      </div>
      <button className="linkish small" onClick={() => setOpen(!open)}>{open ? "Hide the list" : "Show every reward step"}</button>
      {open && (
        <div className="cg-reward-list">
          {all.map((r) => (
            <div key={r.step.id} className={done.has(r.step.id) ? "done" : ""}>
              <input type="checkbox" checked={done.has(r.step.id)} onChange={() => toggle(r.step.id)} />
              <button className="linkish" onClick={() => jump({ act: r.act, zone: r.zone })}>{data.acts[r.act].num ?? "Int"} · {data.acts[r.act].zones[r.zone].name}</button>
              <span className="muted">{r.rewards.join(", ")}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function useNow(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

function TimerCard({ data, run, setRun, act }: { data: CampaignData; run: Run; setRun: (r: Run) => void; act: number }) {
  const running = !!run.start && !run.finished;
  const now = useNow(running);
  const elapsed = run.start ? (run.finished ?? now) - run.start : 0;
  const [armed, setArmed] = useState(false);
  return (
    <div className="cg-card">
      <h4>Run timer</h4>
      <div className="cg-timer">{formatDuration(elapsed)}</div>
      <div className="toolbar">
        {!run.start && <button className="primary" onClick={() => setRun({ start: Date.now(), splits: { [act]: 0 } })}>Start</button>}
        {running && <button onClick={() => setRun({ ...run, finished: Date.now() })}>Finish</button>}
        {run.finished && <button onClick={() => setRun({ ...run, finished: undefined })}>Resume</button>}
        {run.start && (
          <button onClick={() => { if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 3000); return; } setArmed(false); setRun({ splits: {} }); }}>
            {armed ? "Click again to reset" : "Reset"}
          </button>
        )}
      </div>
      {run.start && (
        <table className="cg-splits">
          <tbody>
            {data.acts.map((a, i) => {
              const at = run.splits[i];
              const later = Object.entries(run.splits).map(([k, v]) => [Number(k), v] as const).filter(([k]) => k > i).sort((x, y) => x[0] - y[0]);
              const end = later.length ? later[0][1] : elapsed;
              const took = at === undefined ? undefined : end - at;
              return (
                <tr key={a.id} className={i === act ? "current" : ""}>
                  <td>{a.num ? `Act ${a.num}` : a.title}</td>
                  <td className="muted">{at === undefined ? "–" : formatDuration(at)}</td>
                  <td>{took === undefined ? "" : formatDuration(took)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="muted small">{desktop ? "Splits are taken when the game log shows you reaching a new act." : "Double-click a zone in the list to mark where you are; a split is taken when that reaches a new act."}</div>
    </div>
  );
}

function Filters({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Prefs) => void }) {
  const chip = (k: keyof Prefs, label: string, title: string) => (
    <button className={prefs[k] ? "active" : ""} onClick={() => setPrefs({ ...prefs, [k]: !prefs[k] })} title={title}>{label}</button>
  );
  return (
    <div className="seg cg-filters">
      {chip("hideDone", "Hide done", "Hide steps you've ticked")}
      {chip("altRun", "Skip optional", "Only the required steps, for a second character")}
      {chip("cues", "Visual cues", "Landmarks that point the way")}
      {chip("tips", "Tips", "Tips and patch changes")}
      {chip("league", "League notes", "Notes that only apply in a specific league")}
      {desktop && chip("follow", "Follow game", "Jump to the zone you enter in the game")}
    </div>
  );
}

export function CampaignPage({ mini, inOverlay }: { mini?: boolean; inOverlay?: boolean } = {}) {
  const { data, error } = useCampaign();
  const [doneList, setDoneList] = useStored<string[]>("campaign:done", []);
  const done = useMemo(() => new Set(doneList), [doneList]);
  const [prefs, setPrefs] = useStored<Prefs>("campaign:prefs", DEFAULT_PREFS);
  const p = { ...DEFAULT_PREFS, ...prefs };
  const [pos, setPos] = useStored<ZonePos>("campaign:pos", { act: 0, zone: 0 });
  const [act, setAct] = useState(pos.act);
  const [run, setRun] = useStored<Run>("campaign:run", { splits: {} });
  const [live, setLive] = useState<Live>({});
  const zoneEls = useRef(new Map<string, HTMLElement>());

  const toggle = useCallback((id: string) => setDoneList((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])), [setDoneList]);
  const setZoneDone = useCallback((z: CampaignZone, on: boolean) => {
    const ids = z.items.filter(isStep).map((s) => s.id);
    setDoneList((l) => (on ? [...new Set([...l, ...ids])] : l.filter((x) => !ids.includes(x))));
  }, [setDoneList]);

  const posRef = useRef(pos);
  posRef.current = pos;
  const runRef = useRef(run);
  runRef.current = run;
  const moveTo = useCallback((np: ZonePos, scroll = true) => {
    setPos(np);
    setAct(np.act);
    const r = runRef.current;
    if (r.start && !r.finished && r.splits[np.act] === undefined && np.act > posRef.current.act) setRun({ ...r, splits: { ...r.splits, [np.act]: Date.now() - r.start } });
    if (scroll) setTimeout(() => zoneEls.current.get(`${np.act}-${np.zone}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }, [setPos, setRun]);

  // follow the game: poll its log for the zone you're in
  const lastArea = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!desktop || !data) return;
    let stop = false;
    const tick = async () => {
      const a = await desktop!.gameArea().catch((e) => ({ error: String(e) }) as Awaited<ReturnType<NonNullable<typeof desktop>["gameArea"]>>);
      if (stop) return;
      setLive({ area: a.name, areaLevel: a.level, character: a.character, error: a.error });
      if (a.name && a.name !== lastArea.current) {
        const first = lastArea.current === undefined;
        lastArea.current = a.name;
        if (p.follow) {
          const np = locateZone(data, a.name, posRef.current);
          if (np && (np.act !== posRef.current.act || np.zone !== posRef.current.zone || first)) moveTo(np);
        }
      }
    };
    void tick();
    const t = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(t); };
  }, [data, p.follow, moveTo]);

  if (error) return <div className="page single"><p className="down">{error}</p></div>;
  if (!data) return <div className="page single"><p className="muted">Loading the campaign route…</p></div>;

  const a = data.acts[act];
  const actSteps = (i: number) => data.acts[i].zones.flatMap((z) => z.items.filter(isStep)).filter((s) => !(p.altRun && s.opt));
  const pct = (i: number) => {
    const s = actSteps(i);
    return s.length ? Math.round((100 * s.filter((x) => done.has(x.id)).length) / s.length) : 0;
  };
  const curZone = data.acts[pos.act]?.zones[pos.zone];
  const credit = (
    <p className="muted small cg-credit">
      Route and notes from the <a href={data.source.site} target="_blank" rel="noreferrer">PoE2 Guide by domistae</a> (MIT licence,{" "}
      <a href={data.source.url} target="_blank" rel="noreferrer">source</a>). Spotted a mistake? Report it there so everyone benefits.
    </p>
  );
  const zoneProps = (z: CampaignZone, ai: number, zi: number) => ({
    zone: z, pos: { act: ai, zone: zi }, here: pos.act === ai && pos.zone === zi, done, toggle, prefs: p, setZoneDone,
    refEl: (el: HTMLElement | null) => { if (el) zoneEls.current.set(`${ai}-${zi}`, el); },
  });

  if (mini) return <Hud data={data} pos={pos} moveTo={moveTo} done={done} toggle={toggle} prefs={p} live={live} />;

  return (
    <div className="page single wide">
      <div className="cg">
        <aside className="cg-rail">
          {data.acts.map((x, i) => (
            <button key={x.id} className={`cg-act ${i === act ? "active" : ""}`} onClick={() => setAct(i)}>
              <span>{x.num ? `Act ${x.num}` : x.title}</span>
              <span className="muted small">{x.levels ? `Lvl ${x.levels}` : ""}</span>
              <div className="cg-bar"><div style={{ width: `${pct(i)}%` }} /></div>
            </button>
          ))}
          <div className="cg-zonelist">
            {a.zones.map((z, zi) => {
              const s = z.items.filter(isStep).filter((x) => !(p.altRun && x.opt));
              const c = s.length > 0 && s.every((x) => done.has(x.id));
              return (
                <button key={zi} className={`${pos.act === act && pos.zone === zi ? "here" : ""} ${c ? "complete" : ""}`}
                  onClick={() => zoneEls.current.get(`${act}-${zi}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
                  onDoubleClick={() => moveTo({ act, zone: zi })} title="Click to scroll there, double-click to mark it as where you are">
                  {c ? "✓ " : ""}{z.name}
                </button>
              );
            })}
          </div>
        </aside>
        <main className="cg-main">
          <div className="cg-head">
            <div>
              <h2>{a.num ? `Act ${a.num}: ` : ""}{a.title}</h2>
              <div className="muted small">{a.levels ? `Level ${a.levels} · ` : ""}{pct(act)}% done</div>
            </div>
            <span className="spacer" />
            {inOverlay && desktop && (
              <button className="primary" onClick={() => { void desktop!.toggleHud(true); void desktop!.hide(); }} title="A small guide that stays on screen while you play (Ctrl+Shift+G)">
                Small in-game guide
              </button>
            )}
          </div>
          <Filters prefs={p} setPrefs={setPrefs} />
          {a.rewards.length > 0 && (
            <div className="cg-chips"><span className="muted small">Act rewards</span>{a.rewards.map((r) => <span key={r} className="cg-reward perm">{r}</span>)}</div>
          )}
          {a.notes.map((n) => (
            <details key={n.title} className="cg-notes">
              <summary>{n.title}</summary>
              <ul>{n.items.map((it, i) => <li key={i}><Segs segs={it} /></li>)}</ul>
            </details>
          ))}
          {a.zones.map((z, zi) => <Zone key={zi} {...zoneProps(z, act, zi)} />)}
          <div className="toolbar">
            {act > 0 && <button onClick={() => setAct(act - 1)}>← {data.acts[act - 1].num ? `Act ${data.acts[act - 1].num}` : data.acts[act - 1].title}</button>}
            <span className="spacer" />
            {act < data.acts.length - 1 && <button onClick={() => { setAct(act + 1); window.scrollTo({ top: 0 }); }}>{data.acts[act + 1].num ? `Act ${data.acts[act + 1].num}` : data.acts[act + 1].title} →</button>}
          </div>
          {credit}
        </main>
        <aside className="cg-side">
          <LevelCard live={live} zone={curZone} />
          <RewardsCard data={data} done={done} toggle={toggle} jump={(np) => { setAct(np.act); setTimeout(() => zoneEls.current.get(`${np.act}-${np.zone}`)?.scrollIntoView({ behavior: "smooth" }), 50); }} />
          <TimerCard data={data} run={run} setRun={setRun} act={pos.act} />
          <div className="cg-card">
            <h4>Progress</h4>
            <div className="muted small">{doneList.length} steps ticked across all acts.</div>
            <ResetButton onReset={() => { setDoneList([]); moveTo({ act: 0, zone: 0 }, false); }} />
          </div>
        </aside>
      </div>
    </div>
  );
}

// ---- the small in-game guide: zone, the next few steps, the next zone ----

const HUD_STEPS = 4;

function Hud({ data, pos, moveTo, done, toggle, prefs, live }: {
  data: CampaignData; pos: ZonePos; moveTo: (p: ZonePos, scroll?: boolean) => void; done: Set<string>;
  toggle: (id: string) => void; prefs: Prefs; live: Live;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.documentElement.classList.add("hud-mode");
    const el = ref.current;
    if (!el || !desktop) return;
    const ro = new ResizeObserver(() => void desktop!.resizeHud(el.offsetHeight + 2));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const drag = useRef<{ x: number; y: number }>(undefined);
  const onDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest("button")) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    drag.current = { x: e.screenX, y: e.screenY };
  };
  const onMove = (e: React.PointerEvent, done = false) => {
    if (!drag.current) return;
    const dx = e.screenX - drag.current.x;
    const dy = e.screenY - drag.current.y;
    drag.current = done ? undefined : { x: e.screenX, y: e.screenY };
    if (dx || dy || done) void desktop?.moveHud(dx, dy, done);
  };

  const flat = useMemo(() => data.acts.flatMap((x, ai) => x.zones.map((_, zi) => ({ act: ai, zone: zi }))), [data]);
  const idx = Math.max(0, flat.findIndex((f) => f.act === pos.act && f.zone === pos.zone));
  const go = (d: number) => moveTo(flat[Math.min(flat.length - 1, Math.max(0, idx + d))], false);
  const zone = data.acts[pos.act]?.zones[pos.zone];
  const next = flat[idx + 1] && data.acts[flat[idx + 1].act].zones[flat[idx + 1].zone];
  if (!zone) return null;
  const steps = zone.items.filter(isStep).filter((s) => !(prefs.altRun && s.opt));
  const left = steps.filter((s) => !done.has(s.id));
  const area = live.areaLevel ?? zoneLevel(zone);
  const adv = live.character && area ? levelAdvice(live.character.level, area) : undefined;
  const actName = data.acts[pos.act].num ? `Act ${data.acts[pos.act].num}` : "Interludes";

  return (
    <div ref={ref} className="cg-hud">
      <div className="cg-hud-head" onPointerDown={onDown} onPointerMove={(e) => onMove(e)} onPointerUp={(e) => onMove(e, true)} title="Drag to move">
        <span className="cg-hud-zone">{zone.name}</span>
        <span className="cg-hud-meta">{actName}{zone.lvl ? ` · ${zone.lvl}` : ""}</span>
        <span className="spacer" />
        <button onClick={() => go(-1)} title="Previous zone">‹</button>
        <button onClick={() => go(1)} title="Next zone">›</button>
        {desktop && <button onClick={() => void desktop!.expandHud()} title="Open the full guide">⤢</button>}
        {desktop && <button onClick={() => void desktop!.toggleHud(false)} title="Close (Ctrl+Shift+G)">✕</button>}
      </div>
      {adv && adv.kind !== "ok" && <div className={`cg-hud-adv ${adv.kind}`}>{adv.kind === "over" ? `Over-levelled by ${live.character!.level - area!}` : `Under-levelled by ${area! - live.character!.level}`}</div>}
      {left.slice(0, HUD_STEPS).map((s) => (
        <label key={s.id} className="cg-hud-step">
          <input type="checkbox" checked={false} onChange={() => toggle(s.id)} />
          <span><Segs segs={s.segs} /></span>
        </label>
      ))}
      {left.length > HUD_STEPS && <div className="cg-hud-more">+{left.length - HUD_STEPS} more</div>}
      {steps.length > 0 && left.length === 0 && <div className="cg-hud-done">Zone done ✓</div>}
      {next && <div className="cg-hud-next">Next: <b>{next.name}</b></div>}
    </div>
  );
}

function ResetButton({ onReset }: { onReset: () => void }) {
  const [armed, setArmed] = useState(false);
  return (
    <button onClick={() => { if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 3000); return; } setArmed(false); onReset(); }}>
      {armed ? "Click again: untick everything" : "Start a new character"}
    </button>
  );
}
