import { createContext, useContext, useEffect, useState } from "react";
import type { League, Overview } from "@poe-nav/core";
import { api } from "./api";

export interface LeagueState {
  leagues: League[];
  league: string;
  setLeague: (l: string) => void;
  error?: string;
}

export const LeagueContext = createContext<LeagueState>({ leagues: [], league: "", setLeague: () => {} });
export const useLeague = () => useContext(LeagueContext);

export function useLeagueState(): LeagueState {
  const [leagues, setLeagues] = useState<League[]>([]);
  const [league, setLeagueRaw] = useState(() => localStorage.getItem("league") ?? "");
  const [error, setError] = useState<string>();
  useEffect(() => {
    api.leagues().then(
      (ls) => {
        setLeagues(ls);
        // default to the first indexed softcore league (the current challenge league)
        if (!league || !ls.some((l) => l.name === league)) {
          const def = ls.find((l) => l.indexed && !l.hardcore) ?? ls[0];
          if (def) setLeagueRaw(def.name);
        }
      },
      (e) => setError(String(e.message ?? e)),
    );
  }, []);
  const setLeague = (l: string) => {
    localStorage.setItem("league", l);
    setLeagueRaw(l);
  };
  return { leagues, league, setLeague, error };
}

export function useOverview(category: string) {
  const { league } = useLeague();
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!league || !category) return;
    let live = true;
    setLoading(true);
    setError(undefined);
    api.overview(league, category).then(
      (d) => live && (setData(d), setLoading(false)),
      (e) => live && (setError(String(e.message ?? e)), setLoading(false)),
    );
    return () => {
      live = false;
    };
  }, [league, category]);
  return { data, error, loading };
}

/** Load several categories at once (used by the heatmap and flipping pages). */
export function useOverviews(categories: string[]) {
  const { league } = useLeague();
  const [data, setData] = useState<Overview[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const key = categories.join(",");
  useEffect(() => {
    if (!league || !categories.length) return;
    let live = true;
    setLoading(true);
    setError(undefined);
    Promise.all(categories.map((c) => api.overview(league, c))).then(
      (d) => live && (setData(d), setLoading(false)),
      (e) => live && (setError(String(e.message ?? e)), setLoading(false)),
    );
    return () => {
      live = false;
    };
  }, [league, key]);
  return { data, error, loading };
}

/** All categories for the current league. */
export function useAllPrices(enabled = true, refresh = 0) {
  const { league } = useLeague();
  const [data, setData] = useState<Overview[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!league || !enabled) return;
    let live = true;
    setLoading(true);
    setError(undefined);
    api.all(league).then(
      (d) => live && (setData(d), setLoading(false)),
      (e) => live && (setError(String(e.message ?? e)), setLoading(false)),
    );
    return () => {
      live = false;
    };
  }, [league, enabled, refresh]);
  return { data, error, loading };
}
