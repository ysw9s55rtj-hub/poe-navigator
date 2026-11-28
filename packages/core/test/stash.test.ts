import { describe, expect, it } from "vitest";
import { addEntry, addSnapshot, entriesFromTrade, parseQuickAdd, parseItemText, entryFromParsed, rateLimitWait, summariseStash, valueStash, currencyValue, type Overview, type StashEntry } from "../src/index.ts";

const item = (name: string, value: number, extra: object = {}) => ({ id: name.toLowerCase().replace(/\W+/g, "-"), name, category: "x", value, sparkline: [], lowConfidence: false, ...extra });
const OV: Overview[] = [
  { league: "L", category: "Currency", primary: "divine", rates: { divine: 1, exalted: 500, chaos: 8 }, fetchedAt: "",
    items: [{ ...item("Divine Orb", 1), id: "divine" }, { ...item("Exalted Orb", 0.002), id: "exalted" }, { ...item("Chaos Orb", 0.125), id: "chaos" }] },
  { league: "L", category: "UniqueArmours", primary: "divine", rates: {}, fetchedAt: "", items: [item("Headhunter", 40, { baseType: "Heavy Belt" })] },
];
const e = (x: Partial<StashEntry>): StashEntry => ({ id: x.name ?? "id", source: "manual", name: "?", stackSize: 1, addedAt: 0, ...x });

describe("stash value", () => {
  it("values stacks, uniques and listings", () => {
    const v = valueStash([
      e({ name: "Divine Orb", stackSize: 3 }),
      e({ id: "c", name: "Chaos Orb", stackSize: 16, source: "copy" }),
      e({ id: "hh", name: "Headhunter", baseType: "Heavy Belt", rarity: "Unique", source: "trade", listed: { amount: 45, currency: "divine" } }),
      e({ id: "r", name: "Doom Grip", baseType: "Gloves", rarity: "Rare", source: "trade", listed: { amount: 500, currency: "exalted" }, tab: "Sell" }),
      e({ id: "x", name: "Mystery", rarity: "Rare", source: "copy" }),
    ], OV);
    expect(v.map((x) => [x.value, x.basis])).toEqual([[3, "market"], [2, "market"], [40, "market"], [1, "listing"], [undefined, "none"]]);
    const s = summariseStash(v);
    expect(s.total).toBe(46);
    expect(s.unpriced).toBe(1);
    expect(s.bySource.trade).toBe(41);
    expect(s.byTab[0]).toEqual({ tab: "Listed", value: 40, count: 1 });
    expect(valueStash([e({ name: "Headhunter", baseType: "Heavy Belt", rarity: "Unique", listed: { amount: 45, currency: "divine" } })], OV, "listing")[0].value).toBe(45);
  });
  it("converts trade currency codes", () => {
    expect(currencyValue("exalted", OV)).toBe(0.002);
    expect(currencyValue("divine", OV)).toBe(1);
    expect(currencyValue("nope", OV)).toBeUndefined();
  });
  it("merges stacks of the same item", () => {
    let l = addEntry([], e({ id: "1", name: "Chaos Orb", stackSize: 10 }));
    l = addEntry(l, e({ id: "2", name: "chaos orb", stackSize: 5 }));
    expect(l).toHaveLength(1);
    expect(l[0].stackSize).toBe(15);
    l = addEntry(l, e({ id: "3", name: "Headhunter", rarity: "Unique" }));
    expect(l).toHaveLength(2);
  });
  it("reads quick-add text", () => {
    const names = ["Divine Orb", "Chaos Orb", "Greater Chaos Orb", "Exalted Orb"];
    expect(parseQuickAdd("12 divine", names)).toEqual({ name: "Divine Orb", count: 12 });
    expect(parseQuickAdd("Chaos Orb 40", names)).toEqual({ name: "Chaos Orb", count: 40 });
    expect(parseQuickAdd("3x greater chaos", names)).toEqual({ name: "Greater Chaos Orb", count: 3 });
    expect(parseQuickAdd("exalted", names)).toEqual({ name: "Exalted Orb", count: 1 });
    expect(parseQuickAdd("zzz", names)).toBeUndefined();
  });
  it("turns copied items into entries", () => {
    const p = parseItemText("Item Class: Stackable Currency\nRarity: Currency\nChaos Orb\n--------\nStack Size: 17/20\n")!;
    expect(entryFromParsed(p)).toMatchObject({ name: "Chaos Orb", stackSize: 17, source: "copy" });
  });
  it("keeps one snapshot per hour", () => {
    let h = addSnapshot([], { at: 3_600_000 * 10 + 5, total: 1, league: "L" });
    h = addSnapshot(h, { at: 3_600_000 * 10 + 900, total: 2, league: "L" });
    h = addSnapshot(h, { at: 3_600_000 * 11, total: 3, league: "L" });
    expect(h.map((x) => x.total)).toEqual([2, 3]);
  });
});

describe("trade site", () => {
  it("reads fetch results", () => {
    const got = entriesFromTrade({ result: [
      { id: "abc", listing: { price: { amount: 2, currency: "divine" }, stash: { name: "~price 2 divine" }, indexed: "2026-11-28T10:00:00Z" },
        item: { name: "", typeLine: "Divine Orb", baseType: "Divine Orb", frameType: 5, stackSize: 4, icon: "x.png" } },
      null,
      { id: "def", item: { name: "Doom Grip", typeLine: "Vaal Mitts", baseType: "Vaal Mitts", rarity: "Rare", ilvl: 80 } },
    ] });
    expect(got.map((g) => [g.id, g.name, g.rarity, g.stackSize, g.tab, g.listed?.amount])).toEqual([
      ["abc", "Divine Orb", "Currency", 4, "~price 2 divine", 2],
      ["def", "Doom Grip", "Rare", 1, undefined, undefined],
    ]);
  });
  it("waits as the rate-limit headers say", () => {
    expect(rateLimitWait({})).toBe(2500);
    expect(rateLimitWait({ "x-rate-limit-ip": "8:10:60,15:60:120", "x-rate-limit-ip-state": "2:10:0,3:60:0" })).toBe(4286);
    expect(rateLimitWait({ "x-rate-limit-ip": "8:10:60", "x-rate-limit-ip-state": "7:10:0" })).toBe(10000);
    expect(rateLimitWait({ "x-rate-limit-account": "5:5:60", "x-rate-limit-account-state": "1:5:45" })).toBe(45000);
  });
});
