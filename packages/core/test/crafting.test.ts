import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Crafter, hasTarget, hitChance, modPool, seededRng, simulate, targetsMet, type CraftData, type CraftItem, type Recipe } from "../src/index.ts";

const data = JSON.parse(readFileSync(new URL("../../../apps/web/public/data/craft-poe2.json", import.meta.url), "utf8")) as CraftData;
const c = new Crafter(data);
const RING = data.bases.find((b) => b.cls === "Ring" && b.name === "Ruby Ring")!.name;
const BOOTS = data.bases.find((b) => b.cls === "Boots" && b.sub === "Evasion" && b.lvl >= 60)!.name;
const fresh = (base = RING, ilvl = 82): CraftItem => ({ base, ilvl, rarity: "Normal", mods: [] });

describe("mod pool", () => {
  it("numbers tiers from the best and respects item level", () => {
    const pool = modPool(data.mods, c.bases.get(RING)!, 82);
    const str = pool.filter((p) => p.def.g === "Strength").sort((a, b) => a.tier - b.tier);
    expect(str[0].tier).toBe(1);
    expect(str[0].def.l).toBeGreaterThan(str[str.length - 1].def.l);
    expect(str[0].weight).toBeLessThan(str[str.length - 1].weight);
    const low = modPool(data.mods, c.bases.get(RING)!, 20);
    expect(low.every((p) => p.def.l <= 20)).toBe(true);
    expect(low.length).toBeLessThan(pool.length);
  });
});

describe("currency", () => {
  const rng = seededRng(7);
  it("transmutes, augments, regals and exalts up to six mods", () => {
    let it = c.apply(fresh(), { kind: "transmute" }, rng).item;
    expect(it.rarity).toBe("Magic");
    expect(it.mods.length).toBe(1);
    it = c.apply(it, { kind: "augment" }, rng).item;
    expect(it.mods.length).toBe(2);
    expect(c.apply(it, { kind: "augment" }, rng).ok).toBe(false);
    it = c.apply(it, { kind: "regal" }, rng).item;
    expect(it.rarity).toBe("Rare");
    for (let i = 0; i < 3; i++) it = c.apply(it, { kind: "exalt" }, rng).item;
    expect(it.mods.length).toBe(6);
    expect(c.count(it, "P")).toBe(3);
    expect(c.apply(it, { kind: "exalt" }, rng).ok).toBe(false);
    const groups = it.mods.map((m) => c.byId.get(m.id)!.g);
    expect(new Set(groups).size).toBe(6);
  });
  it("greater currency sets a minimum mod level", () => {
    for (let i = 0; i < 30; i++) {
      const it = c.apply(fresh(), { kind: "transmute", tier: "Perfect" }, rng).item;
      expect(c.byId.get(it.mods[0].id)!.l).toBeGreaterThanOrEqual(70);
    }
  });
  it("omens pick the side", () => {
    const rare = c.apply(c.apply(fresh(), { kind: "transmute" }, rng).item, { kind: "regal" }, rng).item;
    for (let i = 0; i < 20; i++) {
      const r = c.apply(rare, { kind: "exalt", omens: ["Omen of Dextral Exaltation"] }, rng);
      if (r.ok) expect(c.byId.get(r.item.mods[r.item.mods.length - 1].id)!.t).toBe("S");
    }
    const two = c.apply(rare, { kind: "exalt", omens: ["Omen of Greater Exaltation"] }, rng).item;
    expect(two.mods.length).toBe(rare.mods.length + 2);
  });
  it("chaos swaps one mod, annulment never touches fractured mods", () => {
    let it = c.apply(fresh(), { kind: "alchemy" }, rng).item;
    expect(it.mods.length).toBe(4);
    const before = it.mods.length;
    it = c.apply(it, { kind: "chaos" }, rng).item;
    expect(it.mods.length).toBe(before);
    it = c.apply(it, { kind: "fracture" }, rng).item;
    const fr = it.mods.find((m) => m.fractured)!;
    for (let i = 0; i < 3; i++) it = c.apply(it, { kind: "annul" }, rng).item;
    expect(it.mods).toEqual([fr]);
    expect(c.apply(it, { kind: "annul" }, rng).ok).toBe(false);
  });
  it("essences force their mod", () => {
    const magic = c.apply(fresh(BOOTS), { kind: "transmute" }, rng).item;
    const r = c.apply(magic, { kind: "essence", item: "Greater Essence of the Body" }, rng);
    expect(r.ok).toBe(true);
    expect(r.item.rarity).toBe("Rare");
    expect(r.item.mods.some((m) => m.essence && /maximum Life/i.test(c.byId.get(m.id)!.x.join()))).toBe(true);
  });
  it("desecrates and reveals one of three", () => {
    const rare = c.apply(fresh(), { kind: "alchemy" }, rng).item;
    const d = c.apply(rare, { kind: "desecrate", item: "Preserved Collarbone", omens: ["Omen of the Liege"] }, rng);
    expect(d.ok).toBe(true);
    const choices = c.apply(d.item, { kind: "reveal" }, rng).choices!;
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.every((id) => c.byId.get(id)!.lord === "Amanamu")).toBe(true);
    const done = c.reveal(d.item, choices[0], rng);
    expect(done.mods.some((m) => m.desecrated && !m.unrevealed && m.id === choices[0])).toBe(true);
    expect(c.apply(rare, { kind: "desecrate", item: "Preserved Rib" }, rng).ok).toBe(false);
    // armour only has desecrated suffixes: with suffixes full, there's nothing to add
    const boots = c.apply(fresh(BOOTS), { kind: "alchemy", omens: ["Omen of Dextral Alchemy"] }, rng).item;
    expect(c.count(boots, "S")).toBe(3);
    expect(c.apply(boots, { kind: "desecrate", item: "Preserved Rib" }, rng).ok).toBe(false);
  });
});

describe("simulation", () => {
  const life = { group: "IncreasedLife", affix: "P" as const, maxTier: 3 };
  it("computes exact odds for the next mod", () => {
    const magic: CraftItem = { ...fresh(), rarity: "Magic", mods: [] };
    const p = hitChance(c, magic, [life], c.candidates(magic));
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(0.2);
  });
  it("runs a recipe many times and prices it", () => {
    const r: Recipe = {
      base: RING, ilvl: 82, targets: [life], baseCost: 0.01,
      steps: [
        { action: { kind: "transmute" }, check: [0], onFail: "restart" },
        { action: { kind: "regal" } },
      ],
    };
    const s = simulate(c, r, { runs: 300, seed: 3, prices: { "Orb of Transmutation": 0.001, "Regal Orb": 0.01 } });
    expect(s.successRate).toBeGreaterThan(0.95);
    expect(s.avgBases).toBeGreaterThan(5);
    expect(s.p50).toBeGreaterThan(0);
    expect(s.p90).toBeGreaterThanOrEqual(s.p50);
    expect(s.avgUsed["Regal Orb"]).toBeCloseTo(1);
    expect(s.unpriced).toEqual([]);
  });
  it("chaos spam until a target", () => {
    const r: Recipe = { base: RING, ilvl: 82, targets: [life], steps: [{ action: { kind: "alchemy" } }, { action: { kind: "chaos" }, check: [0], onFail: "repeat" }] };
    const s = simulate(c, r, { runs: 100, seed: 5, maxActions: 2000 });
    expect(s.successRate).toBeGreaterThan(0.9);
    expect(s.avgUsed["Chaos Orb"]).toBeGreaterThan(1);
    const it = c.apply(fresh(), { kind: "alchemy" }, seededRng(1)).item;
    expect(typeof hasTarget(c, it, life)).toBe("boolean");
    expect(targetsMet(c, it, [])).toBe(true);
  });
});
