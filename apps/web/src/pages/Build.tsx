// Build planner: import a Path of Building build (code or pobb.in/pastebin link), see its stats,
// gear and skills, look characters up on poe.ninja, and check what any item would change.

import { useEffect, useMemo, useState } from "react";
import { gearFromPob, ninjaCharacterUrl, type BaseTable, type PobBuild } from "@poe-nav/core";
import { importBuild, useBases, useBuilds } from "../buildStore";
import { useLeague } from "../hooks";
import { fmtNum, SwapView } from "../components/SwapView";
import { desktop } from "../desktop";

const SLOT_ORDER = ["Weapon 1", "Weapon 2", "Weapon 1 Swap", "Weapon 2 Swap", "Helmet", "Body Armour", "Gloves", "Boots", "Amulet", "Ring 1", "Ring 2", "Ring 3", "Belt", "Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3"];

type StatDef = [key: string, label: string, unit?: string];
const OFFENCE: StatDef[] = [["FullDPS", "Full DPS"], ["CombinedDPS", "Combined DPS"], ["TotalDPS", "Hit DPS"], ["TotalDot", "DoT DPS"], ["AverageHit", "Average hit"], ["Speed", "Attacks / casts per second"], ["CritChance", "Crit chance", "%"], ["CritMultiplier", "Crit multiplier", "x"], ["HitChance", "Hit chance", "%"]];
const DEFENCE: StatDef[] = [
  ["Life", "Life"], ["EnergyShield", "Energy shield"], ["Mana", "Mana"], ["Spirit", "Spirit"], ["SpiritUnreserved", "Unreserved spirit"],
  ["Armour", "Armour"], ["Evasion", "Evasion"], ["EvadeChance", "Evade chance", "%"], ["PhysicalDamageReduction", "Phys. reduction", "%"],
  ["EffectiveBlockChance", "Block", "%"], ["TotalEHP", "Effective hit pool"], ["PhysicalMaximumHitTaken", "Phys max hit"], ["FireMaximumHitTaken", "Fire max hit"],
  ["ColdMaximumHitTaken", "Cold max hit"], ["LightningMaximumHitTaken", "Lightning max hit"], ["ChaosMaximumHitTaken", "Chaos max hit"],
];
const RES: [string, string][] = [["Fire", "res-fire"], ["Cold", "res-cold"], ["Lightning", "res-lightning"], ["Chaos", "res-chaos"]];

function StatTable({ build, defs }: { build: PobBuild; defs: StatDef[] }) {
  const rows = defs.filter(([k]) => build.stats[k] !== undefined && build.stats[k] !== 0);
  if (!rows.length) return <div className="muted small">Not saved with this build.</div>;
  return (
    <table className="swap-table">
      <tbody>
        {rows.map(([k, label, unit]) => (
          <tr key={k}><td>{label}</td><td className="num">{fmtNum(build.stats[k])}{unit ?? ""}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function Summary({ build }: { build: PobBuild }) {
  const s = build.stats;
  return (
    <div className="bp-stats">
      <div className="card">
        <h3>Offence</h3>
        <StatTable build={build} defs={OFFENCE} />
        {build.skillDps.length > 1 && (
          <>
            <h4>Per skill</h4>
            <table className="swap-table"><tbody>{build.skillDps.map((d) => <tr key={d.name}><td>{d.name}</td><td className="num">{fmtNum(d.dps)}</td></tr>)}</tbody></table>
          </>
        )}
      </div>
      <div className="card">
        <h3>Defence</h3>
        <StatTable build={build} defs={DEFENCE} />
      </div>
      <div className="card">
        <h3>Resistances</h3>
        <div className="bp-res">
          {RES.map(([n, cls]) => {
            const v = s[`${n}Resist`] ?? 0;
            const over = s[`${n}ResistOverCap`] ?? 0;
            const capped = over > 0 || (n !== "Chaos" && v >= 75);
            return (
              <div key={n} className={`bp-resbox ${cls}`}>
                <div className="bp-resv">{fmtNum(v)}%</div>
                <div className="small">{n}</div>
                <div className={`small ${capped ? "up" : n === "Chaos" ? "muted" : "down"}`}>{over > 0 ? `+${fmtNum(over)}% over` : capped ? "capped" : n === "Chaos" ? "" : "below cap"}</div>
              </div>
            );
          })}
        </div>
        <h3>Attributes</h3>
        <table className="swap-table">
          <tbody>
            {(["Str", "Dex", "Int"] as const).map((a) => {
              const req = s[`Req${a}`] ?? 0;
              const have = s[a] ?? 0;
              return (
                <tr key={a}>
                  <td>{a === "Str" ? "Strength" : a === "Dex" ? "Dexterity" : "Intelligence"}</td>
                  <td className="num">{fmtNum(have)}</td>
                  <td className={`num small ${req > have ? "down" : "muted"}`}>{req ? `needs ${fmtNum(req)}` : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {s.EffectiveMovementSpeedMod !== undefined && <div className="muted small">Movement speed {s.EffectiveMovementSpeedMod >= 1 ? "+" : ""}{Math.round((s.EffectiveMovementSpeedMod - 1) * 100)}%</div>}
      </div>
    </div>
  );
}

function Gear({ build, bases }: { build: PobBuild; bases: BaseTable }) {
  const [open, setOpen] = useState<string>();
  const slots = Object.keys(build.slots).sort((a, b) => (SLOT_ORDER.indexOf(a) + 100 * +(SLOT_ORDER.indexOf(a) < 0)) - (SLOT_ORDER.indexOf(b) + 100 * +(SLOT_ORDER.indexOf(b) < 0)));
  if (!slots.length) return <div className="muted">No gear in this build.</div>;
  return (
    <div className="bp-gear">
      {slots.map((slot) => {
        const g = gearFromPob(build.items[build.slots[slot]].raw, bases);
        const isOpen = open === slot;
        return (
          <div key={slot} className={`bp-item ${isOpen ? "open" : ""}`} onClick={() => setOpen(isOpen ? undefined : slot)}>
            <div className="muted small">{slot}</div>
            <div className={`rarity-${g.rarity.toLowerCase()}`}>{g.name}</div>
            {g.baseType !== g.name && <div className="small muted">{g.baseType}</div>}
            {isOpen && (
              <>
                {(g.armour > 0 || g.evasion > 0 || g.es > 0) && (
                  <div className="small">{[g.armour && `Armour ${g.armour}`, g.evasion && `Evasion ${g.evasion}`, g.es && `ES ${g.es}`].filter(Boolean).join(" · ")}</div>
                )}
                {g.weapon && <div className="small">{g.weapon.phys.join("-")} physical, {g.weapon.aps} attacks/s</div>}
                <ul className="pc-mods small">{g.mods.map((m, i) => <li key={i}>{m}</li>)}</ul>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Skills({ build }: { build: PobBuild }) {
  const groups = build.skills.filter((s) => s.gems.length);
  if (!groups.length) return <div className="muted">No skills in this build.</div>;
  return (
    <div className="bp-skills">
      {groups.map((s, i) => (
        <div key={i} className={`bp-skill ${s.main ? "main" : ""} ${s.enabled ? "" : "off"}`}>
          <div className="small muted">{s.main ? "Main skill" : s.label ?? s.slot ?? `Group ${i + 1}`}</div>
          {s.gems.map((g, n) => (
            <div key={n} className={g.support ? "bp-support" : "bp-active"}>
              {g.name} <span className="muted small">{g.level}{g.quality ? ` / ${g.quality}%` : ""}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Lookup() {
  const { leagues, league } = useLeague();
  const [account, setAccount] = useState(() => localStorage.getItem("build:lookup-account") ?? "");
  const [character, setCharacter] = useState("");
  const [lg, setLg] = useState(league);
  useEffect(() => setLg((x) => x || league), [league]);
  const slug = leagues.find((l) => l.name === lg)?.slug ?? lg.toLowerCase().replace(/\s+/g, "");
  const url = account.trim() && character.trim() ? ninjaCharacterUrl(slug, account, character) : undefined;
  return (
    <div className="card bp-lookup">
      <h3>Look up a character</h3>
      <label className="bp-field"><span>Account</span><input value={account} placeholder="Name#1234" onChange={(e) => (setAccount(e.target.value), localStorage.setItem("build:lookup-account", e.target.value))} /></label>
      <label className="bp-field"><span>Character</span><input value={character} onChange={(e) => setCharacter(e.target.value)} /></label>
      <label className="bp-field"><span>League</span>
        <select value={lg} onChange={(e) => setLg(e.target.value)}>{leagues.map((l) => <option key={l.slug} value={l.name}>{l.name}</option>)}</select>
      </label>
      <a className={`button ${url ? "primary" : "disabled"}`} href={url} target="_blank" rel="noreferrer" onClick={(e) => !url && e.preventDefault()}>Open on poe.ninja</a>
      <p className="muted small">
        On the character's page, press <b>Path of Building</b> to copy its code, then paste it above. poe.ninja asks tools not to read its
        character data directly, so we open the page for you instead.
      </p>
    </div>
  );
}

export function BuildPage() {
  const bases = useBases();
  const { list, current, select, remove } = useBuilds();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [item, setItem] = useState("");
  const [tab, setTab] = useState<"stats" | "gear" | "skills" | "notes">("stats");

  // pasting an item anywhere on the page fills the compare box
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.clipboardData?.getData("text") ?? "";
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA" || (e.target as HTMLElement)?.tagName === "INPUT") return;
      if (/^Item Class:|^Rarity:/m.test(t)) setItem(t);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  const doImport = async () => {
    setBusy(true);
    setError(undefined);
    try {
      await importBuild(input);
      setInput("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const build = current?.build;
  const headline = useMemo(() => {
    if (!build) return "";
    return [build.ascendancy ? `${build.ascendancy} (${build.className})` : build.className, `level ${build.level}`, `${build.passives} passives`, build.treeVersion && `tree ${build.treeVersion.replace("_", ".")}`].filter(Boolean).join(" · ");
  }, [build]);

  return (
    <div className="page">
      <aside className="sidebar bp-side">
        <h3>Builds</h3>
        {list.length === 0 && <div className="muted small">None yet. Import one to start.</div>}
        {list.map((b) => (
          <div key={b.id} className={`bp-build ${b.id === current?.id ? "active" : ""}`}>
            <button className="linkish" onClick={() => select(b.id)}>{b.name}</button>
            <button className="linkish small muted" title="Remove" onClick={() => remove(b.id)}>✕</button>
          </div>
        ))}
        <h3>Import</h3>
        <textarea rows={4} value={input} placeholder="Path of Building code, or a pobb.in / pastebin link" onChange={(e) => setInput(e.target.value)} spellCheck={false} />
        <button className="primary" disabled={busy || !input.trim()} onClick={doImport}>{busy ? "Importing…" : "Import"}</button>
        {error && <div className="banner error small">{error}</div>}
        <p className="muted small">In Path of Building: Import/Export Build, then Generate and Copy.</p>
      </aside>
      <section className="content">
        {!build ? (
          <>
            <p className="intro">
              Import a Path of Building build to see its numbers and check items against it. Then hover any item in game and press{" "}
              <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> (desktop app), or paste it here, to see every stat that changes if you wear it.
            </p>
            <Lookup />
          </>
        ) : (
          <>
            <div className="bp-title">
              <h2>{current!.name}</h2>
              <div className="muted">{headline}</div>
              <div className="toolbar">
                <button onClick={() => navigator.clipboard.writeText(current!.code)}>Copy PoB code</button>
                {current!.source && <a href={current!.source} target="_blank" rel="noreferrer">Source</a>}
                {build.treeUrl && <a href={build.treeUrl} target="_blank" rel="noreferrer">Passive tree</a>}
                {desktop && <span className="muted small">Active build for Ctrl+Shift+C</span>}
              </div>
            </div>
            <div className="card bp-compare">
              <h3>Compare an item</h3>
              <textarea rows={item ? 4 : 3} value={item} placeholder="Copy an item in game with Ctrl+C and paste it here" onChange={(e) => setItem(e.target.value)} spellCheck={false} />
              {item && bases && <SwapView build={build} text={item} bases={bases} />}
            </div>
            <div className="seg bp-tabs">
              {(["stats", "gear", "skills", "notes"] as const).map((t) => (
                <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
              ))}
            </div>
            {tab === "stats" && <Summary build={build} />}
            {tab === "gear" && bases && <Gear build={build} bases={bases} />}
            {tab === "skills" && <Skills build={build} />}
            {tab === "notes" && (build.notes ? <pre className="bp-notes">{build.notes}</pre> : <div className="muted">No notes in this build.</div>)}
            <Lookup />
          </>
        )}
      </section>
    </div>
  );
}
