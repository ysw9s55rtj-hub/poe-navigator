import { useEffect, useMemo, useState } from "react";
import { REGEX_PRESETS, VENDOR_RULES, VENDOR_STARTERS, buildVendorRegex, type RegexPresetKey, type VendorRule } from "@poe-nav/core";

export type Tab = RegexPresetKey | "vendor";

export function Tabs({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const keys: Tab[] = [...(Object.keys(REGEX_PRESETS) as RegexPresetKey[]), "vendor"];
  const label = (k: Tab) => (k === "vendor" ? "Vendor" : REGEX_PRESETS[k].label);
  return (
    <div className="seg">
      {keys.map((k) => (
        <button key={k} className={k === tab ? "active" : ""} onClick={() => setTab(k)}>{label(k)}</button>
      ))}
    </div>
  );
}

// ---- named saved searches, per kind ----

interface SavedSearch {
  id: string;
  name: string;
  kind: Tab;
  regex: string;
  state: unknown;
}

// "regex:saved" always holds the active profile's searches (the desktop app reads it for Shift+1…8);
// the other profiles are parked in "regex:profiles".
const STORE = "regex:saved";
const PROFILES = "regex:profiles";
const ACTIVE = "regex:profile";
const DEFAULT_PROFILE = "Default";
function loadSaved(): SavedSearch[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
}
function loadProfiles(): Record<string, SavedSearch[]> {
  try {
    return JSON.parse(localStorage.getItem(PROFILES) ?? "{}");
  } catch {
    return {};
  }
}
const activeProfile = () => localStorage.getItem(ACTIVE) ?? DEFAULT_PROFILE;

function ProfileBar({ saved, setSaved }: { saved: SavedSearch[]; setSaved: (s: SavedSearch[]) => void }) {
  const [active, setActive] = useState(activeProfile);
  const [profiles, setProfiles] = useState(loadProfiles);
  const names = [...new Set([DEFAULT_PROFILE, active, ...Object.keys(profiles)])];
  const persist = (p: Record<string, SavedSearch[]>, a: string) => {
    setProfiles(p);
    setActive(a);
    localStorage.setItem(PROFILES, JSON.stringify(p));
    localStorage.setItem(ACTIVE, a);
  };
  const switchTo = (name: string, from = active) => {
    const parked = { ...profiles, [from]: saved };
    const next = parked[name] ?? [];
    delete parked[name];
    persist(parked, name);
    setSaved(next);
  };
  // window.prompt/confirm don't exist in the desktop app, so names are typed inline
  const [draft, setDraft] = useState("");
  const [armed, setArmed] = useState(false);
  const n = draft.trim();
  const create = () => {
    if (n && !names.includes(n)) { switchTo(n); setDraft(""); }
  };
  const rename = () => {
    if (!n || names.includes(n)) return;
    persist(profiles, n);
    setDraft("");
  };
  const remove = () => {
    if (names.length < 2) return;
    if (!armed) { setArmed(true); setTimeout(() => setArmed(false), 3000); return; }
    setArmed(false);
    const other = names.find((x) => x !== active)!;
    const parked = { ...profiles };
    const next = parked[other] ?? [];
    delete parked[other];
    persist(parked, other);
    setSaved(next);
  };
  return (
    <div className="toolbar profile-bar" title="Each profile has its own saved searches and Shift+1…8 hotkeys">
      <span className="muted small">Profile</span>
      <select value={active} onChange={(e) => switchTo(e.target.value)}>
        {names.map((n) => <option key={n}>{n}</option>)}
      </select>
      <input placeholder="Profile name, e.g. Mapping" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
      <button onClick={create} disabled={!n || names.includes(n)}>New profile</button>
      <button onClick={rename} disabled={!n || names.includes(n)} title="Rename the current profile to the typed name">Rename</button>
      <button onClick={remove} disabled={names.length < 2}>{armed ? "Click again to delete" : "Delete"}</button>
    </div>
  );
}

export function SavedSearches({ kind, regex, state, onLoad }: { kind: Tab; regex: string; state: unknown; onLoad: (state: unknown) => void }) {
  const [saved, setSaved] = useState<SavedSearch[]>(loadSaved);
  const [name, setName] = useState("");
  const [copied, setCopied] = useState<string>();
  useEffect(() => localStorage.setItem(STORE, JSON.stringify(saved)), [saved]);
  const mine = saved.filter((s) => s.kind === kind);

  const save = () => {
    const n = name.trim() || `Search ${mine.length + 1}`;
    setSaved((all) => {
      const existing = all.find((s) => s.kind === kind && s.name === n);
      const entry: SavedSearch = { id: existing?.id ?? crypto.randomUUID(), name: n, kind, regex, state: structuredClone(state) };
      return existing ? all.map((s) => (s.id === existing.id ? entry : s)) : [...all, entry];
    });
    setName("");
  };
  const copy = async (s: SavedSearch) => {
    await navigator.clipboard.writeText(s.regex);
    setCopied(s.id);
    setTimeout(() => setCopied(undefined), 1200);
  };
  const [editing, setEditing] = useState<string>();
  const [editName, setEditName] = useState("");
  const rename = (s: SavedSearch) => {
    if (editing !== s.id) { setEditing(s.id); setEditName(s.name); return; }
    const n = editName.trim();
    if (n) setSaved((all) => all.map((x) => (x.id === s.id ? { ...x, name: n } : x)));
    setEditing(undefined);
  };

  const move = (s: SavedSearch, dir: -1 | 1) =>
    setSaved((all) => {
      const i = all.indexOf(s);
      const j = i + dir;
      if (j < 0 || j >= all.length) return all;
      const next = [...all];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  return (
    <div className="saved">
      <ProfileBar saved={saved} setSaved={setSaved} />
      <div className="toolbar">
        <input placeholder="Name this search (same name overwrites)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && regex && save()} />
        <button disabled={!regex} onClick={save}>Save</button>
      </div>
      {mine.length > 0 && (
        <div className="saved-list">
          {mine.map((s) => {
            const slot = saved.indexOf(s) + 1; // hotkeys use the position across all saved searches
            return (
            <div key={s.id} className="saved-item">
              <span className="saved-key" title={slot <= 8 ? `Shift+${slot} in the desktop app` : "Only the first 8 saved searches get hotkeys"}>{slot <= 8 ? `⇧${slot}` : ""}</span>
              {editing === s.id ? (
                <input autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && rename(s)} />
              ) : (
                <button className="linkish" onClick={() => onLoad(structuredClone(s.state))} title={s.regex}>{s.name}</button>
              )}
              <button onClick={() => copy(s)}>{copied === s.id ? "Copied" : "Copy"}</button>
              <button onClick={() => rename(s)}>{editing === s.id ? "Done" : "Rename"}</button>
              <button onClick={() => move(s, -1)} title="Earlier hotkey">▲</button>
              <button onClick={() => move(s, 1)} title="Later hotkey">▼</button>
              <button onClick={() => setSaved((all) => all.filter((x) => x.id !== s.id))}>✕</button>
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---- vendor builder ----

const VSTORE = "regex:vendor";

export function VendorRegex({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const [rules, setRules] = useState<VendorRule[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(VSTORE) ?? "null") ?? VENDOR_STARTERS[0].rules;
    } catch {
      return VENDOR_STARTERS[0].rules;
    }
  });
  const [copied, setCopied] = useState(false);
  useEffect(() => localStorage.setItem(VSTORE, JSON.stringify(rules)), [rules]);
  const regex = useMemo(() => buildVendorRegex(rules), [rules]);
  const on = (id: string) => rules.find((r) => r.id === id);
  const toggle = (id: string, min: number) =>
    setRules((rs) => (rs.some((r) => r.id === id) ? rs.filter((r) => r.id !== id) : [...rs, { id, min }]));
  const setMin = (id: string, min: number) => setRules((rs) => rs.map((r) => (r.id === id ? { ...r, min } : r)));

  return (
    <div className="page single">
      <section className="content">
        <div className="toolbar">
          <Tabs tab={tab} setTab={setTab} />
          <span className="muted small">Starters:</span>
          {VENDOR_STARTERS.map((p) => <button key={p.name} onClick={() => setRules(p.rules)}>{p.name}</button>)}
          <button onClick={() => setRules([])}>Clear</button>
        </div>
        <div className="regex-out">
          <code>{regex || <span className="muted">Pick what you're shopping for below.</span>}</code>
          <div className="regex-meta">
            <span className={regex.length > 250 ? "down" : "muted"}>{regex.length} / 250 characters</span>
            <button disabled={!regex} onClick={async () => { await navigator.clipboard.writeText(regex); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>{copied ? "Copied" : "Copy"}</button>
          </div>
          <SavedSearches kind="vendor" regex={regex} state={rules} onLoad={(st) => setRules(st as VendorRule[])} />
        </div>
        <p className="muted small">
          Paste into the search box at any vendor. Items with any of the ticked mods light up. Save one search per act
          and the desktop overlay will put them on Shift+1, Shift+2 and so on.
        </p>
        <div className="vendor-rules">
          {VENDOR_RULES.map((d) => {
            const r = on(d.id);
            return (
              <div key={d.id} className={`vendor-rule ${r ? "on" : ""}`}>
                <label className="check">
                  <input type="checkbox" checked={!!r} onChange={() => toggle(d.id, d.steps[0])} /> {d.label}
                </label>
                <div className="steps">
                  {d.steps.map((s) => (
                    <button key={s} className={r?.min === s ? "active" : ""} onClick={() => (r ? setMin(d.id, s) : toggle(d.id, s))}>
                      {s}+
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
