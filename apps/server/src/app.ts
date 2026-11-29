// API routes: proxies and caches poe.ninja (which doesn't send CORS headers, so browsers
// can't call it directly) and serves the built web app in production.
import { Hono } from "hono";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import {
  type CategoryDef,
  CATEGORIES,
  LEAGUES_URL,
  categoryById,
  ninjaUrl,
  normalizeExchange,
  normalizeLeagues,
  normalizeStash,
  divineRates,
  ninjaDetailsUrl,
  toDivineSeries,
  type PricePoint,
  tradeUserAgent,
  pobLinkRawUrl,
} from "@poe-nav/core";

const USER_AGENT = process.env.POE_NAV_USER_AGENT ?? "poe-navigator/0.1";
// the desktop app sets its own version here before starting the server
const SERVER_VERSION = () => process.env.POE_NAV_VERSION ?? "dev";
const TTL_MS = Number(process.env.CACHE_TTL_MS ?? 10 * 60 * 1000);

type Entry = { at: number; value: unknown; pending?: Promise<unknown>; ttl?: number };
const cache = new Map<string, Entry>();

/** Fetch with a TTL cache; concurrent callers share one request; serves stale data if upstream fails. */
async function cached<T>(key: string, load: () => Promise<T>, ttl = TTL_MS): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  if (hit?.pending) return hit.pending as Promise<T>;
  const pending = load()
    .then((value) => {
      cache.set(key, { at: Date.now(), value });
      return value;
    })
    .catch((err) => {
      if (hit) {
        cache.set(key, { ...hit, pending: undefined });
        return hit.value as T;
      }
      cache.delete(key);
      throw err;
    });
  cache.set(key, { at: hit?.at ?? 0, value: hit?.value, pending });
  return pending;
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
  if (!res.ok) throw new Error(`upstream ${res.status} for ${url}`);
  return res.json();
}

export const app = new Hono();

app.get("/api/health", (c) => c.json({ ok: true }));

app.get("/api/leagues", async (c) => {
  try {
    const leagues = await cached("leagues", async () => normalizeLeagues(await getJson(LEAGUES_URL)));
    c.header("Cache-Control", "public, max-age=300");
    return c.json(leagues);
  } catch (e) {
    return c.json({ error: String(e) }, 502);
  }
});

// item pictures from GGG's CDN, served same-origin so the stash reader can read their pixels
const icons = new Map<string, { at: number; body: ArrayBuffer; type: string }>();
app.get("/api/icon", async (c) => {
  const u = c.req.query("u") ?? "";
  let url: URL;
  try {
    url = new URL(u);
  } catch {
    return c.json({ error: "bad url" }, 400);
  }
  if (url.protocol !== "https:" || url.hostname !== "web.poecdn.com") return c.json({ error: "only web.poecdn.com pictures" }, 400);
  let hit = icons.get(url.href);
  if (!hit) {
    const res = await fetch(url.href, { headers: { "User-Agent": USER_AGENT } });
    if (!res.ok) return c.json({ error: `upstream ${res.status}` }, 502);
    hit = { at: Date.now(), body: await res.arrayBuffer(), type: res.headers.get("content-type") ?? "image/png" };
    if (icons.size > 2000) icons.clear();
    icons.set(url.href, hit);
  }
  return c.body(hit.body, 200, { "Content-Type": hit.type, "Cache-Control": "public, max-age=604800" });
});

// The trade site's stat list, so a price check can open a search with the item's mods ticked.
// One small public file, fetched at most once a day. If the site refuses, searches go without mods.
let tradeStats: { at: number; body: unknown } | undefined;
app.get("/api/trade-stats", async (c) => {
  if (!tradeStats || Date.now() - tradeStats.at > 24 * 60 * 60 * 1000) {
    try {
      const res = await fetch("https://www.pathofexile.com/api/trade2/data/stats", { headers: { "User-Agent": tradeUserAgent(SERVER_VERSION()), Accept: "application/json" } });
      if (!res.ok) throw new Error(`trade site answered ${res.status}`);
      tradeStats = { at: Date.now(), body: await res.json() };
    } catch (e) {
      if (!tradeStats) return c.json({ error: String(e) }, 502);
    }
  }
  c.header("Cache-Control", "public, max-age=3600");
  return c.json(tradeStats.body);
});

// A shared Path of Building code from a paste site (pobb.in, pastebin). Only those hosts, so this
// can't be used to fetch anything else. poe.ninja's build endpoints are internal and not read here.
app.get("/api/pob", async (c) => {
  const raw = pobLinkRawUrl(c.req.query("url") ?? "");
  if (!raw) return c.json({ error: "Paste a pobb.in or pastebin.com link, or the code itself." }, 400);
  try {
    const code = await cached(`pob:${raw}`, async () => {
      const res = await fetch(raw, { headers: { "User-Agent": tradeUserAgent(SERVER_VERSION()), Accept: "text/plain" } });
      if (!res.ok) throw new Error(`the site answered ${res.status}`);
      const text = (await res.text()).trim();
      if (text.length > 2_000_000 || !/^[\w=-]+$/.test(text)) throw new Error("that page didn't hold a Path of Building code");
      return text;
    }, 60 * 60 * 1000);
    return c.json({ code });
  } catch (e) {
    return c.json({ error: `Couldn't read that link: ${e instanceof Error ? e.message : String(e)}` }, 502);
  }
});

app.get("/api/categories", (c) => c.json(CATEGORIES));

function overview(league: string, cat: CategoryDef) {
  return cached(`ov:${league}:${cat.id}`, async () => {
    const raw = await getJson(ninjaUrl(cat, league));
    return cat.source === "exchange" ? normalizeExchange(raw, league, cat.id) : normalizeStash(raw, league, cat.id);
  });
}

app.get("/api/economy/:league/:category", async (c) => {
  const league = c.req.param("league");
  const cat = categoryById(c.req.param("category"));
  if (!cat) return c.json({ error: "unknown category" }, 404);
  try {
    const ov = await overview(league, cat);
    c.header("Cache-Control", "public, max-age=300");
    return c.json(ov);
  } catch (e) {
    return c.json({ error: String(e) }, 502);
  }
});

// Every category for a league, for price checking and loot-filter tiers.
// Categories that fail upstream are skipped rather than failing the whole request.
app.get("/api/economy/:league", async (c) => {
  const league = c.req.param("league");
  const results = await Promise.allSettled(CATEGORIES.map((cat) => overview(league, cat)));
  const ok = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (!ok.length) return c.json({ error: "couldn't load prices from poe.ninja" }, 502);
  c.header("Cache-Control", "public, max-age=300");
  return c.json(ok);
});

// ---- daily price history (exchange items only) ----

const HISTORY_TTL_MS = 60 * 60 * 1000;

/** Run async jobs with a small concurrency limit, to stay polite to poe.ninja. */
async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = { status: "fulfilled", value: await fn(items[i]) };
      } catch (reason) {
        out[i] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function details(league: string, cat: CategoryDef, detailsId: string) {
  return cached(`det:${league}:${cat.id}:${detailsId}`, () => getJson(ninjaDetailsUrl(cat, league, detailsId)), HISTORY_TTL_MS);
}

export interface HistoryEntry {
  id: string;
  name: string;
  icon?: string;
  series: PricePoint[];
}

app.get("/api/history/:league/:category", async (c) => {
  const league = c.req.param("league");
  const cat = categoryById(c.req.param("category"));
  if (!cat || cat.source !== "exchange") return c.json({ error: "price history is only available for exchange categories" }, 404);
  try {
    const result = await cached(`hist:${league}:${cat.id}`, async () => {
      const ov = await overview(league, cat);
      const rates = divineRates(await details(league, categoryById("Currency")!, "divine-orb"));
      const items = ov.items.filter((i) => i.detailsId);
      const settled = await pool(items, 3, async (i) => ({
        id: i.id,
        name: i.name,
        icon: i.icon,
        series: toDivineSeries(await details(league, cat, i.detailsId!), rates, i.id),
      }));
      return settled.flatMap((r) => (r.status === "fulfilled" ? [r.value as HistoryEntry] : []));
    }, HISTORY_TTL_MS);
    c.header("Cache-Control", "public, max-age=900");
    return c.json(result);
  } catch (e) {
    return c.json({ error: String(e) }, 502);
  }
});

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".json": "application/json", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

/** Serve a built single-page app from an absolute directory, falling back to index.html for client routes. */
export function serveWebApp(dist: string) {
  if (!existsSync(dist)) return;
  const root = normalize(dist + sep);
  app.get("*", async (c) => {
    const path = decodeURIComponent(new URL(c.req.url).pathname);
    let file = normalize(join(root, path));
    if (!file.startsWith(root) || path.endsWith("/") || !existsSync(file)) file = join(root, "index.html");
    try {
      const body = await readFile(file);
      const type = MIME[extname(file)] ?? "application/octet-stream";
      const cache = file.includes(`${sep}assets${sep}`) ? "public, max-age=31536000, immutable" : "no-cache";
      return c.body(body, 200, { "Content-Type": type, "Cache-Control": cache });
    } catch {
      return c.notFound();
    }
  });
}
