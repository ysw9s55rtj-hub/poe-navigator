// Small API server: proxies and caches poe.ninja (which doesn't send CORS headers, so browsers
// can't call it directly) and serves the built web app in production.
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative } from "node:path";
import {
  type CategoryDef,
  CATEGORIES,
  LEAGUES_URL,
  categoryById,
  ninjaUrl,
  normalizeExchange,
  normalizeLeagues,
  normalizeStash,
} from "@poe-nav/core";

const USER_AGENT = process.env.POE_NAV_USER_AGENT ?? "poe-navigator/0.1";
const TTL_MS = Number(process.env.CACHE_TTL_MS ?? 10 * 60 * 1000);
const PORT = Number(process.env.PORT ?? 8787);

type Entry = { at: number; value: unknown; pending?: Promise<unknown> };
const cache = new Map<string, Entry>();

/** Fetch with a TTL cache; concurrent callers share one request; serves stale data if upstream fails. */
async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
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

const app = new Hono();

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

// Production: serve the built web app if present.
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "../../web/dist");
if (existsSync(dist)) {
  const root = relative(process.cwd(), dist);
  app.use("/*", serveStatic({ root }));
  app.get("*", serveStatic({ root, path: "index.html" }));
}

serve({ fetch: app.fetch, port: PORT }, (info) => {
  console.log(`POE Navigator API on http://localhost:${info.port}`);
});
