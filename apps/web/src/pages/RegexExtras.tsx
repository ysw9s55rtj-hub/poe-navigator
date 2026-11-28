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

const STORE = "regex:saved";
function loadSaved(): SavedSearch[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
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
  const rename = (s: SavedSearch) => {
    const n = prompt("New name", s.name)?.trim();
    if (n) setSaved((all) => all.map((x) => (x.id === s.id ? { ...x, name: n } : x)));
  };

  return (
    <div className="saved">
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
              <button className="linkish" onClick={() => onLoad(structuredClone(s.state))} title={s.regex}>{s.name}</button>
              <button onClick={() => copy(s)}>{copied === s.id ? "Copied" : "Copy"}</button>
              <button onClick={() => rename(s)}>Rename</button>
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
