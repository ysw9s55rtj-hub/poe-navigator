// Typed access to the desktop app's bridge (undefined in a normal browser).

export interface Hotkeys {
  launcher: string;
  priceCheck: string;
  economy: string;
  invest: string;
  regex: string;
  lootFilter: string;
  regexSlots: boolean;
}

export interface DesktopSettings {
  hotkeys: Hotkeys;
  autoClosePrice: boolean;
  watchClipboard: boolean;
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
}

export const desktop: DesktopBridge | undefined = (globalThis as { poenav?: DesktopBridge }).poenav;
