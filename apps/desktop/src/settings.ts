import { app } from "electron";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface Hotkeys {
  /** open the tool launcher */
  launcher: string;
  /** copy the hovered item and price it */
  priceCheck: string;
  /** open a tool directly */
  economy: string;
  invest: string;
  regex: string;
  lootFilter: string;
  campaign: string;
  /** price everything on screen (Ritual favours, reward windows, vendors) */
  ritual: string;
  /** save a picture of the map for the zone you're in (campaign layouts) */
  layoutSnap: string;
  /** copy the hovered item and show what it changes against the active build */
  compareItem: string;
  /** add a screenshot of the endgame atlas to the atlas map */
  atlasCapture: string;
  /** paste saved regex searches into the game's search box: Shift+1 … Shift+8 */
  regexSlots: boolean;
}

export interface Settings {
  hotkeys: Hotkeys;
  /** close the price popup when the mouse leaves it */
  autoClosePrice: boolean;
  /** watch the clipboard and price any item copied with Ctrl+C */
  watchClipboard: boolean;
  /** download new versions in the background and install them on restart */
  autoUpdate: boolean;
  /** contact email or URL sent with trade-site requests (GGG asks tools for one) */
  contact?: string;
  /** PoE account name including the #1234 part, for reading listed items */
  account?: string;
  /** where the small in-game campaign guide sits (screen pixels) */
  hud?: { x: number; y: number; width: number };
}

export const DEFAULTS: Settings = {
  hotkeys: {
    launcher: "Control+Shift+Space",
    priceCheck: "Control+D",
    economy: "Control+Shift+E",
    invest: "F3",
    regex: "Shift+Space",
    lootFilter: "Control+Shift+F",
    campaign: "Control+Shift+G",
    ritual: "Control+Shift+R",
    layoutSnap: "Control+Shift+L",
    compareItem: "Control+Shift+C",
    atlasCapture: "Control+Shift+A",
    regexSlots: true,
  },
  autoClosePrice: true,
  watchClipboard: false,
  autoUpdate: true,
};

const file = () => join(app.getPath("userData"), "settings.json");

export function loadSettings(): Settings {
  try {
    if (!existsSync(file())) return structuredClone(DEFAULTS);
    const s = JSON.parse(readFileSync(file(), "utf8"));
    return { ...DEFAULTS, ...s, hotkeys: { ...DEFAULTS.hotkeys, ...(s.hotkeys ?? {}) } };
  } catch {
    return structuredClone(DEFAULTS);
  }
}

export function saveSettings(s: Settings) {
  mkdirSync(dirname(file()), { recursive: true });
  writeFileSync(file(), JSON.stringify(s, null, 2));
}
