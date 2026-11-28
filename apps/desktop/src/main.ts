// POE Navigator desktop: runs the data server in-process and shows the web UI as an always-on-top
// overlay over the game, driven by global hotkeys.

import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, screen, shell, Tray } from "electron";
import { serve } from "@hono/node-server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:net";
import { app as api, serveWebApp } from "@poe-nav/server";
import { parseItemText } from "@poe-nav/core";
import { DEFAULTS, loadSettings, saveSettings, type Settings } from "./settings";
import { foregroundProcess, isGameProcess, sendKeys, sleep, stopKeys } from "./keys";

// A fixed port keeps the page's origin stable, so saved searches and settings in localStorage persist.
const PREFERRED_PORT = 38787;

let overlay: BrowserWindow | undefined;
let tray: Tray | undefined;
let settings: Settings = DEFAULTS;
let baseUrl = "";
let lastClipboard = "";
/** whether Path of Exile 2 is the window in front (always true off Windows, for development) */
let gameFocused = process.platform !== "win32";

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
    if (overlay?.isVisible()) hideOverlay();
  });
  overlay.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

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
  overlay?.webContents.send("overlay:hide");
  overlay?.hide();
}

async function priceCheck() {
  const before = await clipboard.readText();
  await clipboard.writeText("");
  await sendKeys("^c");
  let text = "";
  for (let i = 0; i < 10 && !text; i++) {
    await sleep(30);
    text = await clipboard.readText();
  }
  if (!text) await clipboard.writeText(before);
  lastClipboard = text;
  if (text && parseItemText(text)) showOverlay({ view: "price", text });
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
  bind(h.economy, () => showOverlay({ view: "economy" }));
  bind(h.invest, () => showOverlay({ view: "invest" }));
  bind(h.regex, () => showOverlay({ view: "regex" }));
  bind(h.lootFilter, () => showOverlay({ view: "loot-filter" }));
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
      if (parseItemText(t)) showOverlay({ view: "price", text: t });
    }
  }, 300);
}

function filterDir() {
  return join(app.getPath("documents"), "My Games", "Path of Exile 2");
}

function createTray() {
  const icon = nativeImage.createFromPath(join(__dirname, "../web/icon.png")).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip("POE Navigator");
  const menu = () =>
    Menu.buildFromTemplate([
      { label: `Open launcher (${settings.hotkeys.launcher})`, click: () => showOverlay({ view: "launcher" }) },
      { label: "Settings and hotkeys", click: () => showOverlay({ view: "settings" }) },
      { type: "separator" },
      { label: "Open filter folder", click: () => shell.openPath(filterDir()) },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ]);
  tray.setContextMenu(menu());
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
  const safe = name.replace(/[\\/:*?"<>|]/g, "_").replace(/\.filter$/i, "") + ".filter";
  const dir = filterDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const path = join(dir, safe);
  writeFileSync(path, text, "utf8");
  return path;
});
ipcMain.handle("filter:dir", () => filterDir());

app.whenReady().then(async () => {
  settings = loadSettings();
  baseUrl = await startServer();
  createOverlay();
  createTray();
  registerHotkeys();
  watchGameFocus();
  watchClipboard();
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
});
// keep running in the tray when the overlay window is closed
app.on("window-all-closed", () => {});
