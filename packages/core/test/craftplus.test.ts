import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Crafter, actionOdds, goalMet, modTable, parseCraftItem, seededRng, toggleFracture, withMod, withoutMod, type CraftData, type CraftItem } from "../src/index.ts";

const data = JSON.parse(readFileSync(new URL("../../../apps/web/public/data/craft-poe2.json", import.meta.url), "utf8")) as CraftData;
const c = new Crafter(data);
const RING = "Ruby Ring";
const fresh = (ilvl = 82): CraftItem => ({ base: RING, ilvl, rarity: "Normal", mods: [] });
const best = (g: string, t: "P" | "S") => c.pool(fresh()).filter((p) => p.def.g === g && p.def.t === t).sort((a, b) => a.tier - b.tier)[0].def;

describe("mod table", () => {
  it("lists every group with tiers, and chances that add up to 1", () => {
    const rows = modTable(c, fresh());
    expect(rows.some((r) => r.group === "IncreasedLife" && r.affix === "P")).toBe(true);
    const total = rows.reduce((a, r) => a + r.chance, 0);
    expect(total).toBeCloseTo(1, 5);
  });
  it("marks groups on the item and blocks a full affix side", () => {
    let item = fresh();
    for (const g of ["IncreasedLife", "IncreasedMana", "FireDamage"]) {
      const d = c.pool(item).find((p) => p.def.g === g && p.def.t === "P")?.def;
      if (d) item = withMod(c, item, d.id, seededRng(1));
    }
    const rows = modTable(c, item);
    expect(rows.find((r) => r.group === "IncreasedLife")!.status).toBe("on-item");
    const prefixes = rows.filter((r) => r.affix === "P" && r.status !== "on-item");
    if (c.count(item, "P") >= 3) expect(prefixes.every((r) => r.status === "blocked" && r.chance === 0)).toBe(true);
    expect(rows.filter((r) => r.affix === "S").some((r) => r.chance > 0)).toBe(true);
  });
});

describe("editing", () => {
  it("adds, replaces and removes mods by hand", () => {
    const life = best("IncreasedLife", "P");
    let item = withMod(c, fresh(), life.id, seededRng(2));
    expect(item.rarity).toBe("Magic");
    item = withMod(c, item, best("Strength", "S").id, seededRng(2));
    item = withMod(c, item, best("Dexterity", "S").id, seededRng(2));
    expect(item.rarity).toBe("Rare");
    const lower = c.pool(item).filter((p) => p.def.g === "IncreasedLife").sort((a, b) => b.tier - a.tier)[0].def;
    item = withMod(c, item, lower.id, seededRng(2));
    expect(item.mods.filter((m) => c.byId.get(m.id)?.g === "IncreasedLife")).toHaveLength(1);
    item = toggleFracture(item, 0);
    item = toggleFracture(item, 1);
    expect(item.mods.filter((m) => m.fractured)).toHaveLength(1);
    expect(withoutMod(item, 0).mods).toHaveLength(item.mods.length - 1);
  });
});

describe("odds", () => {
  it("ranks currencies by chance to reach the goal", () => {
    const life = best("IncreasedLife", "P");
    let item = withMod(c, fresh(), best("Strength", "S").id, seededRng(3));
    item = { ...item, rarity: "Rare" };
    const goal = { targets: [{ group: life.g, affix: "P" as const, maxTier: 3 }] };
    const odds = actionOdds(c, item, goal, [{ kind: "exalt" }, { kind: "exalt", omens: ["Omen of Sinistral Exaltation"] }, { kind: "transmute" }], {}, 3000);
    const plain = odds.find((o) => o.action.kind === "exalt" && !o.action.omens)!;
    const sin = odds.find((o) => o.action.omens)!;
    expect(sin.p).toBeGreaterThan(plain.p);
    expect(odds.find((o) => o.action.kind === "transmute")!.p).toBe(0);
  });
  it("supports 'any N of' goals", () => {
    const item = withMod(c, fresh(), best("IncreasedLife", "P").id, seededRng(4));
    const goal = { targets: [{ group: "IncreasedLife", affix: "P" as const, maxTier: 1 }, { group: "Strength", affix: "S" as const, maxTier: 1 }], need: 1 };
    expect(goalMet(c, item, goal)).toBe(true);
    expect(goalMet(c, item, { ...goal, need: 2 })).toBe(false);
  });
});

describe("reading a copied item", () => {
  it("finds the base, item level and mods", () => {
    const life = best("IncreasedLife", "P");
    const str = best("Strength", "S");
    const roll = (d: typeof life) => d.x.map((l) => l.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (_, a) => a)).join("\n");
    const text = `Item Class: Rings\nRarity: Rare\nGale Loop\n${RING}\n--------\nRequirements:\nLevel: 60\n--------\nItem Level: 81\n--------\n+(20-30)% to Fire Resistance (implicit)\n--------\n${roll(life)}\n${roll(str)} (fractured)\n+1 to Nonsense Stat\n--------\nCorrupted`.replace("+(20-30)%", "+25%");
    const got = parseCraftItem(c, text)!;
    expect(got.item.base).toBe(RING);
    expect(got.item.ilvl).toBe(81);
    expect(got.item.rarity).toBe("Rare");
    expect(got.item.corrupted).toBe(true);
    expect(got.item.mods.map((m) => c.byId.get(m.id)!.g)).toEqual(["IncreasedLife", "Strength"]);
    expect(got.item.mods[0].id).toBe(life.id);
    expect(got.item.mods[1].fractured).toBe(true);
    expect(got.unknown).toEqual(["+1 to Nonsense Stat"]);
  });
});
