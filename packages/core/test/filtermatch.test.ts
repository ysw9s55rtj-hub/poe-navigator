import { describe, expect, it } from "vitest";
import { filterCatalog, filterClasses, matchFilter, matchScannedText, parseClientLog, parseFilter } from "../src/index.ts";

const F = parseFilter(`
Show # tag stacks
    Class == "Stackable Currency"
    StackSize >= 10
    SetBorderColor 255 255 255 255
    Continue

Show # top currency
    Class == "Stackable Currency"
    BaseType == "Divine Orb" "Perfect Exalted Orb"
    SetTextColor 255 0 0 255
    SetBackgroundColor 255 255 255 255
    SetFontSize 45

Hide # low currency late
    Class == "Stackable Currency"
    BaseType == "Orb of Transmutation"
    AreaLevel >= 65

Show # gear
    Class "Boots"
    Rarity >= Rare
    SetTextColor 255 255 119 255

Show # needs mods
    HasExplicitMod "of the Whale"
    SetFontSize 20
`);

describe("filter matching", () => {
  it("picks the first matching block and stops", () => {
    const m = matchFilter(F, { baseType: "Divine Orb", itemClass: "Stackable Currency" });
    expect(m.label).toBe("top currency");
    expect(m.style.text).toEqual({ r: 255, g: 0, b: 0, a: 255 });
    expect(m.style.border).toBeUndefined();
  });
  it("carries style through Continue blocks", () => {
    const m = matchFilter(F, { baseType: "Divine Orb", itemClass: "Stackable Currency", stackSize: 20 });
    expect(m.blocks).toEqual([0, 1]);
    expect(m.style.border).toEqual({ r: 255, g: 255, b: 255, a: 255 });
    expect(m.style.fontSize).toBe(45);
  });
  it("uses area level", () => {
    const item = { baseType: "Orb of Transmutation", itemClass: "Stackable Currency" };
    expect(matchFilter(F, item, { areaLevel: 30 }).visibility).toBe("Show");
    expect(matchFilter(F, item, { areaLevel: 70 }).visibility).toBe("Hide");
  });
  it("handles rarity operators and substring class", () => {
    expect(matchFilter(F, { baseType: "Sekhema Sandals", itemClass: "Boots", rarity: "Unique" }).label).toBe("gear");
    expect(matchFilter(F, { baseType: "Sekhema Sandals", itemClass: "Boots", rarity: "Magic" }).block).toBeUndefined();
  });
  it("never matches conditions it can't know", () => {
    expect(matchFilter(F, { baseType: "Ruby Ring", itemClass: "Rings" }).block).toBeUndefined();
  });
  it("lists items and classes", () => {
    const c = filterCatalog(F);
    expect(c.map((x) => x.baseType)).toEqual(["Divine Orb", "Orb of Transmutation", "Perfect Exalted Orb"]);
    expect(c[0].itemClass).toBe("Stackable Currency");
    expect(filterClasses(F)).toEqual(["Boots", "Stackable Currency"]);
  });
});

describe("loot scan", () => {
  const names = ["Chaos Orb", "Greater Chaos Orb", "Perfect Chaos Orb", "Divine Orb", "Orb of Annulment", "Sekhema Sandals", "Exalted Orb"];
  it("reads stacks, merged lines and OCR slips", () => {
    const got = matchScannedText(
      ["20X ORB OF ANNULMENT", "20x Greater Chaos Orb", "3x Perfect Chaos 0rb", "10X DIVINE ORB  Sekhema Sandals", "Scanning visible loot", "x"],
      names,
    );
    expect(got.map((g) => [g.baseType, g.stackSize])).toEqual([
      ["Orb of Annulment", 20],
      ["Greater Chaos Orb", 20],
      ["Perfect Chaos Orb", 3],
      ["Sekhema Sandals", undefined],
      ["Divine Orb", 10],
    ]);
  });
});

describe("client log", () => {
  it("finds the latest area and level", () => {
    const log = [
      '2026/11/28 10:00:00 123 [DEBUG Client 1] Generating level 12 area "G1_4" with seed 1',
      "2026/11/28 10:00:02 123 [INFO Client 1] : You have entered Clearfell.",
      '2026/11/28 11:00:00 123 [DEBUG Client 1] Generating level 51 area "G3_town" with seed 2',
      "2026/11/28 11:00:02 123 [INFO Client 1] : You have entered Whakapanu Island.",
    ].join("\n");
    expect(parseClientLog(log)).toEqual({ level: 51, id: "G3_town", name: "Whakapanu Island" });
  });
});
