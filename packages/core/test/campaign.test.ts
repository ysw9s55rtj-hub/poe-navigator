import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { levelAdvice, locateZone, parseClientLog, rewardSteps, tallyRewards, zoneKey, type CampaignData } from "../src/index.ts";

const data: CampaignData = JSON.parse(readFileSync(new URL("../../../apps/web/public/data/campaign-poe2.json", import.meta.url), "utf8"));
const at = (p?: { act: number; zone: number }) => (p ? `${data.acts[p.act].id}:${data.acts[p.act].zones[p.zone].name}` : undefined);

describe("campaign data", () => {
  it("has every act with steps", () => {
    expect(data.acts.map((a) => a.id)).toEqual(["act1", "act2", "act3", "act4", "interludes"]);
    for (const a of data.acts) {
      const steps = a.zones.flatMap((z) => z.items.filter((i) => i.k === "step"));
      expect(steps.length).toBeGreaterThan(30);
      expect(steps.every((s) => s.segs.length > 0)).toBe(true);
    }
    const ids = data.acts.flatMap((a) => a.zones.flatMap((z) => z.items.flatMap((i) => (i.k === "step" ? [i.id] : []))));
    expect(new Set(ids).size).toBe(ids.length);
    expect(data.source.license).toBe("MIT");
  });
});

describe("following the player", () => {
  it("normalises zone names", () => {
    expect(zoneKey("The Grelwood (Return)")).toBe("grelwood");
    expect(zoneKey("Clearfell Encampment (End of Act)")).toBe("clearfell encampment");
    expect(zoneKey("Kingsmarch — Hideout")).toBe("kingsmarch");
  });
  it("moves forward through repeat visits", () => {
    const start = locateZone(data, "Riverbank")!;
    expect(at(start)).toBe("act1:Riverbank");
    const town1 = locateZone(data, "Clearfell Encampment", start)!;
    expect(town1.zone).toBe(1);
    const vale = locateZone(data, "The Red Vale", town1)!;
    const town2 = locateZone(data, "Clearfell Encampment", vale)!;
    expect(town2.zone).toBeGreaterThan(vale.zone);
    expect(at(locateZone(data, "The Grelwood", town2))).toBe("act1:The Grelwood (Return)");
    // staying put doesn't move, unknown areas don't either
    expect(locateZone(data, "Clearfell Encampment", town2)).toEqual(town2);
    expect(locateZone(data, "Felled Hideout", town2)).toBeUndefined();
  });
  it("finds a zone with no position yet", () => {
    expect(at(locateZone(data, "Kingsmarch"))).toBe("act4:Kingsmarch");
  });
});

describe("levels and rewards", () => {
  it("advises on level gaps", () => {
    expect(levelAdvice(20, 20).kind).toBe("ok");
    expect(levelAdvice(30, 24).kind).toBe("over");
    expect(levelAdvice(10, 15).kind).toBe("under");
    expect(levelAdvice(12, 15).kind).toBe("ok");
  });
  it("lists permanent rewards and adds them up", () => {
    const r = rewardSteps(data);
    expect(r.length).toBeGreaterThan(15);
    const t = tallyRewards(["+2 Skill Points", "+10% Cold Res", "+2 SP", "+30 Spirit", "Salvage Bench"]);
    expect(t).toEqual([
      { label: "Spirit", value: 30, unit: "" },
      { label: "Cold Resistance", value: 10, unit: "%" },
      { label: "Skill Points", value: 4, unit: "" },
    ]);
  });
  it("reads the character level from the log", () => {
    const log = [
      "2026/11/28 10:00:00 1 [INFO Client 1] : Erenia (Monk) is now level 11",
      '2026/11/28 10:01:00 1 [DEBUG Client 1] Generating level 12 area "G1_10" with seed 1',
      "2026/11/28 10:01:02 1 [INFO Client 1] : You have entered Freythorn.",
    ].join("\n");
    expect(parseClientLog(log)).toEqual({ level: 12, id: "G1_10", name: "Freythorn", character: { name: "Erenia", class: "Monk", level: 11 } });
  });
});
