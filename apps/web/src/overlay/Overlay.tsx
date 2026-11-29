// In-game overlay UI, shown by the desktop app over the game.
// In a normal browser, open /overlay?view=launcher (or price, economy, …) to preview it.

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { parseItemText, priceCheck, priceScreenText, formatPrice } from "@poe-nav/core";
import { TradeSearch } from "../components/TradeSearch";
import { DISCLAIMER } from "../disclaimer";
import { useAllPrices, useLeague } from "../hooks";
import { AllUnits, Change, Price, Sparkline } from "../components/Price";
import { EconomyPage } from "../pages/Economy";
import { InvestPage } from "../pages/Invest";
import { RegexPage } from "../pages/Regex";
import { LootFilterPage } from "../pages/LootFilter";
import { HeatmapPage } from "../pages/Heatmap";
import { FlippingPage } from "../pages/Flipping";
import { PriceCheckPage } from "../pages/PriceCheck";
import { CraftPage } from "../pages/Craft";
import { CampaignPage } from "../pages/Campaign";
import { StashPage } from "../pages/Stash";
import { BuildPage } from "../pages/Build";
import { SwapView } from "../components/SwapView";
import { useBases, useBuilds } from "../buildStore";
import { AtlasPage } from "../pages/Atlas";
import { addShot } from "../atlas/store";
import { addCopiedText } from "../stashStore";
import { desktop, type DesktopSettings, type Hotkeys, type UpdateStatus } from "../desktop";

type View = "launcher" | "price" | "settings" | "welcome" | ToolId;
type ToolId = "build" | "campaign" | "atlas" | "stash" | "economy" | "invest" | "craft" | "regex" | "loot-filter" | "heatmap" | "flipping" | "price-check";

interface Tool { id: ToolId; label: string; hint: string; hotkey?: keyof Hotkeys; render: () => ReactNode }
const TOOLS: Tool[] = [
  { id: "campaign", label: "Campaign guide", hint: "Route for every act; Ctrl+Shift+G for the small in-game version", render: () => <CampaignPage inOverlay /> },
  { id: "build", label: "Build planner", hint: "Your Path of Building builds; Ctrl+Shift+C over an item shows what it changes", render: () => <BuildPage /> },
  { id: "atlas", label: "Atlas map", hint: "Stitched atlas with every node, icon, note and bookmark; Ctrl+Shift+A adds a shot", render: () => <AtlasPage /> },
  { id: "economy", label: "Economy", hint: "Prices for every category, searchable", hotkey: "economy", render: () => <EconomyPage /> },
  { id: "stash", label: "Stash value", hint: "Listed items, copied items and currency, priced live", render: () => <StashPage /> },
  { id: "invest", label: "Invest", hint: "Screener, hold list, profit calculator", hotkey: "invest", render: () => <InvestPage /> },
  { id: "craft", label: "Craft", hint: "Crafting bench and cost simulator", render: () => <CraftPage /> },
  { id: "regex", label: "Regex", hint: "Waystone, tablet, relic and vendor searches", hotkey: "regex", render: () => <RegexPage /> },
  { id: "loot-filter", label: "Loot filter", hint: "Scan loot, restyle or hide items, price tiers", hotkey: "lootFilter", render: () => <LootFilterPage /> },
  { id: "heatmap", label: "Heatmap", hint: "Where the market is moving", render: () => <HeatmapPage /> },
  { id: "flipping", label: "Flipping", hint: "Spreads and weekly lows", render: () => <FlippingPage /> },
  { id: "price-check", label: "Price check", hint: "Paste any item", hotkey: "priceCheck", render: () => <PriceCheckPage /> },
];

const pretty = (accel?: string) => (accel ?? "").replace(/Control/g, "Ctrl").replace(/\+/g, " + ");

function useDesktopSettings() {
  const [s, setS] = useState<DesktopSettings>();
  useEffect(() => {
    desktop?.getSettings().then(setS);
  }, []);
  return [s, async (n: DesktopSettings) => setS(await desktop!.setSettings(n))] as const;
}

function useUpdate() {
  const [u, setU] = useState<UpdateStatus>();
  useEffect(() => {
    if (!desktop) return;
    void desktop.updateStatus().then(setU);
    return desktop.onUpdateReady(() => void desktop!.updateStatus().then(setU));
  }, []);
  return [u, setU] as const;
}

// ---- launcher: a searchable command palette ----
function Launcher({ open, hotkeys }: { open: (v: View) => void; hotkeys?: Hotkeys }) {
  const [update] = useUpdate();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const items = useMemo(() => {
    const all: { id: View; label: string; hint: string; key?: string }[] = [
      ...TOOLS.map((t) => ({ id: t.id as View, label: t.label, hint: t.hint, key: t.hotkey ? (hotkeys?.[t.hotkey] as string) : undefined })),
      { id: "settings", label: "Settings and hotkeys", hint: "Change shortcuts and behaviour" },
    ];
    const ql = q.trim().toLowerCase();
    return ql ? all.filter((i) => (i.label + " " + i.hint).toLowerCase().includes(ql)) : all;
  }, [q, hotkeys]);
  return (
    <div className="ov-launcher" onClick={(e) => e.stopPropagation()}>
      <div className="ov-brand"><img src="/favicon.svg" alt="" width={22} /> POE Navigator</div>
      {update?.ready && (
        <div className="ov-update">
          Version {update.ready} is ready.
          <button className="primary" onClick={() => desktop?.installUpdate()}>Restart to update</button>
        </div>
      )}
      <input
        ref={ref}
        placeholder="Type to find a tool…"
        value={q}
        onChange={(e) => { setQ(e.target.value); setSel(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setSel((s) => Math.min(items.length - 1, s + 1));
          if (e.key === "ArrowUp") setSel((s) => Math.max(0, s - 1));
          if (e.key === "Enter" && items[sel]) open(items[sel].id);
        }}
      />
      <div className="ov-tools">
        {items.map((i, k) => (
          <button key={i.id} className={k === sel ? "sel" : ""} onMouseEnter={() => setSel(k)} onClick={() => open(i.id)}>
            <b>{i.label}</b>
            <span className="muted">{i.hint}</span>
            {i.key && <kbd>{pretty(i.key)}</kbd>}
          </button>
        ))}
      </div>
      {hotkeys?.regexSlots && <div className="muted small">Shift + 1…8 pastes your saved searches into the game's search box.</div>}
    </div>
  );
}

// ---- compact price popup next to the cursor ----
function PricePopup({ text, cursor, inline, refresh }: { text: string; cursor?: { x: number; y: number }; inline?: boolean; refresh?: number }) {
  const { data, loading, error } = useAllPrices(true, refresh);
  const { league } = useLeague();
  const [added, setAdded] = useState(false);
  const parsed = useMemo(() => parseItemText(text), [text]);
  const result = useMemo(() => (parsed && data.length ? priceCheck(parsed, data) : undefined), [parsed, data]);
  const ov = result?.match?.overview ?? data[0];
  const w = 340;
  const style = inline
    ? {}
    : cursor
    ? { left: Math.min(Math.max(8, cursor.x + 24), window.innerWidth - w - 8), top: Math.min(Math.max(8, cursor.y - 40), window.innerHeight - 320) }
    : { left: "50%", top: "30%", transform: "translateX(-50%)" };
  return (
    <div className="ov-price" style={{ ...style, width: w }} onClick={(e) => e.stopPropagation()}>
      <div className="ov-price-name">{parsed?.name}{parsed && parsed.baseType !== parsed.name && <small> {parsed.baseType}</small>}</div>
      {loading && <div className="muted">Loading prices…</div>}
      {error && <div className="down">{error}</div>}
      {result?.match && ov ? (
        <>
          <div className="ov-price-main"><Price value={result.match.item.value} primary={ov.primary} rates={ov.rates} /></div>
          <AllUnits value={result.match.item.value} rates={ov.rates} />
          {parsed?.stackSize && parsed.stackSize > 1 && result.total !== undefined && (
            <div>Stack of {parsed.stackSize}: <Price value={result.total} primary={ov.primary} rates={ov.rates} /></div>
          )}
          <div className="ov-price-trend"><Sparkline up={(result.match.item.change ?? 0) >= 0} data={result.match.item.sparkline} width={140} height={30} /> <Change pct={result.match.item.change} /> 7d</div>
          <div className="muted small">
            {result.match.item.listings !== undefined ? `${result.match.item.listings} listings` : `volume ${formatPrice(result.match.item.volume)} div/day`}
            {result.match.item.lowConfidence && " · low confidence"}
          </div>
          {result.variants.length > 0 && (
            <div className="muted small">Other versions: {result.variants.slice(0, 3).map((v) => `${v.item.baseType ?? v.item.name} ${formatPrice(v.item.value)} div`).join(" · ")}</div>
          )}
        </>
      ) : (
        result && (
          <>
            <div className="muted">{result.reason}</div>
            {ov && result.variants.length > 0 && (
              <ul className="rt-list">
                {result.variants.slice(0, 6).map((v) => (
                  <li key={v.item.category + v.item.id}>
                    <span className="nm">{v.item.name}{v.item.baseType && v.item.baseType !== parsed?.baseType && <small className="muted"> {v.item.baseType}</small>}</span>
                    <span className="num"><Price value={v.item.value} primary={v.overview.primary} rates={v.overview.rates} /></span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )
      )}
      {!parsed && <div className="muted">Nothing was copied. Point at an item in game and press the price check key again.</div>}
      {parsed && result && (result.trade || parsed.rarity === "Unique") && league && <TradeSearch parsed={parsed} league={league} compact overviews={data} />}
      {parsed && result?.match && (
        <button className="ov-add-stash" disabled={added || !league} onClick={() => { addCopiedText(league, text); setAdded(true); }}>
          {added ? "Added to stash value" : "Add to stash value"}
        </button>
      )}
      <div className="muted small ov-esc">{inline ? "Move the mouse away to close" : "Esc or click away to close"}</div>
    </div>
  );
}

// ---- everything on screen, priced: Ritual favours, rune and other reward windows, vendors ----
function RitualPopup({ lines, error, refresh }: { lines: string[]; error?: string; refresh?: number }) {
  const { data, loading } = useAllPrices(true, refresh);
  const ov = data[0];
  const found = useMemo(() => (data.length ? priceScreenText(lines, data) : []), [lines, data]);
  const best = Math.max(0, ...found.map((f) => f.item.value * f.qty));
  return (
    <div className="ov-price" style={{ width: 340 }}>
      <div className="ov-price-name rt-head">On screen{found.length > 0 && ov && <span className="muted small">worth <Price value={found.reduce((a, f) => a + f.item.value * f.qty, 0)} primary={ov.primary} rates={ov.rates} /> in all</span>}<button className="st-ghost" onClick={() => desktop?.hidePrice()} title="Close">✕</button></div>
      {loading && <div className="muted">Loading prices…</div>}
      {error && <div className="down">{error}</div>}
      {!loading && !found.length && <div className="muted">No priced items found on screen. Open the window first: Ritual favours, a reward choice, a vendor or a stash tab.</div>}
      {ov && found.length > 0 && (
        <ul className="rt-list">
          {[...found].sort((a, b) => b.item.value * b.qty - a.item.value * a.qty).map((f) => (
            <li key={f.name} className={f.item.value * f.qty >= best * 0.5 ? "top" : ""}>
              {f.item.icon && <img src={`/api/icon?u=${encodeURIComponent(f.item.icon)}`} alt="" />}
              <span className="nm">{f.name}{f.qty > 1 && <small className="muted"> ×{f.qty}</small>}</span>
              <span className="num" title={f.qty > 1 ? "Price for all of them" : undefined}><Price value={f.item.value * f.qty} primary={ov.primary} rates={ov.rates} /></span>
            </li>
          ))}
        </ul>
      )}
      <div className="muted small ov-esc">Uniques show their usual price. Press the key again to close.</div>
    </div>
  );
}

/** The small price window: never takes focus, so the game keeps its hotkeys. */
function PriceTip() {
  const [req, setReq] = useState<{ view: string; text?: string; lines?: string[]; error?: string; n: number }>();
  const [refresh, setRefresh] = useState(0);
  const last = useRef(Date.now());
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    document.documentElement.classList.add("overlay-mode");
    return desktop?.onPrice((r) => {
      // prices older than 10 minutes are fetched again
      if (Date.now() - last.current > 10 * 60 * 1000) { last.current = Date.now(); setRefresh((x) => x + 1); }
      setReq((old) => ({ ...r, n: (old?.n ?? 0) + 1 }));
    });
  }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => desktop?.resizePrice(el.offsetHeight + 8));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="tip-root" ref={box}>
      {req?.view === "price" && <PricePopup key={req.n} text={req.text ?? ""} inline refresh={refresh} />}
      {req?.view === "ritual" && <RitualPopup key={req.n} lines={req.lines ?? []} error={req.error} refresh={refresh} />}
      {req?.view === "compare" && <CompareTip key={req.n} text={req.text ?? ""} />}
    </div>
  );
}

/** Ctrl+Shift+C: what the hovered item changes against the active build. */
function CompareTip({ text }: { text: string }) {
  const { current } = useBuilds();
  const bases = useBases();
  return (
    <div className="tip-swap">
      <button className="tip-close linkish" onClick={() => desktop?.hidePrice()} title="Close">✕</button>
      {!current ? (
        <div className="muted">Import a Path of Building build first: open the launcher, then Build planner.</div>
      ) : !text ? (
        <div className="muted">Nothing was copied. Point at an item in game and press the key again.</div>
      ) : (
        <>
          <div className="muted small">Against {current.name}</div>
          {bases ? <SwapView build={current.build} text={text} bases={bases} compact /> : <div className="muted">Loading…</div>}
        </>
      )}
    </div>
  );
}

// ---- settings ----
function toAccelerator(e: React.KeyboardEvent): string | undefined {
  const k = e.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(k)) return undefined;
  const parts = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift"].filter(Boolean) as string[];
  const key = k === " " ? "Space" : k.length === 1 ? k.toUpperCase() : k;
  return [...parts, key].join("+");
}

function SettingsView() {
  const [s, save] = useDesktopSettings();
  const [recording, setRecording] = useState<keyof Hotkeys>();
  const [update, setUpdate] = useUpdate();
  const [checking, setChecking] = useState(false);
  if (!desktop) return <div className="ov-panel-body pad">Settings are available in the desktop app.</div>;
  if (!s) return <div className="ov-panel-body pad muted">Loading…</div>;
  const rows: [keyof Hotkeys, string][] = [
    ["launcher", "Open the launcher"], ["priceCheck", "Price check the hovered item"], ["economy", "Economy"],
    ["invest", "Invest"], ["regex", "Regex"], ["lootFilter", "Loot filter"], ["campaign", "Small in-game campaign guide"], ["layoutSnap", "Save the map for this zone (campaign layouts)"], ["atlasCapture", "Add a screenshot of the atlas (hover a node to read its name too)"],
    ["ritual", "Price everything on screen (Ritual favours, rewards, vendors)"], ["compareItem", "Compare the hovered item with your build"],
  ];
  return (
    <div className="ov-settings">
      <h3>Hotkeys</h3>
      <p className="muted small">Click a hotkey, then press the new combination. Esc cancels, Backspace clears.</p>
      {rows.map(([k, label]) => (
        <div key={k} className="ov-hk">
          <span>{label}</span>
          <button
            className={recording === k ? "recording" : ""}
            onClick={() => setRecording(k)}
            onKeyDown={(e) => {
              if (recording !== k) return;
              e.preventDefault();
              e.stopPropagation();
              if (e.key === "Escape") return setRecording(undefined);
              if (e.key === "Backspace") { save({ ...s, hotkeys: { ...s.hotkeys, [k]: "" } }); return setRecording(undefined); }
              const a = toAccelerator(e);
              if (a) { save({ ...s, hotkeys: { ...s.hotkeys, [k]: a } }); setRecording(undefined); }
            }}
          >
            {recording === k ? "Press keys…" : pretty(s.hotkeys[k] as string) || "none"}
          </button>
        </div>
      ))}
      <label className="check"><input type="checkbox" checked={s.hotkeys.regexSlots} onChange={(e) => save({ ...s, hotkeys: { ...s.hotkeys, regexSlots: e.target.checked } })} /> Shift + 1…8 paste saved regex searches</label>
      <div className="muted small">Only the launcher works everywhere. The other hotkeys are active only while Path of Exile 2 is in front, so they never get in the way of typing in other apps.</div>
      <h3>Behaviour</h3>
      <label className="check"><input type="checkbox" checked={s.watchClipboard} onChange={(e) => save({ ...s, watchClipboard: e.target.checked })} /> Price any item I copy with Ctrl + C</label>
      <h3>Trade site</h3>
      <label className="ov-field">
        <span>Extra contact (optional)</span>
        <input defaultValue={s.contact ?? ""} placeholder="Leave empty to send only the project page" onBlur={(e) => e.target.value !== (s.contact ?? "") && save({ ...s, contact: e.target.value.trim() })} />
      </label>
      <div className="muted small">Requests to pathofexile.com (price checks of rares and uniques, and reading your listed items) name this app and link to its project page, as GGG asks of every tool. Anything typed here is added to that. It isn't sent anywhere else.</div>
      <h3>About</h3>
      {DISCLAIMER.map((t) => <p key={t} className="muted small">{t}</p>)}
      <h3>Updates</h3>
      <label className="check"><input type="checkbox" checked={s.autoUpdate !== false} onChange={(e) => save({ ...s, autoUpdate: e.target.checked })} /> Download new versions automatically and install them when I restart</label>
      <div className="toolbar">
        <span className="muted">Version {update?.version ?? "?"}</span>
        <button disabled={checking} onClick={async () => { setChecking(true); setUpdate(await desktop!.checkUpdate()); setChecking(false); }}>{checking ? "Checking…" : "Check now"}</button>
        {update?.ready && <button className="primary" onClick={() => desktop!.installUpdate()}>Restart to update to {update.ready}</button>}
      </div>
      {update?.status && <div className="muted small">{update.status}</div>}
    </div>
  );
}

function Welcome({ hotkeys, open }: { hotkeys?: Hotkeys; open: (v: View) => void }) {
  return (
    <div className="ov-welcome" onClick={(e) => e.stopPropagation()}>
      <h2>POE Navigator is running</h2>
      <p>It lives in the system tray and wakes up with hotkeys while you play:</p>
      <ul>
        <li><kbd>{pretty(hotkeys?.launcher)}</kbd> opens the launcher with every tool</li>
        <li><kbd>{pretty(hotkeys?.priceCheck)}</kbd> prices the item under your cursor</li>
        <li><kbd>{pretty(hotkeys?.ritual)}</kbd> prices everything on screen: Ritual favours, reward choices, vendors</li>
        <li><kbd>{pretty(hotkeys?.compareItem)}</kbd> shows what the item under your cursor changes in your build</li>
        <li><kbd>Shift + 1…8</kbd> pastes your saved regex searches</li>
      </ul>
      <p className="muted small">Run Path of Exile 2 in windowed fullscreen so overlays can show on top of it.</p>
      <button onClick={() => open("launcher")}>Open the launcher</button>
    </div>
  );
}

export function Overlay() {
  const params = new URLSearchParams(location.search);
  if (params.get("hud") === "campaign") return <CampaignPage mini />;
  if (params.get("hud") === "price") return <PriceTip />;
  return <OverlayMain params={params} />;
}

function OverlayMain({ params }: { params: URLSearchParams }) {
  const [view, setView] = useState<View | undefined>(desktop ? undefined : ((params.get("view") as View) ?? "launcher"));
  const [text, setText] = useState(params.get("text") ?? "");
  const [cursor, setCursor] = useState<{ x: number; y: number }>();
  const [settings] = useDesktopSettings();
  const { leagues, league, setLeague } = useLeague();

  useEffect(() => {
    document.documentElement.classList.add("overlay-mode");
    if (!desktop) return;
    const off1 = desktop.onShow((r) => { setView(r.view as View); setText(r.text ?? ""); setCursor(r.cursor); });
    const off2 = desktop.onHide(() => setView(undefined));
    // atlas shots taken with the hotkey are stored from here, where the atlas data lives
    const off3 = desktop.onAtlasCaptured(async (c) => {
      const blob = await (await fetch(c.image)).blob();
      await addShot(blob, { lines: c.lines, words: c.words, cursor: c.cursor });
    });
    return () => { off1(); off2(); off3(); };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const [pinned, setPinned] = useState(false);
  const [seeThrough, setSeeThrough] = useState(false);
  const passthrough = useRef(false);
  useEffect(() => {
    // a pinned panel stays put while you play: clicks outside it go to the game
    desktop?.setPinned(pinned);
    if (!pinned || !desktop) return;
    const onMove = (e: MouseEvent) => {
      const outside = !(e.target as Element | null)?.closest?.(".ov-panel");
      if (outside !== passthrough.current) {
        passthrough.current = outside;
        void desktop!.setPassthrough(outside);
      }
    };
    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      passthrough.current = false;
      void desktop!.setPassthrough(false);
    };
  }, [pinned]);
  useEffect(() => { if (!view) { setPinned(false); setSeeThrough(false); } }, [view]);

  const close = () => (desktop ? desktop.hide() : setView("launcher"));
  if (!view) return null;
  const tool = TOOLS.find((t) => t.id === view);
  const docked = view === "loot-filter" || view === "campaign";
  const dim = view !== "price" && !docked;

  return (
    <div className={`ov-root ${dim ? "dim" : ""}`} onClick={() => !pinned && close()}>
      {view === "launcher" && <Launcher open={setView} hotkeys={settings?.hotkeys} />}
      {view === "welcome" && <Welcome hotkeys={settings?.hotkeys} open={setView} />}
      {view === "price" && <PricePopup text={text} cursor={cursor} />}
      {(tool || view === "settings") && (
        <div className={`ov-panel ${docked ? "dock-right" : ""} ${seeThrough ? "see-through" : ""}`} onClick={(e) => e.stopPropagation()}>
          <div className="ov-panel-head">
            <button className="ov-back" onClick={() => setView("launcher")} title="All tools">☰</button>
            <b>{tool?.label ?? "Settings"}</b>
            {docked && (
              <>
                <button className={pinned ? "on" : ""} onClick={() => setPinned(!pinned)} title="Pin: keep this open and let clicks outside it reach the game">📌</button>
                <button className={seeThrough ? "on" : ""} onClick={() => setSeeThrough(!seeThrough)} title="See-through: fade the panel until you point at it">👁</button>
              </>
            )}
            <span className="spacer" />
            {view !== "campaign" && (
              <select value={league} onChange={(e) => setLeague(e.target.value)}>
                {leagues.map((l) => <option key={l.slug} value={l.name}>{l.name}</option>)}
              </select>
            )}
            <button onClick={close} title="Close (Esc)">✕</button>
          </div>
          <div className="ov-panel-body">{tool ? tool.render() : <SettingsView />}</div>
        </div>
      )}
    </div>
  );
}
