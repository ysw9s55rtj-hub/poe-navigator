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
