# POE Navigator

A personal Path of Exile 2 toolkit: live economy prices, a price checker for any item, stash value, a crafting bench with an exact best-route solver, a build planner that shows what any item changes in your Path of Building build, a campaign guide, stash-search regex builders, a loot filter editor and a Windows overlay that brings these into the game.

> **This is a personal project, built for one player's own use.** It isn't a product, isn't offered to other players and has no support. The code is public so the tool can update itself and so its trade-site requests can point somewhere that explains them (see [Trade site use](#trade-site-use)). If you've arrived here from a request in your logs, the next section is for you. See also the [Disclaimer](#disclaimer).


## Trade site use

The desktop app makes a small number of requests to pathofexile.com's trade site on behalf of its one user:

- **Price checks** (Ctrl+D on a rare or unique): one search for the item's base and the mods the user ticked, then one fetch of the cheapest listings. These only happen when the user presses the key, never in the background.
- **Listed items** (Stash page, on request): reads the user's own listings.
- **The stat list** (`/api/trade2/data/stats`): fetched at most once a day.

Every request follows the rate-limit headers the site sends back, keeping a request of headroom in every window. If the site asks it to slow down (429), it waits as long as asked. If the site refuses it (403), it stops making requests for the rest of the session. Requests identify themselves with the User-Agent `poe-navigator/<version> (+https://github.com/ysw9s55rtj-hub/poe-navigator)`, which points to this page. Anyone at Grinding Gear Games with a concern can open an issue on this repository, and the feature will be changed or switched off.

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
| Ctrl+D | Copies the item under the cursor and shows its price next to it. Rares, magic items and unpriced items get a trade-site search with their mods to tick. The popup never takes focus, so you can check the next item straight away |
| Ctrl+Shift+C | Copies the item under the cursor and shows every stat that changes if you wear it instead of what your active build has in that slot (see [Build planner](#build-planner)) |
| Ctrl+Shift+R | Prices everything on screen: reads the item names in Ritual favours, reward choices (rune rewards, for example), vendors or a stash tab, and lists them by value with a total (press again to close) |
| Ctrl+Shift+E / F3 / Shift+Space / Ctrl+Shift+F | Economy / Invest / Regex / Loot filter |
| Ctrl+Shift+G | Small in-game campaign guide (press again to hide) |
| Ctrl+Shift+A | Adds a screenshot of the atlas to the atlas map. Hover a node first and its tooltip (name, biome, tier) is read too |
| Shift+1…8 | Pastes saved regex search 1–8 into the game's search box |
| Esc | Closes the overlay |

Only the launcher hotkey works everywhere. The others are registered only while Path of Exile 2 is the window in front, so Shift+1 still types `!` in other apps. Hotkeys can be changed under the tray icon's Settings. The loot filter panel (Ctrl+Shift+F) docks on the right so the ground stays visible. **Scan loot** reads the item labels on screen with Windows' built-in text recognition (holding Alt so every label shows), and each item is drawn the way your filter shows it. Click one to restyle or hide it for this filter or for all filters. Area level comes from the game's `Client.txt`. Changes save automatically to `Documents/My Games/Path of Exile 2/POE Navigator.filter`. Pin the panel to keep it open while you play.

Build it locally on Windows with `npm run desktop:dist`. The installer lands in `apps/desktop/release/`.

## Crafting

The **Craft** page is a crafting bench and cost simulator for PoE2 gear. The **Mods** tab lists every prefix and suffix the item can roll with all tiers, item levels and the chance each is the next mod added (click a tier to put it on the item). Star the mods you want and **Goal & odds** ranks every currency, omen and essence by the chance one use finishes the item (or gets it closer) and what that costs on average; goals can be "any 2 of these 3". **Paste item** reads an item copied in game (Ctrl+C), and mods can be fractured or removed by hand. Pick a base and item level, then use currencies, Greater and Perfect currencies, omens, essences and desecration (bones, then pick one of three at the Well of Souls). The history lets you step back and forth. Set the mods you're after and build a recipe: each step can require targets and either repeat (Chaos spam), start over on a new base, or carry on. **Simulate** runs it 200 to 5,000 times and shows the success rate, the median and 90th-percentile cost at current poe.ninja prices, and the average currency used. Crafts can be saved, or shared as a link.

The mod data (which mods roll on which bases, tiers and item levels, essences and desecrated mods) is built from Path of Building Community's PoE2 exports by `node scripts/build-craft-data.mjs` into `apps/web/public/data/craft-poe2.json`. Path of Building is MIT-licensed, and the item data is (c) Grinding Gear Games. GGG doesn't publish spawn weights, so the odds are an estimate: each tier is assumed to be 0.7× as common as the one below it (`WeightModel` in `packages/core/src/crafting.ts`).

## Build planner

The **Build** page imports a Path of Building (PoE2) build: paste the code from PoB's Import/Export tab, a saved build's XML, or a pobb.in or pastebin.com link. It shows the numbers PoB saved with the build (DPS per skill, life, energy shield, mana, spirit, armour, evasion, effective hit pool, max hits, resistances with cap and overcap, attributes against requirements), the gear in every slot with its mods, the skill groups and the notes. Builds are kept in the browser (or the app), and the one you pick is the active build.

**Compare an item.** Paste an item copied in game on the page, or press **Ctrl+Shift+C** over an item in the desktop app. You get every stat that changes if it replaces what the build wears in that slot: attributes, life, mana and energy shield, armour and evasion, each resistance (capped at the build's real maximum, with a warning when one drops below the cap or loses its overcap), spirit (with a warning if your reservations no longer fit), movement speed, effective hit pool and max hit per damage type, weapon DPS, and every other mod gained, lost or changed. Rings can be compared against either ring slot, and a two-hander also counts the off-hand it pushes out. Level and attribute requirements are checked.

How the numbers are made, so you can judge them: the item's own armour, evasion, energy shield and weapon damage come from its tooltip, or from its base plus local mods for gear in the PoB build (base stats from Path of Building's data, built by `node scripts/build-base-data.mjs` into `apps/web/public/data/bases-poe2.json`). Build totals start from PoB's saved numbers and add the difference, scaled by the passive tree's "% increased" that PoB also saves. Other multipliers aren't known outside PoB, so those totals are marked ≈. Damage mods other than the weapon's own are listed, not simulated. For exact DPS and EHP, Path of Building is the reference. The code is in `packages/core/src/pob.ts` and `buildswap.ts`, with tests.

**Look up a character.** poe.ninja's API documentation says its character and build endpoints are internal and not for other tools, so we don't read them. Instead, type an account and character, and the page opens the character on poe.ninja, where its Path of Building button copies the code to paste back in. GGG's official API can return your own characters once an OAuth app is registered for this tool, which would make this one click.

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

## Atlas map

The **Atlas** page (also in the overlay's launcher) stitches screenshots of the endgame atlas into one map you can pan and zoom, and marks every node on it:

- **Stitching.** Take shots while moving the view around, each overlapping another by about a third. Zoom doesn't have to match: the atlas is a tilted 3D view, so shots are lined up with a full perspective transform. Corner points with binary descriptors suggest how two shots might line up, small patches of one shot are then found in the other, and RANSAC keeps the transform most patches agree on. Each shot is placed through its strongest link (a maximum spanning tree) and the HUD is left out. A shot that overlaps nothing yet waits until one in between links it up.
- **Nodes and icons.** Green markers are completed maps, blue ones can be run. Content icons are found by their round metal rim and recognised by colour: Delirium, Corruption and the map boss were confirmed from in-game tooltips; the others are named by how they look ("Blue orb", "Two figures" …) until you rename them. If an icon is recognised wrongly, pick the right kind on that node and similar icons follow.
- **Tooltips.** With Ctrl+Shift+A in the desktop app, Windows' text recognition reads the tooltip of the node under the mouse, so the node gets its name, biome, waystone tier and content lines, and the tooltip box is left out of the map.
- **Search and bookmarks.** Search by name, biome, tier (`t15`), status, icon, tag or note. Click a node to name it, bookmark it (★), tag it or write notes; double-click anywhere to drop a pin. The list puts bookmarks and named nodes first.

Shots are kept in the browser's storage (IndexedDB) on this computer, and newer shots update node status. Nodes with no marker colour and no icon (locked, far-away nodes) aren't found yet.

## Data

- Prices: poe.ninja PoE2 API (`/poe2/api/economy/exchange/...` for exchange items, `/poe2/api/economy/stash/...` for uniques), in Divine Orbs, cached for 10 minutes.
- Mod data for crafting, and item base stats for the build planner: Path of Building Community's PoE2 exports (MIT).
- Builds: Path of Building codes you paste, or pobb.in / pastebin.com links (fetched by the local server from those two sites only).
- Waystone, tablet and relic mods for the regex builders: generated from RePoE's PoE2 data by `scripts/build-regex-data.mjs`.
- Campaign route: [domistae/poe2-leveling](https://github.com/domistae/poe2-leveling) (MIT).
- Trade searches: the official trade site, as described in [Trade site use](#trade-site-use).

## Credits and thanks

This tool stands on other people's work, and it wouldn't exist without them:

- **Grinding Gear Games**, for Path of Exile 2 and for the trade site. All game data, names and item art are theirs.
- **[poe.ninja](https://poe.ninja)** (Rasmus Kristensen), for the economy data behind every price here, which makes most of this toolkit possible.
- **[Path of Building Community](https://github.com/PathOfBuildingCommunity)**, whose MIT-licensed PoE2 data the crafting bench and the build planner's item bases are built on, and whose build format the planner imports. PoB stays the reference for exact build calculations.
- **[RePoE](https://github.com/repoe-fork)** maintainers, for the PoE2 game data exports used for the regex mod lists.
- **[domistae](https://github.com/domistae/poe2-leveling)**, for the campaign route and notes (MIT, Copyright (c) 2026 domistae).
- **[Mobalytics](https://mobalytics.gg/poe-2)**, whose campaign layout guides the zone directions link to.
- **[Grandmask20's the-grand-project](https://github.com/Grandmask20/the-grand-project)**, whose atlas stitcher gave us the idea for the atlas map. Ours is written from scratch in TypeScript; no code was copied.
- The authors of the community overlays, crafting calculators and atlas tools whose ideas shaped this one. No code was copied from them, but the ideas are theirs, and the PoE community is better for their work.
- Windows' built-in text recognition (Windows.Media.Ocr) reads item labels, stash counts and Ritual favours.

Thank you all.

## Disclaimer

This is a free, unofficial, fan-made tool maintained by a single person as a hobby. It is not affiliated with, endorsed by, or sponsored by Grinding Gear Games. Path of Exile and Path of Exile 2 are © Grinding Gear Games. All trademarks, product names, screenshots, in-game terminology and game content are the property of their respective owners.

Everything here is shared as-is, without warranty of any kind. Prices, odds and guides may be incomplete, out of date, or simply wrong. No liability is accepted for any in-game decisions made on the basis of this tool. Use your own judgement and check the in-game tooltips and PoE2DB.
