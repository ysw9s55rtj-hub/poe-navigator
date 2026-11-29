import type { StashEntry } from "@poe-nav/core";
// Typed access to the desktop app's bridge (undefined in a normal browser).

export interface Hotkeys {
  launcher: string;
  priceCheck: string;
  economy: string;
  invest: string;
  regex: string;
  lootFilter: string;
  campaign: string;
  /** price everything on screen (Ritual favours, reward windows, vendors) */
  ritual: string;
  layoutSnap: string;
  /** compare the hovered item with the active build */
  compareItem: string;
  atlasCapture: string;
  regexSlots: boolean;
}

export interface DesktopSettings {
  hotkeys: Hotkeys;
  autoClosePrice: boolean;
  watchClipboard: boolean;
  autoUpdate: boolean;
  contact?: string;
  account?: string;
}

export interface UpdateStatus {
  version: string;
  /** version downloaded and waiting to install */
  ready?: string;
  status: string;
}

export interface ShowRequest {
  view: string;
  text?: string;
  cursor?: { x: number; y: number };
}

export interface DesktopBridge {
  isDesktop: true;
  hide(): Promise<void>;
  onShow(cb: (r: ShowRequest) => void): () => void;
  onHide(cb: () => void): () => void;
  getSettings(): Promise<DesktopSettings>;
  setSettings(s: DesktopSettings): Promise<DesktopSettings>;
  saveFilter(name: string, text: string): Promise<string>;
  filterDir(): Promise<string>;
  listFilters(): Promise<{ name: string; modified: number }[]>;
  readFilter(name: string): Promise<string>;
  openFilterDir(): Promise<string>;
  /** read item labels off the screen; holdAlt makes the game show every label */
  scanLoot(holdAlt: boolean): Promise<{ lines: string[]; error?: string }>;
  gameArea(): Promise<{ name?: string; id?: string; level?: number; character?: { name: string; class: string; level: number }; error?: string }>;
  readClipboard(): Promise<string>;
  setPinned(on: boolean): Promise<boolean>;
  setPassthrough(on: boolean): Promise<void>;
  /** show or hide the small in-game campaign guide (toggles when on is left out) */
  toggleHud(on?: boolean): Promise<boolean>;
  resizeHud(height: number): Promise<void>;
  /** the small price window: what to show, and its height */
  onPrice(cb: (r: { view: string; text?: string; lines?: string[]; error?: string }) => void): () => void;
  resizePrice(height: number): Promise<void>;
  hidePrice(): Promise<void>;
  /** search the trade site and fetch the cheapest listings */
  tradePrices(league: string, query: unknown): Promise<{ id?: string; total: number; listings: import("@poe-nav/core").TradeListing[]; error?: undefined } | { error: string }>;
  /** the trade site's stat list (undefined if the site refused) */
  tradeStats(): Promise<import("@poe-nav/core").TradeStatsFile | undefined>;
  moveHud(dx: number, dy: number, done?: boolean): Promise<void>;
  /** open the full campaign guide in the overlay */
  expandHud(): Promise<void>;
  snapLayout(zone?: string): Promise<{ zone?: string; shot?: LayoutShot; error?: string }>;
  listLayouts(zone: string): Promise<LayoutShot[]>;
  deleteLayout(zone: string, name: string): Promise<void>;
  addLayout(zone: string, dataUrl: string): Promise<void>;
  onLayoutChanged(cb: (zone: string) => void): () => void;
  /** an atlas screenshot taken with the hotkey, with the words read on it and the mouse position */
  onAtlasCaptured(cb: (c: { image: string; lines: string[]; words: { text: string; x: number; y: number; w: number; h: number; line?: number }[]; cursor: { x: number; y: number } }) => void): () => void;
  /** screenshot of the open stash tab plus the words on it */
  scanStash(): Promise<{ lines: string[]; words?: { text: string; x: number; y: number; w: number; h: number }[]; image?: string; error?: string }>;
  tradeStatus(): Promise<{ signedIn: boolean; account: string; contact: string }>;
  tradeSignIn(): Promise<{ signedIn: boolean }>;
  tradeSignOut(): Promise<{ signedIn: boolean }>;
  /** read the items an account has listed on the trade site in a league */
  tradeSync(account: string, league: string): Promise<{ entries: StashEntry[]; total: number; error?: undefined } | { error: string }>;
  onTradeProgress(cb: (p: { done: number; total: number }) => void): () => void;
  updateStatus(): Promise<UpdateStatus>;
  checkUpdate(): Promise<UpdateStatus>;
  installUpdate(): Promise<boolean>;
  onUpdateReady(cb: (version: string) => void): () => void;
}

export const desktop: DesktopBridge | undefined = (globalThis as { poenav?: DesktopBridge }).poenav;

export interface LayoutShot {
  name: string;
  /** JPEG data URL */
  image: string;
  at: number;
}
