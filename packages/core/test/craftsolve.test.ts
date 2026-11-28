import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Crafter, hitChance, simulate, solveGoal, type CraftData, type CraftItem, type Target } from "../src/index.ts";

const data = JSON.parse(readFileSync(new URL("../../../apps/web/public/data/craft-poe2.json", import.meta.url), "utf8")) as CraftData;
const c = new Crafter(data);
const fresh: CraftItem = { base: "Ruby Ring", ilvl: 82, rarity: "Normal", mods: [] };
const life: Target = { group: "IncreasedLife", affix: "P", maxTier: 2 };
const str: Target = { group: "Strength", affix: "S", maxTier: 2 };

describe("exact solver", () => {
  it("matches the exact odds for transmute-and-start-over", () => {
    const r = solveGoal(c, fresh, [life], { prices: { "Orb of Transmutation": 1 }, baseCost: 0 })!;
    const p = hitChance(c, { ...fresh, rarity: "Magic" }, [life], c.candidates({ ...fresh, rarity: "Magic" }));
    expect(r.fromFresh).toBeCloseTo(1 / p, 3);
    expect(r.next?.kind).toBe("transmute");
  });

  it("finds a route at least as cheap as a fixed recipe", () => {
    const prices = { "Orb of Transmutation": 0.001, "Orb of Augmentation": 0.002, "Regal Orb": 0.001, "Exalted Orb": 0.002, "Chaos Orb": 0.13, "Orb of Annulment": 0.45, "Orb of Alchemy": 0.005 };
    const easy = [{ ...life, maxTier: 5 }, { ...str, maxTier: 5 }];
    const r = solveGoal(c, fresh, easy, { prices, baseCost: 0.01, omens: false, tiers: false })!;
    expect(Number.isFinite(r.fromFresh)).toBe(true);
    // one attempt of transmute, augment, regal, two exalts on a new base each time
    const sim = simulate(c, { base: fresh.base, ilvl: 82, targets: easy, steps: (["transmute", "augment", "regal", "exalt", "exalt"] as const).map((kind) => ({ action: { kind } })) }, { runs: 20000, prices, seed: 3 });
    const recipeCost = (0.001 + 0.002 + 0.001 + 0.002 * 2 + 0.01) / sim.successRate;
    expect(r.fromFresh).toBeLessThan(recipeCost * 1.1);
    expect(r.path.length).toBeGreaterThan(0);
    expect(r.costs.length).toBeGreaterThan(0);
  });

  it("returns zero cost when the item already has the goal", () => {
    const item: CraftItem = { ...fresh, rarity: "Magic", mods: [{ id: c.pool(fresh).find((p) => p.def.g === "IncreasedLife" && p.tier === 1)!.def.id, values: [] }] };
    const r = solveGoal(c, item, [life], { prices: { "Orb of Transmutation": 1 } })!;
    expect(r.fromHere).toBe(0);
    expect(r.next).toBeUndefined();
  });
});
