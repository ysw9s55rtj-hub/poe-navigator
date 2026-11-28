# POE Navigator: build plan

Our own Path of Exile 2 toolkit, with our own name, design and code. It covers the functionality of poe2mt.com, including everything that site puts behind paid tiers. Nothing in ours is paywalled unless you decide otherwise.

Data sources: poe.ninja (prices, per league, hourly), the official trade site (live listings for price checks), and the game's own data (trees, mods, runes).

## Phase 1: Web toolkit
- Economy browser: league picker, every category (currency, Vaal currency, essences, runes, soul cores, idols, uncut gems, lineage supports, fragments, tablets, Expedition, Verisium, alloys, Delirium, Breach, Ritual, Abyss, uniques by slot), item and unique rankings, Divine/Chaos/Exalted price reference.
- **Price heatmap** of poe.ninja data *(their Tier 2)*.
- **Regex builders for waystones, tablets and relics** *(their Tier 1)*, plus general stash/vendor regex.
- Reference pages: Expedition runes tier list, rumours and Grand Expedition modifiers; Trial of the Sekhemas boons, afflictions, rooms and relics.
- **Currency flipping analysis**: opportunity, liquidity, price movement and profit *(their Tier 3)*, as a web page first.

## Phase 2: Price checker and crafting
- Paste item text, get matching trade listings and an estimated value.
- **Compare item** against a loaded build: stat and requirement changes *(their Tier 3)*.
- **Quick upgrade search**: profile-based, trade-aware upgrade search *(their Tier 3)*.
- **Instilling calculator** with automatic stash values *(automatic values are their Tier 1)*.
- **Crafting simulator** *(their Tier 2)*, plus community crafts (browse, rate, replay).

## Phase 3: Planners and loot filters
- Passive skill tree planner and atlas tree planners (Atlas, Breach, Delirium, Ritual, Expedition, Abyss and the rest).
- Build planner with Path of Building import.
- Loot filter editor.
- **Master loot filter** *(their Tier 2)* and **automated filter tiers updated hourly from prices** *(their Tier 3)*.

## Phase 4: Windows desktop overlay app
Hotkey overlays over the game, reusing the phase 1 to 3 code:
- Free-tier overlays: price checker, item info, rune rewards, stash overlay, trade links, regex overlay, instilling, notes, whiteboard, keyboard layout, class/ascendancy picker, speedrun timer with splits, PoB import, tips, favourites, UI customisation.
- **Economy overlay** *(their Tier 1)*.
- **Inventory/stash value overlay**, league-aware *(their Tier 1)*.
- **Ritual loot overlay** *(their Tier 1)*.
- **Campaign overlay** *(their Tier 1)*.
- **Well of Souls overlay** *(their Tier 1; needs research into exactly what it shows)*.
- **Currency flipping, quick upgrade and compare item overlays** *(their Tier 3)*.

## Open items
- **MTX hideout downloads** *(their Tier 3)*: these are hideout files someone has to make. We can build a hideout library and importer, but we'd need our own content or community uploads.
- Community features (service board, player cards, trust, leaderboards) need accounts and a server. I suggest we leave them until after phase 4.
- Phase 4 can only be tested on Windows, so I'll need you to run test builds.

## From the feature walkthrough video: match it, then beat it

What the video shows, and how ours goes further. ✅ = already built.

| Their feature | Ours |
| --- | --- |
| Economy overlay with search and categories ✅ | Same, plus the heatmap and movement views. Next: **"hold, don't sell" early-league investment list**, ranked by how much each item historically gains after week one. We publish the rule behind it rather than a black box. |
| Ctrl+C in game shows price + 7-day chart (also in the Ritual deferral tab) ✅ on web (paste) | Overlay version in phase 4. Also shows **liquidity and confidence**, alternative bases, corruption warnings, and a "defer or take" hint for Ritual. |
| Price check a rare (ring ≈ 700 div) | Phase 2b (trade API). Better: list the **comparable sold/listed items** we based the estimate on, not just a number. |
| Investment tab: risk (VaR), liquidity, confidence interval, relative strength, 30 days | Same metrics, computed in the open in `packages/core` with unit tests, plus **position sizing** ("with 50 div, how much can you move without shifting the price") and alerts on breakouts. |
| Builder: poe.ninja character lookup, PoB import, patch picker, tree, gems, calcs, config | Phase 3. Better: Ctrl+Shift+C an item to swap it in shows **every stat delta** (DPS, EHP, resists, spirit, attribute requirements), not just what breaks. Plus written build guides with notes per gem/item (theirs is "coming later"). |
| Loot filter overlay: scan the ground, one click to hide or restyle, switch filters | Web editor ✅ and price tiers ✅. Next: **one-click hide/restyle by item name**, and an overlay in phase 4. |
| Master filter: overrides applied on top of any filter (e.g. NeverSink tiers) | **Override layer** kept separately from the base filter, so updating NeverSink never loses your changes. Shows a diff before applying. |
| Crafting simulator: bases, currency, omens, desecration, fracturing, "simulate N times → median cost", notes, replay, recovery branches, community crafts with ratings | Phase 2. Better: **exact probabilities** where the maths allows it (not only Monte Carlo), cost in div from live prices, and a "cheapest path to this target" search. Community crafts later (needs a server). |
| Regex presets bound to Shift+1…4, rename/save presets | Named presets ✅ partly (per-type saved state). Next: unlimited named presets, then hotkeys in the overlay. |
| Campaign vendor regex per act (movement speed tiers, minion/cast speed) | Next: **vendor regex builder** with per-act presets. |
| Ctrl+E price check from a regex result (tablet ≈ 20 div) | Overlay, phase 4. |
| F6 Rune reward panel: scan options and show prices | Overlay, phase 4 (screen reading). |
| In-app guide for every tool | Inline help on every page and overlay. |
| Patreon tiers, vouchers, trials | Not needed: everything is free. |
