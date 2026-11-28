import { describe, it, expect } from "vitest";
import { buildVendorRegex, VENDOR_RULES } from "../src/index.ts";

const match = (regex: string, text: string) => new RegExp(regex.slice(1, -1), "i").test(text);

describe("vendor regex", () => {
  it("matches movement speed at or above the minimum only", () => {
    const r = buildVendorRegex([{ id: "ms", min: 25 }]);
    expect(match(r, "30% increased Movement Speed")).toBe(true);
    expect(match(r, "25% increased Movement Speed")).toBe(true);
    expect(match(r, "20% increased Movement Speed")).toBe(false);
    expect(match(r, "10% increased Mana Regeneration Rate")).toBe(false);
  });
  it("matches skill levels", () => {
    const r = buildVendorRegex([{ id: "minion", min: 2 }]);
    expect(match(r, "+2 to Level of all Minion Skills")).toBe(true);
    expect(match(r, "+1 to Level of all Minion Skills")).toBe(false);
    expect(match(r, "+3 to Level of all Spell Skills")).toBe(false);
  });
  it("ORs rules together and ignores unknown ids", () => {
    const r = buildVendorRegex([{ id: "ms", min: 10 }, { id: "res", min: 20 }, { id: "nope", min: 1 }]);
    expect(match(r, "+22% to Cold Resistance")).toBe(true);
    expect(match(r, "+12% to Cold Resistance")).toBe(false);
    expect(match(r, "10% increased Movement Speed")).toBe(true);
    expect(buildVendorRegex([])).toBe("");
  });
  it("every rule builds a valid regex at every step", () => {
    for (const d of VENDOR_RULES) for (const s of d.steps) expect(() => new RegExp(d.build(s))).not.toThrow();
  });
});
