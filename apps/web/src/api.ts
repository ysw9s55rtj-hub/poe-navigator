import type { CategoryDef, League, Overview, TradeStatsFile } from "@poe-nav/core";

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Request failed (${res.status})`);
  }
  return res.json();
}

export const api = {
  leagues: () => get<League[]>("/api/leagues"),
  categories: () => get<CategoryDef[]>("/api/categories"),
  all: (league: string) => get<Overview[]>(`/api/economy/${encodeURIComponent(league)}`),
  tradeStats: () => get<TradeStatsFile>("/api/trade-stats"),
  overview: (league: string, category: string) =>
    get<Overview>(`/api/economy/${encodeURIComponent(league)}/${encodeURIComponent(category)}`),
};
