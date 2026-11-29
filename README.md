# POE Navigator

A Path of Exile 2 companion toolkit: live economy prices, a market heatmap, trade-opportunity finder, stash-search regex builders, a pasted-item price checker and a loot filter editor with price-based auto tiers. It also has a crafting simulator and a Windows overlay app. See `PLAN.md`.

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

Download `POE.Navigator.Setup.<version>.exe` from the repo's [latest release](https://github.com/ysw9s55rtj-hub/poe-navigator/releases/latest). Every merge to `main` publishes a new release. The app checks for one every few hours, downloads it in the background and installs it when you restart or quit. You can turn this off, or check by hand, in Settings. Run Path of Exile 2 in **windowed fullscreen** so the overlay can draw on top.

| Default hotkey | What it does |
| --- | --- |
| Ctrl+Shift+Space | Launcher: a searchable list of every tool |
| Ctrl+D | Copies the item under the cursor and shows its price next to it |
| Ctrl+Shift+E / F3 / Shift+Space / Ctrl+Shift+F | Economy / Invest / Regex / Loot filter |
| Ctrl+Shift+G | Small in-game campaign guide (press again to hide) |
| Shift+1…8 | Pastes saved regex search 1–8 into the game's search box |
| Esc | Closes the overlay |

Only the launcher hotkey works everywhere. The others are registered only while Path of Exile 2 is the window in front, so Shift+1 still types `!` in other apps. Hotkeys can be changed under the tray icon's Settings. The loot filter panel (Ctrl+Shift+F) docks on the right so the ground stays visible. **Scan loot** reads the item labels on screen with Windows' built-in text recognition (holding Alt so every label shows), and each item is drawn the way your filter shows it. Click one to restyle or hide it for this filter or for all filters. Area level comes from the game's `Client.txt`. Changes save automatically to `Documents/My Games/Path of Exile 2/POE Navigator.filter`. Pin the panel to keep it open while you play.

Build it locally on Windows with `npm run desktop:dist`. The installer lands in `apps/desktop/release/`.

## Crafting

The **Craft** page is a crafting bench and cost simulator for PoE2 gear. The **Mods** tab lists every prefix and suffix the item can roll with all tiers, item levels and the chance each is the next mod added (click a tier to put it on the item). Star the mods you want and **Goal & odds** ranks every currency, omen and essence by the chance one use finishes the item (or gets it closer) and what that costs on average; goals can be "any 2 of these 3". **Paste item** reads an item copied in game (Ctrl+C), and mods can be fractured or removed by hand. Pick a base and item level, then use currencies, Greater and Perfect currencies, omens, essences and desecration (bones, then pick one of three at the Well of Souls). The history lets you step back and forth. Set the mods you're after and build a recipe: each step can require targets and either repeat (Chaos spam), start over on a new base, or carry on. **Simulate** runs it 200 to 5,000 times and shows the success rate, the median and 90th-percentile cost at current poe.ninja prices, and the average currency used. Crafts can be saved, or shared as a link.

The mod data (which mods roll on which bases, tiers and item levels, essences and desecrated mods) is built from Path of Building Community's PoE2 exports by `node scripts/build-craft-data.mjs` into `apps/web/public/data/craft-poe2.json`. Path of Building is MIT-licensed, and the item data is (c) Grinding Gear Games. GGG doesn't publish spawn weights, so the odds are an estimate: each tier is assumed to be 0.7× as common as the one below it (`WeightModel` in `packages/core/src/crafting.ts`).

## Stash value

The **Stash** page adds up what you own, priced live from poe.ninja, with a total per tab and a history chart (one point an hour). Items come in four ways:

- **Scanned tabs**: open a currency, fragment, essence or other special tab and press "Scan the open tab" in the overlay (or give the web page a screenshot, or paste one). It finds the filled slots, recognises each item by comparing its picture with poe.ninja's, tells Greater and Perfect tiers apart by their II / III mark, and reads the stack counts (Windows' text recognition in the app, a small digit reader on the web). You check the list before it's added; names you correct are remembered for next time, and scanning a tab with the same name replaces it. Everything runs on your machine.
- **Listed items** (desktop app): sign in to pathofexile.com in a window from the app, type your account name, and it reads every item you've listed for sale in the league. GGG's API doesn't offer PoE2 stashes yet, so this uses the trade site the same way the site itself does: the login cookie stays in the app's own browser session and only goes to pathofexile.com, requests follow the site's rate-limit headers, and they carry a User-Agent with the contact you set under Settings → Trade site. The site returns up to 100 listings per search.
- **Copied items**: "Add what I copied" (or tick "Add every item I copy"), or "Add to stash value" in the Ctrl+D price popup.
- **Typed in**: `12 divine`, `40 chaos`, `3x perfect exalted`. Same items stack up.

Uniques and stackables use poe.ninja prices; rares use your asking price when they're listed. Switch to "My asking price" to value listed items at what you're asking.

## Campaign guide

The **Campaign** page has the whole route for Acts I–IV and the Interludes as a checklist: every zone, quest step, boss, permanent reward, visual cue and tip. Filters hide ticked or optional steps (for a second character), cues, tips and league-only notes. Beside it:

- **Permanent rewards** adds up the skill points, spirit, life and resistances you've collected against the total, with a list of every reward step.
- **Run timer** with a split for each act.
- **Right now** shows your area, character level and whether you're over- or under-levelled for it (the experience penalty starts past 3 + level/16).

In the desktop app, Ctrl+Shift+G toggles a small guide (300 px wide) that stays on screen while you play: the zone you're in, its next few steps (click to tick), an over/under-level warning and the next zone. It's its own little window that never takes focus, so the game keeps your keyboard and the guide stays up while you use the other tools. Drag its title bar to move it; the position is remembered. It reads `Client.txt`, so it moves along by itself as you go through the campaign (repeat visits to a town move forward, hideouts and maps are ignored). ⤢ opens the full guide.

**Zone directions.** PoE2 zones pick from a few layout variants, so fixed directions don't exist. Instead, every zone has a line for your own directions, and you can save pictures of its map: open the map (Tab) where the exit is and press **Ctrl+Shift+L** (or 📷 in the small guide). The app snaps the middle of the screen and keeps the last 8 per zone (in the app's data folder). Next time you enter the zone, the small guide shows your directions and saved maps, so you can tell which layout you're in. On the website you can add map screenshots by hand. Each act also links to Mobalytics' pictures of every layout variant.

The route and notes come from the [PoE2 Guide by domistae](https://github.com/domistae/poe2-leveling) (MIT licence, Copyright (c) 2026 domistae). `node scripts/build-campaign-data.mjs [commit]` turns their act pages into `apps/web/public/data/campaign-poe2.json`; our app draws it with its own UI. Corrections are best sent upstream so everyone benefits.

## Data

- Prices: poe.ninja PoE2 API (`/poe2/api/economy/exchange/...` for exchange items, `/poe2/api/economy/stash/...` for uniques), in Divine Orbs, cached for 10 minutes.
- Campaign route: [domistae/poe2-leveling](https://github.com/domistae/poe2-leveling), MIT.
- Regex mod lists in `packages/core/src/mods.ts` are a hand-written starter set and need checking against the game. They'll be generated from the official trade stats data in phase 2.
