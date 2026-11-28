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

import { scoreInvestment, profitScenario } from "../src/index.ts";
describe("investment scores", () => {
  it("rates a liquid steady riser well and explains why", () => {
    const pts: PricePoint[] = Array.from({ length: 30 }, (_, i) => ({ date: `d${i}`, value: 1.01 ** i, volume: 1000 }));
    const m = investmentMetrics(pts)!;
    const s = scoreInvestment(m, pts);
    expect(s.liquidity).toBe(100);
    expect(s.risk).toBe(0);
    expect(s.confidence).toBe(100);
    expect(s.verdict).toBe("Strong pick");
    expect(s.why.join(" ")).toMatch(/High volume/);
    expect(s.why.join(" ")).toMatch(/uptrend/);
    expect(s.change7d).toBeCloseTo((1.01 ** 7 - 1) * 100);
  });
  it("rates a thin volatile item low", () => {
    const pts: PricePoint[] = Array.from({ length: 30 }, (_, i) => ({ date: `d${i}`, value: i % 2 ? 1.5 : 0.7, volume: 0.1 }));
    const s = scoreInvestment(investmentMetrics(pts)!, pts);
    expect(s.risk).toBe(100);
    expect(s.verdict).toBe("Avoid");
  });
  it("profit scenario", () => {
    const pts: PricePoint[] = Array.from({ length: 30 }, (_, i) => ({ date: `d${i}`, value: 1.01 ** i, volume: 50 }));
    const m = investmentMetrics(pts)!;
    const p = profitScenario(10, 1, 10, m);
    expect(p.cost).toBe(10);
    expect(p.profit).toBeCloseTo(1);
    expect(p.daysAtTrend).toBeCloseTo(Math.log(1.1) / Math.log(1.01), 3);
    expect(p.tooBig).toBe(true); // max position is 5 div
  });
});
