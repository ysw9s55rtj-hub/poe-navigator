// Reads the items you've listed on the official PoE2 trade site. You sign in to pathofexile.com
// in a normal window inside the app; the site's login cookie stays in the app's own browser
// session and is only ever sent to pathofexile.com. Requests follow the site's rate-limit headers
// and carry a User-Agent with the contact the user set, as GGG asks of third-party tools.

import { app, BrowserWindow, session } from "electron";
import { accountSearch, entriesFromTrade, fetchUrl, rateLimitWait, searchUrl, tradeUserAgent, TRADE_BASE, type StashEntry } from "@poe-nav/core";

const PARTITION = "persist:poe-site";
const site = () => session.fromPartition(PARTITION);

let nextAt = 0;
let blocked = false;

export async function isSignedIn(): Promise<boolean> {
  const c = await site().cookies.get({ url: TRADE_BASE, name: "POESESSID" });
  return c.length > 0;
}

export function signIn(parent?: BrowserWindow): Promise<boolean> {
  return new Promise((resolve) => {
    const w = new BrowserWindow({
      width: 1000,
      height: 800,
      parent,
      title: "Sign in to pathofexile.com",
      autoHideMenuBar: true,
      webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true },
    });
    let done = false;
    const finish = async () => {
      if (done) return;
      if (await isSignedIn()) {
        done = true;
        clearInterval(t);
        w.close();
        resolve(true);
      }
    };
    const t = setInterval(finish, 1000);
    w.on("closed", () => {
      clearInterval(t);
      if (!done) void isSignedIn().then(resolve);
    });
    void w.loadURL(`${TRADE_BASE}/login`);
  });
}

export async function signOut() {
  await site().clearStorageData({ storages: ["cookies"] });
}

async function request(url: string, contact: string, body?: unknown): Promise<unknown> {
  if (blocked) throw new Error("pathofexile.com refused our requests (403). Try again later.");
  const wait = nextAt - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  // the site session's own fetch, so the sign-in cookie goes along (to pathofexile.com only)
  const r = await site().fetch(url, {
    method: body ? "POST" : "GET",
    credentials: "include",
    headers: {
      "User-Agent": tradeUserAgent(app.getVersion(), contact),
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const headers: Record<string, string> = {};
  r.headers.forEach((v, k) => (headers[k] = v));
  nextAt = Date.now() + rateLimitWait(headers);
  if (r.status === 429) {
    const after = Number(headers["retry-after"] ?? 60);
    nextAt = Date.now() + after * 1000;
    throw new Error(`The trade site asked us to slow down. Try again in ${after} seconds.`);
  }
  if (r.status === 401) throw new Error("Not signed in to pathofexile.com. Sign in and try again.");
  if (r.status === 403) {
    blocked = true;
    throw new Error("pathofexile.com refused our requests (403).");
  }
  if (!r.ok) throw new Error(`The trade site answered ${r.status}.`);
  return r.json();
}

export interface SyncResult {
  entries: StashEntry[];
  /** how many listings the site says there are (it returns at most 100 per search) */
  total: number;
}

export async function syncListed(account: string, league: string, contact: string, progress: (done: number, total: number) => void): Promise<SyncResult> {
  if (!account.trim()) throw new Error("Type your account name (with the #1234 part) first.");
  const s = (await request(searchUrl(league), contact, accountSearch(account.trim()))) as { id: string; result: string[]; total: number };
  const ids = s.result ?? [];
  const entries: StashEntry[] = [];
  progress(0, ids.length);
  for (let i = 0; i < ids.length; i += 10) {
    const got = await request(fetchUrl(ids.slice(i, i + 10), s.id), contact);
    entries.push(...entriesFromTrade(got as { result?: [] }));
    progress(Math.min(ids.length, i + 10), ids.length);
  }
  return { entries, total: s.total ?? ids.length };
}

export interface PriceSearch {
  /** the search's id on the site, for opening it in the browser */
  id?: string;
  total: number;
  listings: { amount: number; currency: string; ilvl?: number; corrupted?: boolean; indexed?: number; account?: string }[];
}

/** Run a price search on the trade site and fetch the cheapest listings. Only on the user's key press. */
export async function searchPrices(league: string, query: unknown, contact: string): Promise<PriceSearch> {
  const s = (await request(searchUrl(league), contact, query)) as { id: string; result: string[]; total: number };
  const ids = (s.result ?? []).slice(0, 10);
  if (!ids.length) return { id: s.id, total: s.total ?? 0, listings: [] };
  const got = (await request(fetchUrl(ids, s.id), contact)) as {
    result?: ({ listing?: { price?: { amount: number; currency: string }; indexed?: string; account?: { name?: string } }; item?: { ilvl?: number; corrupted?: boolean } } | null)[];
  };
  const listings = (got.result ?? []).flatMap((r) =>
    r?.listing?.price
      ? [{ amount: r.listing.price.amount, currency: r.listing.price.currency, ilvl: r.item?.ilvl, corrupted: r.item?.corrupted, indexed: r.listing.indexed ? Date.parse(r.listing.indexed) : undefined, account: r.listing.account?.name }]
      : [],
  );
  return { id: s.id, total: s.total ?? ids.length, listings };
}
