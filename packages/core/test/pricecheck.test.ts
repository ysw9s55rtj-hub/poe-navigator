import { describe, it, expect } from "vitest";
import { parseItemText, priceCheck, priceScreenText, tradeMods, tradeSearchUrl, tradeStatIndex, type Overview } from "../src/index.ts";

const ov = (category: string, items: Partial<Overview["items"][0]>[]): Overview => ({
  league: "L", category, primary: "divine", rates: { divine: 1 }, fetchedAt: "",
  items: items.map((i, k) => ({ id: String(k), name: "", category, value: 0, sparkline: [], lowConfidence: false, ...i })),
});
const OVS = [
  ov("Currency", [{ name: "Divine Orb", value: 1 }, { name: "Exalted Orb", value: 0.01 }]),
  ov("Ritual", [{ name: "Omen of Light", value: 2.5 }, { name: "Omen of Whittling", value: 0.4 }]),
  ov("UniqueAccessories", [
    { name: "Bursting Decay", baseType: "Ruby Ring", value: 0.2 },
    { name: "Venopuncture", baseType: "Iron Ring", value: 0.1 },
    { name: "Blackheart", baseType: "Iron Ring", value: 0.3 },
  ]),
];

const UNID = (base: string) => `Item Class: Rings
Rarity: Unique
${base}
--------
Item Level: 80
--------
Unidentified`;

const RARE = `Item Class: Body Armours
Rarity: Rare
Doom Shell
Plate Vest
--------
Item Level: 81
--------
+80 to maximum Life
45% increased Armour
+30% to Cold Resistance (rune)`;

const STATS = {
  result: [
    { id: "explicit", label: "Explicit", entries: [
      { id: "explicit.stat_life", text: "+# to maximum Life", type: "explicit" },
      { id: "explicit.stat_armour", text: "#% increased Armour", type: "explicit" },
      { id: "explicit.stat_armour_local", text: "#% increased Armour (Local)", type: "explicit" },
    ] },
    { id: "rune", label: "Rune", entries: [{ id: "rune.stat_cold", text: "+#% to Cold Resistance", type: "rune" }] },
  ],
};

describe("price check: more than currency", () => {
  it("prices an unidentified unique when only one unique has that base", () => {
    const r = priceCheck(parseItemText(UNID("Ruby Ring"))!, OVS);
    expect(r.match?.item.name).toBe("Bursting Decay");
    expect(r.match?.how).toBe("base");
  });
  it("lists the candidates for an unidentified unique on a shared base", () => {
    const r = priceCheck(parseItemText(UNID("Iron Ring"))!, OVS);
    expect(r.match).toBeUndefined();
    expect(r.variants.map((v) => v.item.name)).toEqual(["Blackheart", "Venopuncture"]);
    expect(r.trade).toBe(true);
  });
  it("sends rares to a trade search with their mods matched to trade stats", () => {
    const p = parseItemText(RARE)!;
    expect(priceCheck(p, OVS).trade).toBe(true);
    const mods = tradeMods(p, tradeStatIndex(STATS));
    expect(mods.map((m) => m.statId)).toEqual(["explicit.stat_life", "explicit.stat_armour_local", "rune.stat_cold"]);
    expect(mods.map((m) => m.on)).toEqual([true, true, false]);
    expect(mods[0].min).toBe(68);
    const url = tradeSearchUrl(p, "Runes of Aldur", mods);
    expect(url.startsWith("https://www.pathofexile.com/trade2/search/poe2/Runes%20of%20Aldur?q=")).toBe(true);
    const q = JSON.parse(decodeURIComponent(url.split("?q=")[1]));
    expect(q.query.type).toBe("Plate Vest");
    expect(q.query.stats[0].filters).toEqual([{ id: "explicit.stat_life", value: { min: 68 } }, { id: "explicit.stat_armour_local", value: { min: 38 } }]);
    expect(q.query.filters.type_filters.filters.rarity.option).toBe("nonunique");
  });
  it("still builds a search without the stat list", () => {
    const p = parseItemText(RARE)!;
    const mods = tradeMods(p, tradeStatIndex(undefined));
    expect(mods.every((m) => !m.on)).toBe(true);
    const q = JSON.parse(decodeURIComponent(tradeSearchUrl(p, "Standard", mods).split("?q=")[1]));
    expect(q.query.stats).toBeUndefined();
  });
});

describe("pricing the Ritual altar", () => {
  it("prices the favours read off the screen, best first", () => {
    const lines = ["Favours", "Omen of Whittling", "Omen of Light 840", "Exalted Orb", "Defer 120 Tribute", "Omen of Lighf"];
    const r = priceScreenText(lines, OVS);
    expect(r.map((x) => [x.name, x.count])).toEqual([["Omen of Light", 2], ["Omen of Whittling", 1], ["Exalted Orb", 1]]);
  });
});
