import { useEffect, useMemo, useState } from "react";
import { REGEX_PRESETS, buildRegex, escapeRegex, numberAtLeast, type RegexPresetKey } from "@poe-nav/core";
import { SavedSearches, Tabs, VendorRegex, type Tab } from "./RegexExtras";

type Mark = "want" | "avoid";
interface Threshold {
  text: string;
  min: number;
  numberFirst: boolean;
}
interface Saved {
  marks: Record<string, Mark>;
  thresholds: Threshold[];
  custom: string;
}

const LIMIT = 250;
const empty = (): Saved => ({ marks: {}, thresholds: [], custom: "" });

function load(key: string): Saved {
  try {
    return { ...empty(), ...JSON.parse(localStorage.getItem(`regex:${key}`) ?? "{}") };
  } catch {
    return empty();
  }
}

export function RegexPage() {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem("regex:tab") as Tab) ?? "waystone");
  useEffect(() => localStorage.setItem("regex:tab", tab), [tab]);
  if (tab === "vendor") return <VendorRegex tab={tab} setTab={setTab} />;
  return <ModRegex key={tab} preset={tab} setTab={setTab} />;
}

function ModRegex({ preset, setTab }: { preset: RegexPresetKey; setTab: (t: Tab) => void }) {
  const [all, setAll] = useState<Record<string, Saved>>(() =>
    Object.fromEntries(Object.keys(REGEX_PRESETS).map((k) => [k, load(k)])),
  );
  const state = all[preset];
  const setState = (next: Saved | ((s: Saved) => Saved)) =>
    setAll((a) => ({ ...a, [preset]: typeof next === "function" ? next(a[preset]) : next }));
  const [copied, setCopied] = useState(false);
  const [filter, setFilter] = useState("");

  useEffect(() => localStorage.setItem(`regex:${preset}`, JSON.stringify(state)), [state, preset]);

  const mods = REGEX_PRESETS[preset].mods;
  const groups = useMemo(() => [...new Set(mods.map((m) => m.group ?? "Other"))], [mods]);

  const result = useMemo(() => {
    const ids = (k: Mark) => Object.entries(state.marks).filter(([, v]) => v === k).map(([id]) => id);
    const extra = state.thresholds
      .filter((t) => t.text.trim())
      .map((t) => {
        const txt = escapeRegex(t.text.trim().toLowerCase());
        const num = numberAtLeast(t.min);
        return t.numberFirst ? `${num}%.*${txt}` : `${txt}.*${num}`;
      });
    if (state.custom.trim()) extra.push(state.custom.trim().replace(/"/g, ""));
    return buildRegex({ universe: mods, noise: [...REGEX_PRESETS[preset].noise], want: ids("want"), avoid: ids("avoid"), extra, limit: LIMIT });
  }, [state, mods, preset]);

  const cycle = (id: string) =>
    setState((s) => {
      const cur = s.marks[id];
      const next: Mark | undefined = cur === undefined ? "avoid" : cur === "avoid" ? "want" : undefined;
      const marks = { ...s.marks };
      if (next) marks[id] = next;
      else delete marks[id];
      return { ...s, marks };
    });

  const copy = async () => {
    await navigator.clipboard.writeText(result.regex);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  const f = filter.trim().toLowerCase();

  return (
    <div className="page single">
      <section className="content">
        <div className="toolbar">
          <Tabs tab={preset} setTab={setTab} />
          <input placeholder="Filter mods…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button onClick={() => setState(empty())}>Clear</button>
        </div>

        <div className="regex-out">
          <code>{result.regex || <span className="muted">Click mods below to build a search string.</span>}</code>
          <div className="regex-meta">
            <span className={result.overLimit ? "down" : "muted"}>{result.length} / {LIMIT} characters</span>
            <button disabled={!result.regex} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
          </div>
          <SavedSearches kind={preset} regex={result.regex} state={state} onLoad={(st) => setState(st as Saved)} />
          {result.ambiguous.length > 0 && (
            <div className="banner warn">Some mods share all their wording with others, so their match may be too broad.</div>
          )}
        </div>

        <p className="muted small">
          Click once to <b className="down">avoid</b> a mod, twice to <b className="up">require</b> it (any one of the
          required mods), three times to clear. Paste the result into the stash or vendor search box.
          The mod lists are a starter set, so check the wording in game.
        </p>

        <div className="modgrid">
          {groups.map((g) => {
            const list = mods.filter((m) => (m.group ?? "Other") === g && (!f || m.text.toLowerCase().includes(f)));
            if (!list.length) return null;
            return (
              <div key={g} className="modgroup">
                <h4>{g}</h4>
                {list.map((m) => (
                  <button key={m.id} className={`mod ${state.marks[m.id] ?? ""}`} onClick={() => cycle(m.id)}>
                    {m.text}
                  </button>
                ))}
              </div>
            );
          })}
        </div>

        <h3>Value thresholds</h3>
        <p className="muted small">Match a number at or above a minimum, e.g. at least 80% item rarity.</p>
        {state.thresholds.map((t, i) => (
          <div key={i} className="toolbar">
            <input placeholder="text, e.g. rarity" value={t.text} onChange={(e) => setState((s) => ({ ...s, thresholds: s.thresholds.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)) }))} />
            <label>at least <input type="number" min={0} max={999} value={t.min} onChange={(e) => setState((s) => ({ ...s, thresholds: s.thresholds.map((x, k) => (k === i ? { ...x, min: +e.target.value } : x)) }))} /></label>
            <select value={t.numberFirst ? "1" : "0"} onChange={(e) => setState((s) => ({ ...s, thresholds: s.thresholds.map((x, k) => (k === i ? { ...x, numberFirst: e.target.value === "1" } : x)) }))}>
              <option value="1">number comes first (80% increased …)</option>
              <option value="0">number comes after (Item Rarity: +80%)</option>
            </select>
            <button onClick={() => setState((s) => ({ ...s, thresholds: s.thresholds.filter((_, k) => k !== i) }))}>Remove</button>
          </div>
        ))}
        <button onClick={() => setState((s) => ({ ...s, thresholds: [...s.thresholds, { text: "", min: 50, numberFirst: false }] }))}>Add threshold</button>

        <h3>Custom clause</h3>
        <input className="wide" placeholder="Any extra regex, added as its own group" value={state.custom} onChange={(e) => setState((s) => ({ ...s, custom: e.target.value }))} />
      </section>
    </div>
  );
}
