// POE Navigator desktop: runs the data server in-process and shows the web UI as an always-on-top
// overlay over the game, driven by global hotkeys.

import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, screen, shell, Tray } from "electron";
import { serve } from "@hono/node-server";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createServer } from "node:net";
import { app as api, serveWebApp } from "@poe-nav/server";
import { parseClientLog, parseItemText, zoneKey } from "@poe-nav/core";
import { DEFAULTS, loadSettings, saveSettings, type Settings } from "./settings";
import { copyItem, foregroundProcess, gameExePath, isGameProcess, sendKeys, sleep, stopKeys, warmKeys } from "./keys";
import { scanScreen } from "./scan";
import { addLayoutImage, deleteLayout, listLayouts, snapLayout } from "./layouts";
import { isSignedIn, searchPrices, signIn, signOut, syncListed } from "./trade";
import { download, findUpdate, runInstaller, type UpdateInfo } from "./update";

// A fixed port keeps the page's origin stable, so saved searches and settings in localStorage persist.
const PREFERRED_PORT = 38787;

let overlay: BrowserWindow | undefined;
let tray: Tray | undefined;
let settings: Settings = DEFAULTS;
let baseUrl = "";
let lastClipboard = "";
/** whether Path of Exile 2 is the window in front (always true off Windows, for development) */
let gameFocused = process.platform !== "win32";
/** pinned panels stay open when you click back into the game */
let pinned = false;
/** set while the overlay steps aside for a screen scan */
let scanning = false;
/** a downloaded update waiting to be installed */
let update: { info: UpdateInfo; path: string } | undefined;
let updateStatus = "";

if (!app.requestSingleInstanceLock()) app.quit();

function freePort(preferred: number): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => {
      const s2 = createServer();
      s2.listen(0, "127.0.0.1", () => {
        const port = (s2.address() as { port: number }).port;
        s2.close(() => resolve(port));
      });
    });
    s.listen(preferred, "127.0.0.1", () => s.close(() => resolve(preferred)));
  });
}

async function startServer(): Promise<string> {
  process.env.POE_NAV_VERSION = app.getVersion();
  serveWebApp(join(__dirname, "../web"));
  const port = await freePort(PREFERRED_PORT);
  await new Promise<void>((resolve) => serve({ fetch: api.fetch, port, hostname: "127.0.0.1" }, () => resolve()));
  return `http://127.0.0.1:${port}`;
}

function createOverlay() {
  const { bounds } = screen.getPrimaryDisplay();
  overlay = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    fullscreenable: false,
    backgroundColor: "#00000000",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  // stay above full-screen-windowed games
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.loadURL(`${baseUrl}/overlay`);
  overlay.on("blur", () => {
    // clicking back into the game closes the overlay, like an in-game panel
    if (overlay?.isVisible() && !pinned && !scanning) hideOverlay();
  });
  overlay.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

// ---- the small in-game campaign guide: its own little window that never takes focus, so the
// game keeps the keyboard and the guide stays up whatever else you open ----

let hud: BrowserWindow | null = null;
const HUD_WIDTH = 300;

function toggleHud(on = !hud) {
  if (!on) {
    hud?.close();
    return;
  }
  if (hud) return;
  const { workArea } = screen.getPrimaryDisplay();
  const saved = settings.hud;
  const visible = saved && screen.getAllDisplays().some((d) => saved.x >= d.bounds.x && saved.x < d.bounds.x + d.bounds.width && saved.y >= d.bounds.y && saved.y < d.bounds.y + d.bounds.height);
  hud = new BrowserWindow({
    x: visible ? saved.x : workArea.x + 12,
    y: visible ? saved.y : workArea.y + Math.round(workArea.height * 0.3),
    width: visible ? saved.width : HUD_WIDTH,
    height: 160,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    fullscreenable: false,
    backgroundColor: "#00000000",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  hud.setAlwaysOnTop(true, "screen-saver");
  hud.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  hud.loadURL(`${baseUrl}/overlay?hud=campaign`);
  hud.once("ready-to-show", () => hud?.showInactive());
  hud.on("closed", () => (hud = null));
  hud.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

ipcMain.handle("hud:toggle", (_e, on?: boolean) => {
  toggleHud(on);
  return !!hud;
});
ipcMain.handle("hud:resize", (_e, height: number) => {
  if (!hud) return;
  const b = hud.getBounds();
  hud.setBounds({ ...b, height: Math.max(40, Math.min(900, Math.ceil(height))) });
});
// dragging: the window can't take focus, so the page moves it by the pointer's movement
ipcMain.handle("hud:move", (_e, dx: number, dy: number, done?: boolean) => {
  if (!hud) return;
  const b = hud.getBounds();
  hud.setBounds({ ...b, x: Math.round(b.x + dx), y: Math.round(b.y + dy) });
  if (done) {
    const n = hud.getBounds();
    settings = { ...settings, hud: { x: n.x, y: n.y, width: n.width } };
    saveSettings(settings);
  }
});
// ---- stash value: items listed on the trade site ----
ipcMain.handle("trade:status", async () => ({ signedIn: await isSignedIn(), account: settings.account ?? "", contact: settings.contact ?? "" }));
ipcMain.handle("trade:signin", async () => ({ signedIn: await signIn() }));
ipcMain.handle("trade:signout", async () => {
  await signOut();
  return { signedIn: false };
});
ipcMain.handle("trade:sync", async (e, account: string, league: string) => {
  if (account !== settings.account) {
    settings = { ...settings, account };
    saveSettings(settings);
  }
  try {
    return await syncListed(account, league, settings.contact ?? "", (done, total) => e.sender.send("trade:progress", { done, total }));
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});

// "Full guide" from the small window opens the big one in the overlay
// ---- zone layouts: a picture of the map when you reach the exit, saved per zone ----

/** the zone the game log says you're in, as a campaign zone key */
async function currentZoneKey(): Promise<{ key: string; name: string } | undefined> {
  const path = await clientLogPath();
  if (!path) return undefined;
  const name = parseClientLog(readTail(path)).name;
  return name ? { key: zoneKey(name), name } : undefined;
}

const broadcast = (channel: string, ...args: unknown[]) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, ...args);
};

async function snapCurrentZone(zone?: string) {
  const z = zone ? { key: zone, name: zone } : await currentZoneKey();
  if (!z) return { error: "Couldn't tell which zone you're in. Enter a zone first (the game log must be readable)." };
  const hidden = [hud, overlay].filter((w): w is BrowserWindow => !!w && w.isVisible());
  for (const w of hidden) w.hide();
  await sleep(120);
  try {
    const shot = await snapLayout(z.key);
    broadcast("layout:changed", z.key);
    return { zone: z.key, shot };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  } finally {
    for (const w of hidden) (w === hud ? w.showInactive() : w.show());
  }
}

ipcMain.handle("layout:snap", (_e, zone?: string) => snapCurrentZone(zone));
ipcMain.handle("layout:list", (_e, zone: string) => listLayouts(zone));
ipcMain.handle("layout:add", (_e, zone: string, dataUrl: string) => {
  addLayoutImage(zone, dataUrl);
  broadcast("layout:changed", zone);
});
ipcMain.handle("layout:delete", (_e, zone: string, name: string) => {
  deleteLayout(zone, name);
  broadcast("layout:changed", zone);
});

// ---- atlas map: a screenshot of the atlas plus the words on it (a hovered node's tooltip) ----

let capturing = false;
async function captureAtlas() {
  if (!overlay || capturing) return;
  capturing = true;
  const hidden = [hud, overlay].filter((w): w is BrowserWindow => !!w && w.isVisible());
  for (const w of hidden) w.hide();
  try {
    await sleep(hidden.length ? 150 : 0);
    // the screenshot is of the primary screen, in its own pixels
    const d = screen.getPrimaryDisplay();
    const c = screen.getCursorScreenPoint();
    const cursor = { x: (c.x - d.bounds.x) * d.scaleFactor, y: (c.y - d.bounds.y) * d.scaleFactor };
    const r = await scanScreen(false, true);
    if (!r.image) {
      new Notification({ title: "POE Navigator", body: r.error ?? "Couldn't take the screenshot.", silent: true }).show();
      return;
    }
    overlay.webContents.send("atlas:captured", { image: r.image, lines: r.lines, words: r.words ?? [], cursor });
    const tip = r.lines.findIndex((l) => /^\s*biome\b/i.test(l));
    new Notification({ title: "Atlas shot added", body: tip > 0 ? `Read the tooltip: ${r.lines[tip - 1]}` : "Open the Atlas map tool to see it.", silent: true }).show();
  } finally {
    for (const w of hidden) (w === hud ? w.showInactive() : w.show());
    capturing = false;
  }
}

ipcMain.handle("hud:expand", () => showOverlay({ view: "campaign" }));

export type ShowRequest = { view: string; text?: string; cursor?: { x: number; y: number } };

function showOverlay(req: ShowRequest) {
  if (!overlay) return;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  overlay.setBounds(d.bounds);
  const c = screen.getCursorScreenPoint();
  overlay.webContents.send("overlay:show", { ...req, cursor: { x: c.x - d.bounds.x, y: c.y - d.bounds.y } });
  overlay.show();
  overlay.focus();
}

function hideOverlay() {
  pinned = false;
  overlay?.setIgnoreMouseEvents(false);
  overlay?.webContents.send("overlay:hide");
  overlay?.hide();
}

// ---- the price popup: its own small window that never takes focus, so the game keeps the
// keyboard (and our hotkeys stay on) and the next item can be checked straight away ----

let tip: BrowserWindow | null = null;
let tipReady: Promise<void> | undefined;
let tipAnchor: { x: number; y: number } | undefined;
let tipWatch: NodeJS.Timeout | undefined;
const TIP_WIDTH = 360;

function ensureTip(): Promise<void> {
  if (tip && tipReady) return tipReady;
  tip = new BrowserWindow({
    width: TIP_WIDTH,
    height: 200,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    fullscreenable: false,
    backgroundColor: "#00000000",
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true },
  });
  tip.setAlwaysOnTop(true, "screen-saver");
  tip.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  tip.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  tip.on("closed", () => {
    tip = null;
    tipReady = undefined;
  });
  const w = tip;
  tipReady = new Promise((resolve) => {
    w.webContents.once("did-finish-load", () => resolve());
    void w.loadURL(`${baseUrl}/overlay?hud=price`);
  });
  return tipReady;
}

function hideTip() {
  if (tipWatch) clearInterval(tipWatch);
  tipWatch = undefined;
  tip?.hide();
}

/** Show the price window next to the cursor, or at a fixed spot (sticky: stays until closed). */
async function showTip(req: { view: string; text?: string; lines?: string[]; error?: string }, place?: { x: number; y: number }) {
  await ensureTip();
  if (!tip) return;
  const c = screen.getCursorScreenPoint();
  const area = screen.getDisplayNearestPoint(c).workArea;
  const b = tip.getBounds();
  const x = place ? place.x : c.x + 24 + TIP_WIDTH > area.x + area.width ? c.x - 24 - TIP_WIDTH : c.x + 24;
  const y = place ? place.y : c.y - 40;
  tip.setBounds({ x: Math.max(area.x, Math.round(x)), y: Math.max(area.y, Math.min(Math.round(y), area.y + area.height - b.height)), width: TIP_WIDTH, height: b.height });
  tip.webContents.send("price:show", req);
  tip.showInactive();
  tipAnchor = c;
  if (tipWatch) clearInterval(tipWatch);
  tipWatch = undefined;
  if (place) return;
  // close once the mouse moves well away from the item and isn't over the popup
  tipWatch = setInterval(() => {
    if (!tip?.isVisible() || !tipAnchor) return hideTip();
    if (!settings.autoClosePrice) return;
    const p = screen.getCursorScreenPoint();
    const w = tip.getBounds();
    const over = p.x >= w.x - 12 && p.x <= w.x + w.width + 12 && p.y >= w.y - 12 && p.y <= w.y + w.height + 12;
    if (!over && Math.hypot(p.x - tipAnchor.x, p.y - tipAnchor.y) > 160) hideTip();
  }, 120);
}

// the trade site's stat list, fetched by Chromium's own network stack if the local server was refused
ipcMain.handle("trade:stats", async () => {
  try {
    const r = await net.fetch("https://www.pathofexile.com/api/trade2/data/stats", { headers: { Accept: "application/json" } });
    return r.ok ? await r.json() : undefined;
  } catch {
    return undefined;
  }
});
ipcMain.handle("trade:prices", async (_e, league: string, query: unknown) => {
  try {
    return await searchPrices(league, query, settings.contact ?? "");
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
});
ipcMain.handle("price:hide", () => hideTip());
ipcMain.handle("price:resize", (_e, height: number) => {
  if (!tip) return;
  const b = tip.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const h = Math.max(60, Math.min(area.height - 16, Math.ceil(height)));
  tip.setBounds({ ...b, height: h, y: Math.max(area.y, Math.min(b.y, area.y + area.height - h)) });
});

let checking = false;
/** Copy the hovered item and show it in the small window: priced, or compared with the active build. */
async function priceCheck(view: "price" | "compare" = "price") {
  if (checking) return;
  checking = true;
  try {
    const before = await clipboard.readText();
    let text = "";
    // the game sometimes misses the first Ctrl+C (or answers slowly): wait up to a second, then try once more
    for (let attempt = 0; attempt < 2 && !text; attempt++) {
      await clipboard.writeText("");
      await copyItem();
      for (let i = 0; i < 25 && !text; i++) {
        await sleep(40);
        text = await clipboard.readText();
      }
    }
    if (!text) await clipboard.writeText(before);
    lastClipboard = text;
    await showTip({ view, text: text && parseItemText(text) ? text : "" });
  } finally {
    checking = false;
  }
}

/** Read the Ritual altar's favours off the screen and price them all. */
let ritualBusy = false;
async function priceRitual() {
  if (ritualBusy) return;
  // pressing it again closes the list
  if (tip?.isVisible() && !tipWatch) return hideTip();
  ritualBusy = true;
  try {
    hideTip();
    const r = await scanScreen(false);
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    // at the left edge, clear of the altar window in the middle of the screen
    await showTip({ view: "ritual", lines: r.lines, error: r.error }, { x: area.x + 16, y: area.y + Math.round(area.height * 0.15) });
  } finally {
    ritualBusy = false;
  }
}

async function pasteRegex(slot: number) {
  if (!overlay) return;
  // saved searches live in the web app's localStorage
  const raw: string = await overlay.webContents.executeJavaScript(`localStorage.getItem("regex:saved") ?? "[]"`);
  let regex: string | undefined;
  try {
    regex = (JSON.parse(raw) as { regex: string }[])[slot - 1]?.regex;
  } catch {
    regex = undefined;
  }
  if (!regex) return;
  const before = await clipboard.readText();
  await clipboard.writeText(regex);
  await sendKeys("^f");
  await sleep(40);
  await sendKeys("^a^v{ENTER}");
  await sleep(80);
  await clipboard.writeText(before);
}

const bind = (accel: string, fn: () => void) => {
  if (!accel) return;
  try {
    if (!globalShortcut.register(accel, fn)) console.warn(`hotkey ${accel} is taken by another app`);
  } catch (e) {
    console.warn(`bad hotkey ${accel}`, e);
  }
};

// Global hotkeys swallow the key everywhere in Windows (Shift+1 would stop typing "!"), so only
// the launcher is always on. Everything else is registered only while the game is in front.
function registerHotkeys() {
  globalShortcut.unregisterAll();
  const h = settings.hotkeys;
  bind(h.launcher, () => (overlay?.isVisible() ? hideOverlay() : showOverlay({ view: "launcher" })));
  if (!gameFocused) return;
  bind(h.priceCheck, () => void priceCheck());
  bind(h.compareItem, () => void priceCheck("compare"));
  bind(h.economy, () => showOverlay({ view: "economy" }));
  bind(h.invest, () => showOverlay({ view: "invest" }));
  bind(h.regex, () => showOverlay({ view: "regex" }));
  bind(h.lootFilter, () => showOverlay({ view: "loot-filter" }));
  bind(h.campaign, () => toggleHud());
  bind(h.ritual, () => void priceRitual());
  bind(h.layoutSnap, () => void snapCurrentZone());
  bind(h.atlasCapture, () => void captureAtlas());
  if (h.regexSlots) for (let i = 1; i <= 8; i++) bind(`Shift+${i}`, () => void pasteRegex(i));
}

function watchGameFocus() {
  if (process.platform !== "win32") return;
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const focused = isGameProcess(await foregroundProcess());
      if (focused !== gameFocused) {
        gameFocused = focused;
        registerHotkeys();
      }
    } finally {
      busy = false;
    }
  }, 300);
}

function watchClipboard() {
  setInterval(async () => {
    if (!settings.watchClipboard) return;
    const t = await clipboard.readText();
    if (t && t !== lastClipboard) {
      lastClipboard = t;
      if (parseItemText(t)) void showTip({ view: "price", text: t });
    }
  }, 300);
}

function filterDir() {
  return join(app.getPath("documents"), "My Games", "Path of Exile 2");
}

const safeFilterName = (name: string) => basename(name).replace(/[\\/:*?"<>|]/g, "_").replace(/\.filter$/i, "") + ".filter";

function listFilters() {
  const dir = filterDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith(".filter"))
    .map((f) => ({ name: f, modified: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.modified - a.modified);
}

async function clientLogPath(): Promise<string | undefined> {
  const candidates: string[] = [];
  const exe = await gameExePath();
  if (exe) candidates.push(join(dirname(exe), "logs", "Client.txt"), join(dirname(exe), "logs", "LatestClient.txt"));
  for (const root of ["C:\\Program Files (x86)", "C:\\Program Files"]) {
    candidates.push(join(root, "Steam", "steamapps", "common", "Path of Exile 2", "logs", "Client.txt"));
    candidates.push(join(root, "Grinding Gear Games", "Path of Exile 2", "logs", "Client.txt"));
  }
  return candidates.find((c) => existsSync(c));
}

/** The last part of a (possibly huge) log file. */
function readTail(path: string, bytes = 512 * 1024): string {
  const size = statSync(path).size;
  const len = Math.min(size, bytes);
  const buf = Buffer.alloc(len);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, len, size - len);
  } finally {
    closeSync(fd);
  }
  return buf.toString("utf8");
}

/** Screenshot of the open stash tab, with the words Windows reads on it (for stack counts). */
async function scanStash() {
  if (!overlay) return { lines: [], error: "Overlay is not ready" };
  scanning = true;
  try {
    overlay.hide();
    await sleep(180);
    return await scanScreen(false, true);
  } finally {
    overlay.show();
    overlay.focus();
    scanning = false;
  }
}

async function scanLoot(holdAlt: boolean) {
  if (!overlay) return { lines: [], error: "Overlay is not ready" };
  scanning = true;
  try {
    // step aside so the game is in front (it has to be focused to show labels while Alt is held)
    overlay.hide();
    await sleep(180);
    return await scanScreen(holdAlt);
  } finally {
    overlay.show();
    overlay.focus();
    scanning = false;
  }
}

async function checkUpdates(manual = false) {
  if (!app.isPackaged) {
    updateStatus = "Updates only work in the installed app.";
    return;
  }
  try {
    updateStatus = "Checking for updates…";
    const info = await findUpdate();
    if (!info) {
      updateStatus = `Up to date (version ${app.getVersion()}).`;
      return;
    }
    if (update?.info.version === info.version) return;
    updateStatus = `Downloading version ${info.version}…`;
    const path = await download(info);
    update = { info, path };
    updateStatus = `Version ${info.version} is ready. Restart to install.`;
    overlay?.webContents.send("update:ready", info.version);
    tray?.setContextMenu(trayMenu());
  } catch (e) {
    updateStatus = `Update check failed: ${e instanceof Error ? e.message : e}`;
    if (manual) console.warn(updateStatus);
  }
}

function installUpdate(relaunch: boolean) {
  if (!update) return false;
  runInstaller(update.path, relaunch);
  update = undefined;
  app.quit();
  return true;
}

function watchUpdates() {
  setTimeout(() => settings.autoUpdate && void checkUpdates(), 20_000);
  setInterval(() => settings.autoUpdate && void checkUpdates(), 6 * 60 * 60 * 1000);
}

function trayMenu() {
  return Menu.buildFromTemplate([
    { label: `Open launcher (${settings.hotkeys.launcher})`, click: () => showOverlay({ view: "launcher" }) },
    { label: "Settings and hotkeys", click: () => showOverlay({ view: "settings" }) },
    { type: "separator" },
    { label: "Open filter folder", click: () => shell.openPath(filterDir()) },
    update
      ? { label: `Restart to update to ${update.info.version}`, click: () => installUpdate(true) }
      : { label: "Check for updates", click: () => void checkUpdates(true).then(() => tray?.setContextMenu(trayMenu())) },
    { type: "separator" },
    { label: `Quit (version ${app.getVersion()})`, click: () => app.quit() },
  ]);
}

function createTray() {
  const icon = nativeImage.createFromPath(join(__dirname, "../web/icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("POE Navigator");
  tray.setContextMenu(trayMenu());
  tray.on("click", () => showOverlay({ view: "launcher" }));
}

// ---- IPC for the web UI ----
ipcMain.handle("overlay:hide", () => hideOverlay());
ipcMain.handle("settings:get", () => settings);
ipcMain.handle("settings:set", (_e, s: Settings) => {
  settings = { ...DEFAULTS, ...s, hotkeys: { ...DEFAULTS.hotkeys, ...s.hotkeys } };
  saveSettings(settings);
  registerHotkeys();
  return settings;
});
ipcMain.handle("filter:save", (_e, name: string, text: string) => {
  const dir = filterDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const path = join(dir, safeFilterName(name));
  writeFileSync(path, text, "utf8");
  return path;
});
ipcMain.handle("filter:dir", () => filterDir());
ipcMain.handle("filter:list", () => listFilters());
ipcMain.handle("filter:read", (_e, name: string) => readFileSync(join(filterDir(), safeFilterName(name)), "utf8"));
ipcMain.handle("filter:open-dir", () => {
  const dir = filterDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return shell.openPath(dir);
});
ipcMain.handle("stash:scan", () => scanStash());
ipcMain.handle("loot:scan", (_e, holdAlt: boolean) => scanLoot(!!holdAlt));
ipcMain.handle("game:area", async () => {
  const path = await clientLogPath();
  if (!path) return { error: "Couldn't find the game's Client.txt. Start the game once, then try again." };
  try {
    return parseClientLog(readTail(path));
  } catch (e) {
    return { error: String(e) };
  }
});
ipcMain.handle("clipboard:read", () => clipboard.readText());
ipcMain.handle("update:status", () => ({ version: app.getVersion(), ready: update?.info.version, status: updateStatus }));
ipcMain.handle("update:check", async () => {
  await checkUpdates(true);
  tray?.setContextMenu(trayMenu());
  return { version: app.getVersion(), ready: update?.info.version, status: updateStatus };
});
ipcMain.handle("update:install", () => installUpdate(true));
ipcMain.handle("overlay:pin", (_e, on: boolean) => {
  pinned = !!on;
  if (!pinned) overlay?.setIgnoreMouseEvents(false);
  return pinned;
});
// while pinned, clicks outside the panel go through to the game
ipcMain.handle("overlay:passthrough", (_e, on: boolean) => {
  overlay?.setIgnoreMouseEvents(!!on && pinned, { forward: true });
});

app.whenReady().then(async () => {
  settings = loadSettings();
  baseUrl = await startServer();
  createOverlay();
  createTray();
  registerHotkeys();
  watchGameFocus();
  watchClipboard();
  warmKeys();
  void ensureTip();
  watchUpdates();
  if (!existsSync(join(app.getPath("userData"), "settings.json"))) {
    saveSettings(settings);
    // first run: show the launcher so people see it exists
    overlay?.webContents.once("did-finish-load", () => showOverlay({ view: "welcome" }));
  }
});

app.on("second-instance", () => showOverlay({ view: "launcher" }));
app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  stopKeys();
  // a downloaded update installs quietly when you quit, and is there next time you start
  if (update && settings.autoUpdate) runInstaller(update.path, false);
});
// keep running in the tray when the overlay window is closed
app.on("window-all-closed", () => {});
