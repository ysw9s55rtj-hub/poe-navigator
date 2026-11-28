// Typed access to the desktop app's bridge (undefined in a normal browser).

export interface Hotkeys {
  launcher: string;
  priceCheck: string;
  economy: string;
  invest: string;
  regex: string;
  lootFilter: string;
  campaign: string;
  regexSlots: boolean;
}

export interface DesktopSettings {
  hotkeys: Hotkeys;
  autoClosePrice: boolean;
  watchClipboard: boolean;
  autoUpdate: boolean;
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
  moveHud(dx: number, dy: number, done?: boolean): Promise<void>;
  /** open the full campaign guide in the overlay */
  expandHud(): Promise<void>;
  updateStatus(): Promise<UpdateStatus>;
  checkUpdate(): Promise<UpdateStatus>;
  installUpdate(): Promise<boolean>;
  onUpdateReady(cb: (version: string) => void): () => void;
}

export const desktop: DesktopBridge | undefined = (globalThis as { poenav?: DesktopBridge }).poenav;
