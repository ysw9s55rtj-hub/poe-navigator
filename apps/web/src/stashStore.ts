// What you've told the app you own, per league, kept in localStorage and shared between the
// web page, the overlay and the price popup (which can add the item you just checked).

import { useCallback, useEffect, useState } from "react";
import { addEntry, addSnapshot, entryFromParsed, parseItemText, type StashEntry, type StashSnapshot } from "@poe-nav/core";

const key = (league: string) => `stash:entries:${league}`;
const HISTORY = "stash:history";

export function loadEntries(league: string): StashEntry[] {
  try {
    return JSON.parse(localStorage.getItem(key(league)) ?? "[]");
  } catch {
    return [];
  }
}

function save(league: string, list: StashEntry[]) {
  localStorage.setItem(key(league), JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("stash-changed", { detail: league }));
}

/** Add a copied item (Ctrl+C text). Returns the item's name, or undefined if it isn't an item. */
export function addCopiedText(league: string, text: string): string | undefined {
  const p = parseItemText(text);
  if (!p) return undefined;
  save(league, addEntry(loadEntries(league), entryFromParsed(p)));
  return p.name;
}

export function useStashEntries(league: string) {
  const [list, setList] = useState<StashEntry[]>(() => loadEntries(league));
  useEffect(() => {
    setList(loadEntries(league));
    const reload = () => setList(loadEntries(league));
    const onStorage = (e: StorageEvent) => e.key === key(league) && reload();
    window.addEventListener("stash-changed", reload);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("stash-changed", reload);
      window.removeEventListener("storage", onStorage);
    };
  }, [league]);
  const update = useCallback((f: (l: StashEntry[]) => StashEntry[]) => save(league, f(loadEntries(league))), [league]);
  return [list, update] as const;
}

export function loadHistory(): StashSnapshot[] {
  try {
    return JSON.parse(localStorage.getItem(HISTORY) ?? "[]");
  } catch {
    return [];
  }
}

export function recordSnapshot(s: StashSnapshot): StashSnapshot[] {
  const next = addSnapshot(loadHistory(), s);
  localStorage.setItem(HISTORY, JSON.stringify(next));
  return next;
}
