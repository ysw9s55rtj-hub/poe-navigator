import { describe, it, expect } from "vitest";
import { divineRates, toDivineSeries, investmentMetrics, rsi, type PricePoint } from "../src/index.ts";

const divine = {
  pairs: [
    { id: "exalted", rate: 500, history: [
      { timestamp: "2026-11-02T00:00:00Z", rate: 500, volumePrimaryValue: 40 },
      { timestamp: "2026-11-01T00:00:00Z", rate: 400, volumePrimaryValue: 40 },
    ] },
  ],
};
const alch = {
  pairs: [
    // thin divine pair, should be ignored in favour of the busier exalted pair
    { id: "divine", rate: 0.01, history: [
      { timestamp: "2026-11-01T00:00:00Z", rate: 0.05, volumePrimaryValue: 0.1 },
      { timestamp: "2026-11-02T00:00:00Z", rate: 0.05, volumePrimaryValue: 0.1 },
    ] },
    { id: "exalted", rate: 2, history: [
      { timestamp: "2026-11-01T00:00:00Z", rate: 2, volumePrimaryValue: 3 },
      { timestamp: "2026-11-02T00:00:00Z", rate: 2, volumePrimaryValue: 3 },
    ] },
  ],
};

describe("history", () => {
  it("converts each day through the busiest pair and that day's divine rate", () => {
    const s = toDivineSeries(alch, divineRates(divine));
    expect(s.map((p) => p.date)).toEqual(["2026-11-01", "2026-11-02"]);
    expect(s[0].value).toBeCloseTo(2 / 400);
    expect(s[1].value).toBeCloseTo(2 / 500);
    expect(s[0].volume).toBeCloseTo(3.1);
  });
  it("keeps the divine at 1", () => {
    expect(toDivineSeries(divine, divineRates(divine), "divine").every((p) => p.value === 1)).toBe(true);
  });
  it("rsi is 100 for a steady rise, 0 for a steady fall, 50 when flat", () => {
    expect(rsi([1, 2, 3, 4])).toBe(100);
    expect(rsi([4, 3, 2, 1])).toBe(0);
    expect(rsi([1, 1, 1])).toBe(50);
  });
  it("computes trend, risk and liquidity", () => {
    const pts: PricePoint[] = Array.from({ length: 30 }, (_, i) => ({ date: `d${i}`, value: 1.02 ** i, volume: 100 }));
    const m = investmentMetrics(pts)!;
    expect(m.trendPerDay).toBeCloseTo(2, 5);
    expect(m.trendFit).toBeCloseTo(1, 5);
    expect(m.volatility).toBeCloseTo(0, 5);
    expect(m.var95Week).toBeCloseTo(0, 5);
    expect(m.signal).toBe("Overbought"); // a straight rise has RSI 100
    expect(m.maxPosition).toBe(10);
    expect(m.offHigh).toBeCloseTo(0);
    expect(m.sinceFirstWeek).toBeGreaterThan(0);

    const noisy: PricePoint[] = Array.from({ length: 30 }, (_, i) => ({ date: `d${i}`, value: i % 2 ? 1.1 : 0.9, volume: 1 }));
    const n = investmentMetrics(noisy)!;
    expect(n.volatility).toBeGreaterThan(15);
    expect(n.var95Week).toBeGreaterThan(30);
    expect(n.signal).toBe("Sideways");
  });
  it("needs at least five points", () => {
    expect(investmentMetrics([{ date: "a", value: 1, volume: 1 }])).toBeUndefined();
  });
});
