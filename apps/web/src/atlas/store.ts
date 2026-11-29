// Atlas data kept in the browser (IndexedDB, since screenshots are big): the shots, what was
// found on each, how pairs of shots line up, and your notes, bookmarks and icon names. The
// desktop app's overlay and the full page share it, as both load from the same address.

import {
  ATLAS_HUD,
  atlasBounds,
  atlasEntries,
  atlasScale,
  invertMat,
  mergeSightings,
  moveNotes,
  parseAtlasTooltip,
  placeShots,
  shotNodes,
  type Badge,
  type IconExample,
  type MapNode,
  type MaskRect,
  type NodeMark,
  type NodeNote,
  type PairMatch,
  type Placement,
  type ShotSighting,
  type TooltipInfo,
} from "@poe-nav/core";
import type { WorkerRequest } from "./worker";

export interface Detections {
  width: number;
  height: number;
  r: number;
  badges: Badge[];
  marks: NodeMark[];
}

export interface ShotRecord {
  id: string;
  blob: Blob;
  takenAt: number;
  /** extra areas to ignore (a tooltip box), as fractions of the shot */
  mask: MaskRect[];
  /** where the mouse was (desktop capture) and the tooltip read there */
  cursor?: { x: number; y: number };
  tip?: TooltipInfo;
  det?: Detections;
}

const DB = "poenav-atlas";
const CHANGED = "poenav-atlas";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("shots", { keyPath: "id" });
      r.result.createObjectStore("kv");
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(store: "shots" | "kv", mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => { db.close(); resolve(req ? req.result : (undefined as T)); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}

export const listShots = async () => ((await tx<ShotRecord[]>("shots", "readonly", (s) => s.getAll())) ?? []).sort((a, b) => a.takenAt - b.takenAt);
const putShot = (r: ShotRecord) => tx("shots", "readwrite", (s) => void s.put(r));
export const getKv = async <T,>(key: string, fallback: T): Promise<T> => (await tx<T | undefined>("kv", "readonly", (s) => s.get(key))) ?? fallback;
export const setKv = (key: string, value: unknown) => tx("kv", "readwrite", (s) => void s.put(value, key));

/** Tell other windows (overlay ↔ page) that the atlas changed. */
export function announce() {
  try {
    const c = new BroadcastChannel(CHANGED);
    c.postMessage("changed");
    c.close();
  } catch {
    /* old browser */
  }
}

export function onAtlasChanged(cb: () => void): () => void {
  const c = new BroadcastChannel(CHANGED);
  c.onmessage = () => cb();
  return () => c.close();
}

// ---- worker ----

let worker: Worker | undefined;
let seq = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function call<T>(req: WorkerRequest): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ n: number; ok?: unknown; error?: string }>) => {
      const w = waiting.get(e.data.n);
      waiting.delete(e.data.n);
      if (e.data.error !== undefined) w?.reject(new Error(e.data.error));
      else w?.resolve(e.data.ok);
    };
  }
  const n = ++seq;
  return new Promise<T>((resolve, reject) => {
    waiting.set(n, { resolve: resolve as (v: unknown) => void, reject });
    worker!.postMessage({ n, req });
  });
}

// ---- adding and removing shots ----

export interface OcrWord { text: string; x: number; y: number; w: number; h: number; line?: number }

/**
 * Adds a screenshot. From the desktop app it comes with the text Windows read on screen and the
 * mouse position, so a node tooltip names the node under the mouse (and the tooltip box is
 * left out of the map).
 */
export async function addShot(blob: Blob, extra: { lines?: string[]; words?: OcrWord[]; cursor?: { x: number; y: number }; takenAt?: number } = {}): Promise<ShotRecord> {
  const bmp = await createImageBitmap(blob);
  const W = bmp.width, H = bmp.height;
  bmp.close();
  const mask: MaskRect[] = [];
  let tip: TooltipInfo | undefined;
  if (extra.lines?.length) {
    tip = parseAtlasTooltip(extra.lines);
    if (tip && extra.words?.length) {
      // the tooltip box: words on the lines from the name down to the tier
      const first = extra.lines.findIndex((l) => /^\s*biome\b/i.test(l)) - 1;
      const last = first + 2 + tip.details.length + (tip.tier ? 1 : 0);
      const ws = extra.words.filter((w) => w.line !== undefined && w.line >= first && w.line <= last);
      if (ws.length) {
        const pad = H * 0.03;
        const x0 = Math.min(...ws.map((w) => w.x)) - pad * 3, x1 = Math.max(...ws.map((w) => w.x + w.w)) + pad * 3;
        const y0 = Math.min(...ws.map((w) => w.y)) - pad, y1 = Math.max(...ws.map((w) => w.y + w.h)) + pad * 2;
        mask.push({ x0: Math.max(0, x0 / W), y0: Math.max(0, y0 / H), x1: Math.min(1, x1 / W), y1: Math.min(1, y1 / H) });
      }
    }
  }
  const rec: ShotRecord = { id: crypto.randomUUID(), blob, takenAt: extra.takenAt ?? Date.now(), mask, cursor: extra.cursor, tip };
  await putShot(rec);
  announce();
  return rec;
}

export async function deleteShot(id: string, places?: Map<string, Placement | undefined>) {
  const shots = await listShots();
  // notes are measured from the oldest shot; if that one goes, re-measure them from the next
  if (shots[0]?.id === id && places) {
    const next = shots.slice(1).find((s) => places.get(s.id));
    const h = next && places.get(next.id)?.h;
    if (h) await setKv("notes", moveNotes(await getKv<NodeNote[]>("notes", []), invertMat(h)));
  }
  await tx("shots", "readwrite", (s) => void s.delete(id));
  const pairs = await getKv<Record<string, PairMatch | null>>("pairs", {});
  for (const k of Object.keys(pairs)) if (k.includes(id)) delete pairs[k];
  await setKv("pairs", pairs);
  await setKv("image", undefined);
  void call({ op: "forget", id });
  announce();
}

export async function clearAtlas() {
  for (const s of await listShots()) await tx("shots", "readwrite", (st) => void st.delete(s.id));
  await setKv("pairs", {});
  await setKv("image", undefined);
  announce();
}

// ---- building the map ----

export interface AtlasBuild {
  shots: ShotRecord[];
  places: Map<string, Placement | undefined>;
  nodes: MapNode[];
  bounds: { x: number; y: number; width: number; height: number };
  scale: number;
  image?: Blob;
}

/**
 * Brings everything up to date: finds icons and nodes on new shots, lines up new pairs, places
 * the shots and paints the map (cached until the shots or their placement change).
 */
export async function buildAtlas(examples: IconExample[], progress: (msg: string) => void, paint = true): Promise<AtlasBuild> {
  const shots = await listShots();
  for (const [i, s] of shots.entries()) {
    if (s.det) continue;
    progress(`Finding nodes and icons on shot ${i + 1} of ${shots.length}…`);
    s.det = await call<Detections>({ op: "detect", id: s.id, blob: s.blob, mask: s.mask });
    await putShot(s);
  }
  const pairs = await getKv<Record<string, PairMatch | null>>("pairs", {});
  const todo: [ShotRecord, ShotRecord][] = [];
  for (let a = 0; a < shots.length; a++) for (let b = a + 1; b < shots.length; b++) if (!(`${shots[a].id}|${shots[b].id}` in pairs)) todo.push([shots[a], shots[b]]);
  for (const [k, [a, b]] of todo.entries()) {
    progress(`Lining up shots (${k + 1} of ${todo.length})…`);
    pairs[`${a.id}|${b.id}`] = await call<PairMatch | null>({ op: "match", a: { id: a.id, blob: a.blob, mask: a.mask }, b: { id: b.id, blob: b.blob, mask: b.mask } });
  }
  if (todo.length) await setKv("pairs", pairs);
  const idx = new Map(shots.map((s, i) => [s.id, i]));
  const list: { a: number; b: number; m: PairMatch }[] = [];
  for (const [k, m] of Object.entries(pairs)) {
    const [a, b] = k.split("|").map((id) => idx.get(id));
    if (m && a !== undefined && b !== undefined) list.push({ a, b, m });
  }
  const placed = placeShots(shots.length, list, 0);
  const places = new Map(shots.map((s, i) => [s.id, placed[i]]));
  const sightings: ShotSighting[] = shots.map((s, i) => {
    const det = s.det!;
    const nodes = shotNodes(det.badges, det.marks, det.r, examples);
    return {
      shot: s.id,
      takenAt: s.takenAt,
      h: placed[i]?.h,
      r: det.r,
      nodes,
      hovered: s.tip && s.cursor ? { ...s.cursor, tip: s.tip } : undefined,
    };
  });
  const nodes = mergeSightings(sightings);
  const sizes = shots.map((s) => ({ width: s.det!.width, height: s.det!.height }));
  const bounds = atlasBounds(sizes, placed);
  const scale = atlasScale(bounds, 8192, 30e6);
  let image: Blob | undefined;
  if (paint && bounds.width) {
    const sig = JSON.stringify(placed.map((p, i) => (p ? [shots[i].id, p.h.map((v) => +v.toFixed(5))] : 0)));
    const cached = await getKv<{ sig: string; blob: Blob } | undefined>("image", undefined);
    if (cached?.sig === sig) image = cached.blob;
    else {
      progress("Painting the map…");
      image = await call<Blob>({
        op: "compose",
        shots: shots.flatMap((s, i) => (placed[i] ? [{ blob: s.blob, h: placed[i]!.h, mask: s.mask }] : [])),
        bounds,
        scale,
      });
      await setKv("image", { sig, blob: image });
    }
  }
  progress("");
  return { shots, places, nodes, bounds, scale, image };
}

export { atlasEntries, ATLAS_HUD };
