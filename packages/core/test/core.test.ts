import { describe, it, expect } from "vitest";
import exchange from "./fixtures/exchange-currency.json";
import stash from "./fixtures/stash-weapons.json";
import {
  normalizeExchange, normalizeStash, cleanModText, bestUnit, formatPrice,
  findFlips, squarify, buildRegex, uniqueToken, numberAtLeast, WAYSTONE_MODS, WAYSTONE_NOISE, type Overview,
} from "../src/index.ts";

describe("economy normalisation", () => {
  it("normalises exchange overviews with names, icons and rates", () => {
    const ov = normalizeExchange(exchange as any, "Runes of Aldur", "Currency");
    expect(ov.primary).toBe("divine");
    expect(ov.rates.divine).toBe(1);
    expect(ov.rates.exalted).toBeGreaterThan(1);
    expect(ov.items.length).toBe(8);
    const it0 = ov.items[0];
    expect(it0.name).not.toBe(it0.id);
    expect(it0.icon).toMatch(/^https:\/\/web\.poecdn\.com\/gen\/image\//);
    expect(it0.pair?.currency).toBeTruthy();
  });
  it("normalises stash overviews and strips mod markup", () => {
    const ov = normalizeStash(stash as any, "Runes of Aldur", "UniqueWeapons");
    expect(ov.items.length).toBe(5);
    expect(ov.items[0].mods!.join(" ")).not.toMatch(/\[|\]/);
  });
  it("cleans [Tag|Display] markup", () => {
    expect(cleanModText("Adds (4-6) to (7-10) [Physical|Physical] Damage")).toBe("Adds (4-6) to (7-10) Physical Damage");
    expect(cleanModText("10% increased [Attack] Speed")).toBe("10% increased Attack Speed");
  });
  it("picks readable units", () => {
    const rates = { divine: 1, exalted: 500, chaos: 8 };
    expect(bestUnit(3, "divine", rates)).toEqual({ currency: "divine", amount: 3 });
    expect(bestUnit(0.5, "divine", rates).currency).toBe("chaos");
    expect(bestUnit(0.01, "divine", rates).currency).toBe("exalted");
    expect(formatPrice(0.00038)).toBe("0.00038");
    expect(formatPrice(5467)).toBe("5,467");
  });
});

describe("flipping", () => {
  const ov: Overview = {
    league: "L", category: "Currency", primary: "divine", fetchedAt: "",
    rates: { divine: 1, exalted: 500, chaos: 8 },
    items: [
      // listed at 0.01 div, but 1 exalted buys 0.1 => costs 10 ex = 0.02 div => +100% spread
      { id: "a", name: "A", category: "c", value: 0.01, volume: 1000, sparkline: [], pair: { currency: "exalted", rate: 0.1 }, lowConfidence: false },
      // consistent: 0.01 div = 5 ex, pair rate 0.2 per ex => no spread
      { id: "b", name: "B", category: "c", value: 0.01, volume: 1000, sparkline: [], pair: { currency: "exalted", rate: 0.2 }, lowConfidence: false },
      // spread but no volume
      { id: "c", name: "C", category: "c", value: 0.01, volume: 0, sparkline: [], pair: { currency: "exalted", rate: 0.1 }, lowConfidence: true },
    ],
  };
  it("finds spreads between the primary price and the most traded pair", () => {
    const flips = findFlips(ov);
    expect(flips.map((f) => f.item.id)).toEqual(["a"]);
    expect(flips[0].spreadPct).toBeCloseTo(100);
    expect(flips[0].route).toBe("Buy A with divine, sell it for exalted");
    expect(flips[0].profitFor(10)).toBeCloseTo(10);
    expect(flips[0].profitFor(1000)).toBeCloseTo(100); // capped at 10% of volume
  });
});

describe("treemap", () => {
  it("fills the bounds exactly with areas proportional to weight", () => {
    const data = [6, 6, 4, 3, 2, 2, 1];
    const tiles = squarify(data, (d) => d, { x: 0, y: 0, w: 600, h: 400 });
    expect(tiles.length).toBe(7);
    const area = tiles.reduce((a, t) => a + t.w * t.h, 0);
    expect(area).toBeCloseTo(240000);
    for (const t of tiles) {
      expect((t.w * t.h) / 240000).toBeCloseTo(t.datum / 24);
      expect(t.x).toBeGreaterThanOrEqual(-1e-9);
      expect(t.x + t.w).toBeLessThanOrEqual(600 + 1e-6);
      expect(t.y + t.h).toBeLessThanOrEqual(400 + 1e-6);
    }
  });
  it("ignores zero and non-finite weights", () => {
    expect(squarify([0, NaN, -1], (d) => d, { x: 0, y: 0, w: 1, h: 1 })).toEqual([]);
  });
});

describe("regex builder", () => {
  it("finds a token unique to the target", () => {
    const t = uniqueToken("Players are Cursed with Enfeeble", ["Players are Cursed with Temporal Chains"])!;
    expect("players are cursed with enfeeble".includes(t)).toBe(true);
    expect("players are cursed with temporal chains".includes(t)).toBe(false);
    expect(t.length).toBeLessThanOrEqual(4);
  });

  it("every token matches its own mod and no unchosen mod, for every waystone mod", () => {
    const texts = WAYSTONE_MODS.map((m) => m.text.toLowerCase());
    for (const mod of WAYSTONE_MODS) {
      const r = buildRegex({ universe: WAYSTONE_MODS, avoid: [mod.id], noise: WAYSTONE_NOISE });
      expect(r.ambiguous).toEqual([]);
      const body = r.regex.slice(2, -1); // strip "! and "
      const re = new RegExp(body.replace(/#/g, "\\d+"));
      const matches = texts.filter((t) => re.test(t.replace(/#/g, "10")));
      expect(matches).toEqual([mod.text.toLowerCase()]);
      for (const n of WAYSTONE_NOISE) expect(re.test(n.toLowerCase().replace(/#/g, "10"))).toBe(false);
    }
  });

  it("builds avoid and want groups, ANDed", () => {
    const ids = WAYSTONE_MODS.map((m) => m.id);
    const r = buildRegex({ universe: WAYSTONE_MODS, avoid: [ids[0], ids[1]], want: [ids[ids.length - 1]] });
    expect(r.regex).toMatch(/^"![^"]+\|[^"]+" "[^"]+"$/);
    expect(r.overLimit).toBe(false);
  });

  it("numberAtLeast matches exactly the numbers >= n", () => {
    for (const n of [1, 7, 9, 10, 80, 99, 100, 237, 999]) {
      const re = new RegExp(`^${numberAtLeast(n)}$`);
      for (let v = 0; v <= 1200; v++) expect(re.test(String(v))).toBe(v >= n);
    }
  });
});

import { marketSignals } from "../src/index.ts";
describe("market signals", () => {
  it("measures distance from the weekly high and low", () => {
    const ov: Overview = {
      league: "L", category: "c", primary: "divine", rates: { divine: 1 }, fetchedAt: "",
      items: [{ id: "x", name: "X", category: "c", value: 1, volume: 100, change: 10, sparkline: [20, 50, 10], lowConfidence: false }],
    };
    const [s] = marketSignals(ov);
    expect(s.volatility).toBe(50);
    expect(s.offHigh).toBeCloseTo(((1.5 - 1.1) / 1.1) * 100);
    expect(s.offLow).toBeCloseTo(10);
  });
});
