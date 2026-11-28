// Reads a stash tab off a screenshot: finds the filled slots, recognises each item by its picture
// and reads the stack counts, then lets you check the list before adding it to your stash value.
// Every fix you make is remembered, so the next scan of the same tab comes out right.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  confidence,
  countFromWords,
  findSlots,
  iconFeature,
  matchSlot,
  readCount,
  slotFeature,
  tierMark,
  withTier,
  type DigitTemplates,
  type Guess,
  type IconRef,
  type Overview,
  type RgbaImage,
  type Slot,
  type StashEntry,
} from "@poe-nav/core";
import { desktop } from "../desktop";

// ---- reference pictures ----

const featureCache = new Map<string, Promise<Float32Array | undefined>>();

async function loadRgba(src: string): Promise<RgbaImage> {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, c.width, c.height);
}

function iconFeatureFor(url: string): Promise<Float32Array | undefined> {
  let p = featureCache.get(url);
  if (!p) {
    p = loadRgba(`/api/icon?u=${encodeURIComponent(url)}`).then(iconFeature, () => undefined);
    featureCache.set(url, p);
  }
  return p;
}

async function buildRefs(overviews: Overview[], onProgress: (done: number, total: number) => void): Promise<IconRef[]> {
  const items = overviews.filter((o) => !o.category.startsWith("Unique")).flatMap((o) => o.items).filter((i) => i.icon);
  const seen = new Set<string>();
  const todo = items.filter((i) => !seen.has(i.name) && seen.add(i.name));
  const out: IconRef[] = [];
  let done = 0;
  const queue = [...todo];
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      for (let it = queue.shift(); it; it = queue.shift()) {
        const f = await iconFeatureFor(it.icon!);
        if (f) out.push({ name: it.name, feature: f });
        onProgress(++done, todo.length);
      }
    }),
  );
  return out;
}

// pictures the user confirmed, kept small: 32x32 RGB as bytes, base64
const LEARNED = "stash:learned";
function loadLearned(): IconRef[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LEARNED) ?? "[]") as { name: string; f: string }[];
    return raw.map((r) => ({ name: r.name, learned: true, feature: Float32Array.from(atob(r.f), (ch) => ch.charCodeAt(0)) }));
  } catch {
    return [];
  }
}
function learn(items: { name: string; feature: Float32Array }[]) {
  const raw = JSON.parse(localStorage.getItem(LEARNED) ?? "[]") as { name: string; f: string }[];
  for (const it of items) {
    const bytes = String.fromCharCode(...Array.from(it.feature, (v) => Math.max(0, Math.min(255, Math.round(v)))));
    raw.push({ name: it.name, f: btoa(bytes) });
  }
  localStorage.setItem(LEARNED, JSON.stringify(raw.slice(-600)));
}

let digitsPromise: Promise<DigitTemplates> | undefined;
const loadDigits = () => (digitsPromise ??= fetch("/data/stash-digits.json").then((r) => r.json()));

// ---- the scan ----

interface Row {
  slot: Slot;
  thumb: string;
  feature: Float32Array;
  guesses: Guess[];
  conf: ReturnType<typeof confidence>;
  name: string;
  count: number;
  countRead: boolean;
  include: boolean;
}

function thumbOf(canvas: HTMLCanvasElement, s: Slot): string {
  const c = document.createElement("canvas");
  c.width = c.height = 48;
  c.getContext("2d")!.drawImage(canvas, s.x, s.y, s.size, s.size, 0, 0, 48, 48);
  return c.toDataURL();
}

async function analyse(src: string, refs: IconRef[], words?: { text: string; x: number; y: number; w: number; h: number }[]): Promise<Row[]> {
  const img = await loadRgba(src);
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")!.putImageData(img as ImageData, 0, 0);
  const digits = await loadDigits();
  const all = [...loadLearned(), ...refs];
  const names = new Set(refs.map((r) => r.name));
  return findSlots(img).map((slot) => {
    const feature = slotFeature(img, slot);
    // tiers share one picture: read the II / III mark and swap to that tier's name
    const tier = tierMark(img, slot);
    const seen = new Set<string>();
    const guesses = matchSlot(feature, all, 8)
      .map((g) => ({ ...g, name: withTier(g.name, tier, names) }))
      .filter((g) => !seen.has(g.name) && seen.add(g.name))
      .slice(0, 6);
    const fromWords = words ? countFromWords(words, slot) : undefined;
    const read = fromWords ?? readCount(img, slot, digits);
    const conf = confidence(guesses);
    return {
      slot,
      thumb: thumbOf(canvas, slot),
      feature,
      guesses,
      conf,
      name: guesses[0]?.name ?? "",
      count: read ?? 1,
      countRead: read !== undefined,
      include: conf !== "unsure",
    };
  });
}

export function StashScan({ overviews, names, onAdd }: { overviews: Overview[]; names: string[]; onAdd: (tab: string, entries: StashEntry[]) => void }) {
  const [refs, setRefs] = useState<IconRef[]>();
  const [progress, setProgress] = useState<string>();
  const [rows, setRows] = useState<Row[]>();
  const [shot, setShot] = useState<string>();
  const [tab, setTab] = useState("");
  const [error, setError] = useState<string>();
  const fileRef = useRef<HTMLInputElement>(null);
  const known = useMemo(() => new Set(names), [names]);

  const ensureRefs = async () => {
    if (refs) return refs;
    const r = await buildRefs(overviews, (d, t) => setProgress(`Loading item pictures ${d}/${t}…`));
    setRefs(r);
    return r;
  };

  const run = async (src: string, words?: Parameters<typeof analyse>[2]) => {
    setError(undefined);
    setRows(undefined);
    setShot(src);
    try {
      const r = await ensureRefs();
      setProgress("Reading the tab…");
      const got = await analyse(src, r, words);
      setRows(got);
      if (!got.length) setError("No filled stash slots found. Open a stash tab (currency, fragments, essences…) so it's fully on screen, then try again.");
    } catch (e) {
      setError(String(e instanceof Error ? e.message : e));
    } finally {
      setProgress(undefined);
    }
  };

  const fromFile = (f?: File | null) => f && run(URL.createObjectURL(f));
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/"));
      if (f) { e.preventDefault(); void fromFile(f); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const scanScreen = async () => {
    setError(undefined);
    setProgress("Taking a screenshot…");
    const r = await desktop!.scanStash();
    if (!r.image) { setProgress(undefined); setError(r.error ?? "Couldn't take a screenshot."); return; }
    await run(r.image, r.words);
  };

  const set = (i: number, p: Partial<Row>) => setRows((rs) => rs!.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const chosen = rows?.filter((r) => r.include && r.name) ?? [];

  const add = () => {
    if (!rows) return;
    const tabName = tab.trim() || `Scanned tab`;
    const now = Date.now();
    const entries: StashEntry[] = chosen.map((r, k) => ({
      id: `screen-${now.toString(36)}-${k}`,
      source: "screen",
      name: r.name,
      rarity: "Currency",
      stackSize: Math.max(1, r.count),
      tab: tabName,
      addedAt: now,
    }));
    // remember the pictures the user corrected, so the same item is recognised next time
    learn(chosen.filter((r) => r.name !== r.guesses[0]?.name && known.has(r.name)).map((r) => ({ name: r.name, feature: r.feature })));
    onAdd(tabName, entries);
    setRows(undefined);
    setShot(undefined);
  };

  const toCheck = rows?.filter((r) => r.conf !== "sure" || !r.countRead).length ?? 0;
  return (
    <div className="st-pane">
      {!rows?.length && (
        <div
          className={`ss-drop ${progress ? "busy" : ""}`}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); void fromFile(e.dataTransfer.files?.[0]); }}
        >
          {progress ? <span className="ss-spin">{progress}</span> : (
            <>
              <div className="st-inline">
                {desktop && <button className="primary" onClick={scanScreen}>Scan open tab</button>}
                <button className={desktop ? "" : "primary"} onClick={() => fileRef.current?.click()}>{desktop ? "Screenshot…" : "Choose screenshot"}</button>
              </div>
              <span className="muted small">{desktop ? "Open a currency, fragment or other special tab in game first." : "Or drop / paste one here (Ctrl+V)."}</span>
            </>
          )}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = ""; }} />
      {error && <div className="st-warn">{error}</div>}
      {rows && rows.length > 0 && (
        <>
          <div className="st-inline">
            <input placeholder="Tab name" value={tab} onChange={(e) => setTab(e.target.value)} />
            <button className="primary" disabled={!chosen.length} onClick={add}>Add {chosen.length}</button>
            <button className="st-ghost" onClick={() => { setRows(undefined); setShot(undefined); }} title="Discard this scan">✕</button>
          </div>
          <div className="ss-summary">
            <span><i className="dot sure" />{rows.length - toCheck} look right</span>
            {toCheck > 0 && <span><i className="dot unsure" />{toCheck} to check</span>}
            {shot && <a className="muted" href={shot} target="_blank" rel="noreferrer">screenshot</a>}
          </div>
          <datalist id="ss-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
          <div className="ss-review">
            {rows.map((r, i) => (
              <div key={i} className={`ss-row ${r.conf} ${r.include ? "" : "off"}`}>
                <input type="checkbox" checked={r.include} onChange={(e) => set(i, { include: e.target.checked })} />
                <img src={r.thumb} alt="" />
                <div className="ss-main">
                  <input list="ss-names" className={known.has(r.name) ? "" : "unknown"} value={r.name} onChange={(e) => set(i, { name: e.target.value, include: true })} />
                  {r.conf !== "sure" && (
                    <div className="ss-alts">
                      {r.guesses.filter((g) => g.name !== r.name).slice(0, 2).map((g) => (
                        <button key={g.name} onClick={() => set(i, { name: g.name, include: true })}>{g.name}</button>
                      ))}
                    </div>
                  )}
                </div>
                <input type="number" min={1} className={r.countRead ? "" : "unread"} title={r.countRead ? "Read from the slot" : "Couldn't read the number: check it"} value={r.count} onChange={(e) => set(i, { count: Math.max(1, Number(e.target.value) || 1), countRead: true })} />
              </div>
            ))}
          </div>
          <div className="muted small">Fixed names are remembered. Re-scanning a tab name replaces it.</div>
        </>
      )}
    </div>
  );
}
