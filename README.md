# POE Navigator

A Path of Exile 2 companion toolkit: live economy prices, a market heatmap, trade-opportunity finder, stash-search regex builders, a pasted-item price checker and a loot filter editor with price-based auto tiers. Planned next: price checking, crafting, planners, loot filters and a Windows overlay app. See `PLAN.md`.

POE Navigator is a fan project and is not affiliated with or endorsed by Grinding Gear Games.

## Layout

| Path | What |
| --- | --- |
| `packages/core` | Shared, framework-free logic: poe.ninja normalisation, flipping and market signals, treemap layout, regex builder, mod lists, item-text parser, price matching, loot filter parse/serialise/auto-tiers. Unit tested. |
| `apps/server` | Small Hono server. Proxies and caches poe.ninja (it sends no CORS headers) and serves the built web app. |
| `apps/web` | React + Vite front end. |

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

## Data

- Prices: poe.ninja PoE2 API (`/poe2/api/economy/exchange/...` for exchange items, `/poe2/api/economy/stash/...` for uniques), in Divine Orbs, cached for 10 minutes.
- Regex mod lists in `packages/core/src/mods.ts` are a hand-written starter set and need checking against the game. They'll be generated from the official trade stats data in phase 2.
