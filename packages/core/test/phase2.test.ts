import { describe, it, expect } from "vitest";
import {
  parseItemText, priceCheck, parseFilter, serializeFilter, getStyle, setStyle, conditionValues,
  buildAutoTiers, applyAutoTiers, AUTO_START, AUTO_END, type Overview,
} from "../src/index.ts";

const CURRENCY = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 3/20
--------
Randomises the numeric values of the random modifiers on an item
--------
Right click this item then left click on a magic, rare or unique item to apply it.`;

const UNIQUE = `Item Class: Body Armours
Rarity: Unique
Tabula Rasa
Garment
--------
Requires: Level 10
--------
Item Level: 72
--------
+10 to maximum Life (implicit)
--------
Has 6 Sockets
50% increased Experience gain
--------
Every journey begins with a blank page.
--------
Corrupted`;

const GEM = `Item Class: Uncut Skill Gems
Rarity: Currency
Uncut Skill Gem
--------
Level: 19
--------
Use to create a Skill Gem.`;

const RARE = `Item Class: Rings
Rarity: Rare
Doom Loop
Ruby Ring
--------
Item Level: 81
--------
+25% to Fire Resistance (implicit)
--------
+80 to maximum Life
+30% to Cold Resistance (rune)`;

describe("item text parser", () => {
  it("parses stackable currency", () => {
    const p = parseItemText(CURRENCY)!;
    expect(p.rarity).toBe("Currency");
    expect(p.name).toBe("Divine Orb");
    expect(p.stackSize).toBe(3);
    expect(p.maxStackSize).toBe(20);
    expect(p.mods).toEqual([]); // help text is not a mod
  });
  it("parses uniques: name, base, requirements, mods, corruption, and skips flavour text", () => {
    const p = parseItemText(UNIQUE)!;
    expect([p.name, p.baseType, p.itemLevel, p.corrupted]).toEqual(["Tabula Rasa", "Garment", 72, true]);
    expect(p.requirements.Level).toBe("10");
    expect(p.mods).toEqual([
      { text: "+10 to maximum Life", kind: "implicit" },
      { text: "Has 6 Sockets", kind: "explicit" },
      { text: "50% increased Experience gain", kind: "explicit" },
    ]);
  });
  it("parses gem level and tagged mods", () => {
    expect(parseItemText(GEM)!.gemLevel).toBe(19);
    const r = parseItemText(RARE)!;
    expect(r.mods.map((m) => m.kind)).toEqual(["implicit", "explicit", "rune"]);
  });
  it("handles Windows line endings and rejects non-items", () => {
    expect(parseItemText(CURRENCY.replace(/\n/g, "\r\n"))!.stackSize).toBe(3);
    expect(parseItemText("hello world")).toBeUndefined();
    expect(parseItemText("")).toBeUndefined();
  });
});

const ov = (category: string, items: Partial<Overview["items"][0]>[]): Overview => ({
  league: "L", category, primary: "divine", rates: { divine: 1, chaos: 8 }, fetchedAt: "",
  items: items.map((i, k) => ({ id: String(k), name: "", category, value: 0, sparkline: [], lowConfidence: false, ...i })),
});
const OVS = [
  ov("Currency", [{ name: "Divine Orb", value: 1 }, { name: "Chaos Orb", value: 0.125 }]),
  ov("UncutGems", [{ name: "Uncut Skill Gem (Level 19)", value: 0.5 }, { name: "Uncut Skill Gem (Level 20)", value: 2 }]),
  ov("UniqueArmours", [
    { name: "Tabula Rasa", baseType: "Garment", value: 3, listings: 1000 },
    { name: "Tabula Rasa", baseType: "Runeforged Garment", value: 45, listings: 20 },
  ]),
];

describe("price check", () => {
  it("prices a currency stack", () => {
    const r = priceCheck(parseItemText(CURRENCY)!, OVS);
    expect(r.match?.item.name).toBe("Divine Orb");
    expect(r.total).toBe(3);
  });
  it("matches uniques by name and base, listing other bases as variants", () => {
    const r = priceCheck(parseItemText(UNIQUE)!, OVS);
    expect(r.match?.item.value).toBe(3);
    expect(r.match?.how).toBe("name+base");
    expect(r.variants.map((v) => v.item.baseType)).toEqual(["Runeforged Garment"]);
  });
  it("matches levelled gems, and offers nearest levels when the exact one is missing", () => {
    expect(priceCheck(parseItemText(GEM)!, OVS).match?.item.value).toBe(0.5);
    const r = priceCheck(parseItemText(GEM.replace("Level: 19", "Level: 18"))!, OVS);
    expect(r.match).toBeUndefined();
    expect(r.variants[0].item.name).toBe("Uncut Skill Gem (Level 19)");
  });
  it("explains that rares need the trade API", () => {
    const r = priceCheck(parseItemText(RARE)!, OVS);
    expect(r.match).toBeUndefined();
    expect(r.reason).toMatch(/trade/);
  });
});

const FILTER = `# My filter
# section: currency
Show # Divines
    BaseType == "Divine Orb" "Mirror of Kalandra"
    SetFontSize 45
    SetTextColor 255 0 0 255
    PlayAlertSound 6 300
    Continue

Hide
    Rarity Normal Magic
    AreaLevel >= 65 # endgame only

# end`;

describe("loot filter", () => {
  it("parses blocks, labels, conditions and comments", () => {
    const f = parseFilter(FILTER);
    expect(f.blocks.length).toBe(2);
    expect(f.blocks[0].leading).toEqual(["My filter", "section: currency"]);
    expect(f.blocks[0].label).toBe("Divines");
    expect(conditionValues(f.blocks[0].lines[0])).toEqual(["Divine Orb", "Mirror of Kalandra"]);
    expect(f.blocks[1].lines[1].comment).toBe("endgame only");
    expect(f.trailing).toEqual(["end"]);
  });
  it("round-trips", () => {
    const once = serializeFilter(parseFilter(FILTER));
    expect(serializeFilter(parseFilter(once))).toBe(once);
    expect(once).toContain('    BaseType == "Divine Orb" "Mirror of Kalandra"');
  });
  it("reads and rewrites styles, keeping Continue last", () => {
    const b = parseFilter(FILTER).blocks[0];
    const s = getStyle(b);
    expect(s.fontSize).toBe(45);
    expect(s.text).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(s.sound).toEqual({ id: "6", volume: 300 });
    const nb = setStyle(b, { ...s, fontSize: 40, beam: "Red" });
    expect(nb.lines.map((l) => l.keyword)).toEqual(["BaseType", "SetFontSize", "SetTextColor", "PlayAlertSound", "PlayEffect", "Continue"]);
  });
  it("builds price tiers and replaces an earlier generated section", () => {
    const auto = buildAutoTiers(OVS);
    const text = serializeFilter({ blocks: auto, trailing: [] });
    expect(text).toContain(AUTO_START);
    expect(text).toContain('BaseType == "Divine Orb"');
    expect(text).toMatch(/Rarity Unique\n\s+BaseType == "Garment" "Runeforged Garment"|Runeforged Garment/);
    expect(text).not.toContain("Uncut Skill Gem"); // levelled items can't be told apart by BaseType
    const f1 = applyAutoTiers(parseFilter(FILTER), auto);
    const f2 = applyAutoTiers(parseFilter(serializeFilter(f1)), buildAutoTiers(OVS));
    expect(f2.blocks.length).toBe(f1.blocks.length);
    expect(f2.blocks.filter((b) => b.label === AUTO_END).length).toBe(1);
    expect(f2.blocks[f2.blocks.length - 2].leading).toEqual(["My filter", "section: currency"]);
  });
});

import { applyOverrides, OVERRIDE_START, OVERRIDE_END } from "../src/index.ts";
describe("override layer", () => {
  it("puts hides and styles above everything, and re-applying replaces them", () => {
    const base = applyAutoTiers(parseFilter(FILTER), buildAutoTiers(OVS));
    const ov = [
      { baseType: "Orb of Alchemy", action: "hide" as const },
      { baseType: "Orb of Annulment", action: "style" as const, style: { fontSize: 36, background: { r: 200, g: 0, b: 0, a: 255 } } },
    ];
    const f1 = applyOverrides(base, ov);
    expect(f1.blocks[0].visibility).toBe("Hide");
    expect(f1.blocks[0].leading).toContain(OVERRIDE_START);
    expect(getStyle(f1.blocks[1]).background).toEqual({ r: 200, g: 0, b: 0, a: 255 });
    const f2 = applyOverrides(parseFilter(serializeFilter(f1)), ov.slice(0, 1));
    expect(f2.blocks.filter((b) => b.label === OVERRIDE_END).length).toBe(1);
    expect(f2.blocks.length).toBe(f1.blocks.length - 1);
    // auto tiers refresh stays below the overrides
    const f3 = applyAutoTiers(f2, buildAutoTiers(OVS));
    expect(f3.blocks[0].visibility).toBe("Hide");
    expect(f3.blocks.length).toBe(f2.blocks.length);
  });
});
