// Imported builds, kept in localStorage so the web page, the overlay and the Ctrl+Shift+C popup
// all see the same list and the same active build. Also loads the item base table once.

import { useCallback, useEffect, useState } from "react";
import { buildLabel, importPob, pobLinkRawUrl, type BaseTable, type PobBuild } from "@poe-nav/core";

export interface SavedBuild {
  id: string;
  name: string;
  /** the code it came from, so it can be re-imported or copied back to PoB */
  code: string;
  /** link it came from, if any */
  source?: string;
  importedAt: number;
  build: PobBuild;
}

const LIST = "build:list";
const ACTIVE = "build:active";

export function loadBuilds(): SavedBuild[] {
  try {
    return JSON.parse(localStorage.getItem(LIST) ?? "[]");
  } catch {
    return [];
  }
}

export const activeBuildId = () => localStorage.getItem(ACTIVE) ?? undefined;

export function activeBuild(): SavedBuild | undefined {
  const list = loadBuilds();
  const id = activeBuildId();
  return list.find((b) => b.id === id) ?? list[0];
}

function save(list: SavedBuild[], active?: string) {
  localStorage.setItem(LIST, JSON.stringify(list));
  if (active !== undefined) localStorage.setItem(ACTIVE, active);
  window.dispatchEvent(new CustomEvent("builds-changed"));
}

/** Import a PoB code, pasted XML, or a pobb.in / pastebin link; it becomes the active build. */
export async function importBuild(input: string): Promise<SavedBuild> {
  const text = input.trim();
  if (!text) throw new Error("Paste a Path of Building code or link first.");
  let code = text;
  let source: string | undefined;
  if (/^https?:\/\//i.test(text)) {
    if (/poe\.ninja/i.test(text)) throw new Error("For poe.ninja, open the character there and use its Path of Building button to copy the code, then paste the code here.");
    if (!pobLinkRawUrl(text)) throw new Error("Links from pobb.in and pastebin.com work. For other sites, copy the code itself.");
    const r = await fetch(`/api/pob?url=${encodeURIComponent(text)}`);
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
    code = j.code;
    source = text;
  }
  const build = await importPob(code);
  const saved: SavedBuild = { id: Math.random().toString(36).slice(2, 10), name: buildLabel(build), code, source, importedAt: Date.now(), build };
  save([saved, ...loadBuilds()], saved.id);
  return saved;
}

export function useBuilds() {
  const [list, setList] = useState(loadBuilds);
  const [active, setActive] = useState(activeBuildId);
  useEffect(() => {
    const reload = () => (setList(loadBuilds()), setActive(activeBuildId()));
    const onStorage = (e: StorageEvent) => (e.key === LIST || e.key === ACTIVE) && reload();
    window.addEventListener("builds-changed", reload);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("builds-changed", reload);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const current = list.find((b) => b.id === active) ?? list[0];
  return {
    list,
    current,
    select: useCallback((id: string) => save(loadBuilds(), id), []),
    remove: useCallback((id: string) => {
      const rest = loadBuilds().filter((b) => b.id !== id);
      save(rest, activeBuildId() === id ? rest[0]?.id ?? "" : undefined);
    }, []),
    rename: useCallback((id: string, name: string) => save(loadBuilds().map((b) => (b.id === id ? { ...b, name } : b))), []),
  };
}

let basesPromise: Promise<BaseTable> | undefined;
/** The item base table (armour, evasion, energy shield, weapon damage per base). */
export function loadBases(): Promise<BaseTable> {
  basesPromise ??= fetch("/data/bases-poe2.json")
    .then((r) => r.json())
    .then((j) => j.bases as BaseTable)
    .catch((e) => {
      basesPromise = undefined;
      throw e;
    });
  return basesPromise;
}

export function useBases() {
  const [bases, setBases] = useState<BaseTable>();
  useEffect(() => {
    void loadBases().then(setBases, () => setBases({}));
  }, []);
  return bases;
}
