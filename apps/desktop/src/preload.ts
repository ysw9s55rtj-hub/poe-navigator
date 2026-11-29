// The bridge the web UI sees as window.poenav when it runs inside the desktop app.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("poenav", {
  isDesktop: true,
  hide: () => ipcRenderer.invoke("overlay:hide"),
  onShow: (cb: (req: unknown) => void) => {
    const fn = (_e: unknown, req: unknown) => cb(req);
    ipcRenderer.on("overlay:show", fn);
    return () => ipcRenderer.removeListener("overlay:show", fn);
  },
  onHide: (cb: () => void) => {
    const fn = () => cb();
    ipcRenderer.on("overlay:hide", fn);
    return () => ipcRenderer.removeListener("overlay:hide", fn);
  },
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (s: unknown) => ipcRenderer.invoke("settings:set", s),
  saveFilter: (name: string, text: string) => ipcRenderer.invoke("filter:save", name, text),
  filterDir: () => ipcRenderer.invoke("filter:dir"),
  listFilters: () => ipcRenderer.invoke("filter:list"),
  readFilter: (name: string) => ipcRenderer.invoke("filter:read", name),
  openFilterDir: () => ipcRenderer.invoke("filter:open-dir"),
  scanStash: () => ipcRenderer.invoke("stash:scan"),
  scanLoot: (holdAlt: boolean) => ipcRenderer.invoke("loot:scan", holdAlt),
  gameArea: () => ipcRenderer.invoke("game:area"),
  readClipboard: () => ipcRenderer.invoke("clipboard:read"),
  setPinned: (on: boolean) => ipcRenderer.invoke("overlay:pin", on),
  setPassthrough: (on: boolean) => ipcRenderer.invoke("overlay:passthrough", on),
  toggleHud: (on?: boolean) => ipcRenderer.invoke("hud:toggle", on),
  resizeHud: (height: number) => ipcRenderer.invoke("hud:resize", height),
  onPrice: (cb: (req: unknown) => void) => {
    const fn = (_e: unknown, req: unknown) => cb(req);
    ipcRenderer.on("price:show", fn);
    return () => ipcRenderer.removeListener("price:show", fn);
  },
  tradeStats: () => ipcRenderer.invoke("trade:stats"),
  tradePrices: (league: string, query: unknown) => ipcRenderer.invoke("trade:prices", league, query),
  hidePrice: () => ipcRenderer.invoke("price:hide"),
  resizePrice: (height: number) => ipcRenderer.invoke("price:resize", height),
  moveHud: (dx: number, dy: number, done?: boolean) => ipcRenderer.invoke("hud:move", dx, dy, done),
  expandHud: () => ipcRenderer.invoke("hud:expand"),
  snapLayout: (zone?: string) => ipcRenderer.invoke("layout:snap", zone),
  listLayouts: (zone: string) => ipcRenderer.invoke("layout:list", zone),
  deleteLayout: (zone: string, name: string) => ipcRenderer.invoke("layout:delete", zone, name),
  addLayout: (zone: string, dataUrl: string) => ipcRenderer.invoke("layout:add", zone, dataUrl),
  onLayoutChanged: (cb: (zone: string) => void) => {
    const fn = (_e: unknown, z: string) => cb(z);
    ipcRenderer.on("layout:changed", fn);
    return () => ipcRenderer.removeListener("layout:changed", fn);
  },
  onAtlasCaptured: (cb: (c: unknown) => void) => {
    const fn = (_e: unknown, c: unknown) => cb(c);
    ipcRenderer.on("atlas:captured", fn);
    return () => ipcRenderer.removeListener("atlas:captured", fn);
  },
  tradeStatus: () => ipcRenderer.invoke("trade:status"),
  tradeSignIn: () => ipcRenderer.invoke("trade:signin"),
  tradeSignOut: () => ipcRenderer.invoke("trade:signout"),
  tradeSync: (account: string, league: string) => ipcRenderer.invoke("trade:sync", account, league),
  onTradeProgress: (cb: (p: { done: number; total: number }) => void) => {
    const fn = (_e: unknown, p: { done: number; total: number }) => cb(p);
    ipcRenderer.on("trade:progress", fn);
    return () => ipcRenderer.removeListener("trade:progress", fn);
  },
  updateStatus: () => ipcRenderer.invoke("update:status"),
  checkUpdate: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  onUpdateReady: (cb: (version: string) => void) => {
    const fn = (_e: unknown, v: string) => cb(v);
    ipcRenderer.on("update:ready", fn);
    return () => ipcRenderer.removeListener("update:ready", fn);
  },
});
