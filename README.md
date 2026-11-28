# POE Navigator

A Path of Exile 2 companion toolkit: live economy prices, a market heatmap, trade-opportunity finder, stash-search regex builders, a pasted-item price checker and a loot filter editor with price-based auto tiers. Planned next: price checking, crafting, planners, loot filters and a Windows overlay app. See `PLAN.md`.

POE Navigator is a fan project and is not affiliated with or endorsed by Grinding Gear Games.

## Layout

| Path | What |
| --- | --- |
| `packages/core` | Shared, framework-free logic: poe.ninja normalisation, flipping and market signals, treemap layout, regex builder, mod lists, item-text parser, price matching, loot filter parse/serialise/auto-tiers. Unit tested. |
| `apps/server` | Small Hono server. Proxies and caches poe.ninja (it sends no CORS headers) and serves the built web app. |
| `apps/web` | React + Vite front end, including the in-game overlay UI at `/overlay`. |
| `apps/desktop` | Windows overlay app (Electron). Runs the API in-process, shows the web UI as an always-on-top overlay, and adds global hotkeys. |

## Running

```bash
npm install
npm run build          # builds the web app
npm start              # serves API + app on http://localhost:8787
npm run dev            # dev mode: API on :8787, Vite on :5173 with /api proxied
npm test               # core unit tests
npm run typecheck
```

Behind an HTTP proxy, start Node with `NODE_USE_ENV_PROXY=1` so `fetch` honours `HTTPS_PROXY`.

Environment variables: `PORT` (8787), `CACHE_TTL_MS` (600000), `POE_NAV_USER_AGENT`.

## Windows overlay app

Download the installer from the latest **Windows app** run under the repo's Actions tab (artifact `POE-Navigator-Setup`). Run Path of Exile 2 in **windowed fullscreen** so the overlay can draw on top.

| Default hotkey | What it does |
| --- | --- |
| Ctrl+Shift+Space | Launcher: a searchable list of every tool |
| Ctrl+D | Copies the item under the cursor and shows its price next to it |
| Ctrl+Shift+E / F3 / Shift+Space / Ctrl+Shift+F | Economy / Invest / Regex / Loot filter |
| Shift+1…8 | Pastes saved regex search 1–8 into the game's search box |
| Esc | Closes the overlay |

Only the launcher hotkey works everywhere. The others are registered only while Path of Exile 2 is the window in front, so Shift+1 still types `!` in other apps. Hotkeys can be changed under the tray icon's Settings. The loot filter panel (Ctrl+Shift+F) docks on the right so the ground stays visible. **Scan loot** reads the item labels on screen with Windows' built-in text recognition (holding Alt so every label shows), and each item is drawn the way your filter shows it. Click one to restyle or hide it for this filter or for all filters. Area level comes from the game's `Client.txt`. Changes save automatically to `Documents/My Games/Path of Exile 2/POE Navigator.filter`. Pin the panel to keep it open while you play.

Build it locally on Windows with `npm run desktop:dist`. The installer lands in `apps/desktop/release/`.

## Data

- Prices: poe.ninja PoE2 API (`/poe2/api/economy/exchange/...` for exchange items, `/poe2/api/economy/stash/...` for uniques), in Divine Orbs, cached for 10 minutes.
- Regex mod lists in `packages/core/src/mods.ts` are a hand-written starter set and need checking against the game. They'll be generated from the official trade stats data in phase 2.
