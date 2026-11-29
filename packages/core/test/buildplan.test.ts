import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  compareSwap,
  decodePobCode,
  diffMods,
  encodePobCode,
  gearFromClipboard,
  gearFromPob,
  importPob,
  ninjaCharacterUrl,
  parseItemText,
  parsePobXml,
  parseXml,
  pobLinkRawUrl,
  resolvePobLine,
  slotsFor,
  weaponDps,
  type BaseTable,
} from "../src/index.ts";

const xml = readFileSync(new URL("./fixtures/pob-build.xml", import.meta.url), "utf8");
const bases: BaseTable = JSON.parse(readFileSync(new URL("../../../apps/web/public/data/bases-poe2.json", import.meta.url), "utf8")).bases;

describe("xml", () => {
  it("reads elements, attributes, text and entities", () => {
    const d = parseXml(`<?xml version="1.0"?><a x="1 &amp; 2"><!-- c --><b y='q>z'/>hi &lt;there&gt;<c><![CDATA[<raw>]]></c></a>`);
    const a = d.children[0];
    expect(a.attrs.x).toBe("1 & 2");
    expect(a.children[0].attrs.y).toBe("q>z");
    expect(a.text).toBe("hi <there>");
    expect(a.children[1].text).toBe("<raw>");
  });
});

describe("Path of Building import", () => {
  it("round-trips a build code", async () => {
    const code = await encodePobCode(xml);
    expect(code).toMatch(/^[\w-]+=*$/);
    expect(await decodePobCode(code)).toBe(xml);
    const b = await importPob(code);
    expect(b.className).toBe("Warrior");
  });

  it("explains a bad code", async () => {
    await expect(decodePobCode("not a code!!")).rejects.toThrow(/Path of Building/);
  });

  it("reads level, class, stats, gear, skills, tree and config", () => {
    const b = parsePobXml(xml);
    expect(b.format).toBe("PathOfBuilding2");
    expect(b.level).toBe(90);
    expect(b.ascendancy).toBe("Titan");
    expect(b.stats.Life).toBe(3000);
    expect(b.stats["Spec:LifeInc"]).toBe(50);
    expect(b.skillDps[0]).toEqual({ name: "Boneshatter", dps: 125000.5 });
    expect(b.slots).toEqual({ "Ring 1": "1", "Body Armour": "2", "Weapon 1": "3" });
    expect(b.skills[0].main).toBe(true);
    expect(b.skills[0].gems.map((g) => [g.name, g.support])).toEqual([["Boneshatter", false], ["Brutality", true]]);
    expect(b.passives).toBe(5);
    expect(b.treeUrl).toMatch(/passive-skill-tree/);
    expect(b.notes).toBe("Level with Boneshatter&Leap Slam.");
    expect(b.config).toEqual({ enemyIsBoss: "Pinnacle", usePowerCharges: true, multiplierRage: 20 });
  });

  it("refuses something that isn't a build", () => {
    expect(() => parsePobXml("<html><body/></html>")).toThrow(/isn't a Path of Building/);
  });

  it("knows which links to read", () => {
    expect(pobLinkRawUrl("https://pobb.in/abc-DEF_1")).toBe("https://pobb.in/abc-DEF_1/raw");
    expect(pobLinkRawUrl("https://pastebin.com/raw/Xy12")).toBe("https://pastebin.com/raw/Xy12");
    expect(pobLinkRawUrl("https://pastebin.com/Xy12")).toBe("https://pastebin.com/raw/Xy12");
    expect(pobLinkRawUrl("https://poe.ninja/poe2/pob/123")).toBeUndefined();
    expect(pobLinkRawUrl("eNrtfQ")).toBeUndefined();
  });

  it("builds a poe.ninja character link", () => {
    expect(ninjaCharacterUrl("runesofaldur", "Eren#1234", "My Char")).toBe("https://poe.ninja/poe2/builds/runesofaldur/character/Eren-1234/My%20Char");
  });
});

describe("items", () => {
  it("resolves PoB ranges and tags", () => {
    expect(resolvePobLine("{range:1}+(20-30)% to Lightning Resistance")).toBe("+30% to Lightning Resistance");
    expect(resolvePobLine("{crafted}+(10-20) to maximum Life")).toBe("+15 to maximum Life");
    expect(resolvePobLine("{range:0.5}+(1.5-2.5)% to Critical Hit Chance")).toBe("+2.0% to Critical Hit Chance");
  });

  it("works out armour from the base, local mods and quality", () => {
    const b = parsePobXml(xml);
    const body = gearFromPob(b.items["2"].raw, bases);
    expect(body.cls).toBe("Body Armour");
    expect(body.armour).toBe(Math.round((45 + 100) * 1.5 * 1.2));
  });

  it("finds a magic item's base and works out weapon damage", () => {
    const b = parsePobXml(xml);
    const club = gearFromPob(b.items["3"].raw, bases);
    expect(club.baseType).toBe("Wooden Club");
    expect(club.weapon?.phys).toEqual([10, 16]);
    expect(club.weapon?.aps).toBeCloseTo(1.6, 1);
    expect(weaponDps(club.weapon).total).toBeCloseTo(13 * club.weapon!.aps);
  });

  it("reads a copied weapon's final numbers from its tooltip", () => {
    const text = [
      "Item Class: One Hand Maces", "Rarity: Rare", "Brute Smash", "Wooden Club", "--------",
      "Physical Damage: 20-30 (augmented)", "Fire Damage: 5-10 (augmented)", "Critical Hit Chance: 5.00%", "Attacks per Second: 1.60 (augmented)", "--------",
      "Requires: Level 40, 50 Str", "--------", "Item Level: 60", "--------",
      "Adds 14 to 20 Physical Damage", "Adds 5 to 10 Fire Damage", "10% increased Attack Speed", "+20 to Strength",
    ].join("\n");
    const g = gearFromClipboard(parseItemText(text)!, bases);
    expect(g.weapon).toMatchObject({ phys: [20, 30], aps: 1.6, crit: 5 });
    expect(weaponDps(g.weapon).total).toBeCloseTo((25 + 7.5) * 1.6);
    expect(g.req).toMatchObject({ level: 40, str: 50 });
  });

  it("diffs mod lines by what they say, not their numbers", () => {
    const d = diffMods(["+10% to Fire Resistance", "Adds 1 to 4 Physical Damage to Attacks", "+5% to Fire Resistance", "10% increased Rarity of Items found"], ["+20% to Fire Resistance", "Adds 1 to 4 Physical Damage to Attacks", "+1 to Level of all Melee Skills"]);
    expect(d).toEqual([
      { text: "+20% to Fire Resistance", kind: "changed", was: "+15% to Fire Resistance" },
      { text: "+1 to Level of all Melee Skills", kind: "gained" },
      { text: "10% increased Rarity of Items found", kind: "lost" },
    ]);
  });
});

describe("item swap", () => {
  const b = parsePobXml(xml);
  const ring = gearFromClipboard(
    parseItemText(
      [
        "Item Class: Rings", "Rarity: Rare", "Storm Loop", "Iron Ring", "--------", "Requires: Level 50", "--------", "Item Level: 75", "--------",
        "Adds 1 to 4 Physical Damage to Attacks (implicit)", "--------",
        "+40% to Lightning Resistance", "+30(25-35) to maximum Life", "+15% to Cold Resistance", "+20 to Dexterity", "+1 to Level of all Melee Skills",
      ].join("\n"),
    )!,
    bases,
  );

  it("offers both ring slots", () => {
    expect(slotsFor("Ring", b)).toEqual(["Ring 1", "Ring 2"]);
  });

  it("shows every stat that changes against Ring 1", () => {
    const r = compareSwap(b, ring, bases, "Ring 1");
    const row = (k: string) => r.rows.find((x) => x.key === k);
    expect(r.replaced.map((x) => x.name)).toEqual(["Doom Knuckle"]);
    expect(row("str")).toMatchObject({ before: 180, after: 170 });
    expect(row("dex")).toMatchObject({ before: 60, after: 80 });
    // (3000 / 1.5 - 20 life - 2 × 10 str) × 1.5
    expect(row("life")).toMatchObject({ before: 3000, after: 2940, estimate: true });
    expect(row("fire")).toMatchObject({ before: 75, after: 50 });
    expect(row("cold")).toMatchObject({ before: 75, after: 75 });
    expect(row("lightning")).toMatchObject({ before: 60, after: 70 });
    expect(r.warnings.join(" ")).toMatch(/Fire resistance drops below the cap: 50% of 75%/);
    expect(r.mods).toEqual([{ text: "+1 to Level of all Melee Skills", kind: "gained" }]);
  });

  it("is all gain in an empty slot", () => {
    const r = compareSwap(b, ring, bases, "Ring 2");
    expect(r.replaced).toEqual([]);
    expect(r.rows.find((x) => x.key === "lightning")).toMatchObject({ before: 60, after: 75 });
    expect(r.warnings.join(" ")).toMatch(/nothing in Ring 2/);
  });

  it("scales build DPS by weapon DPS", () => {
    const club = gearFromClipboard(
      parseItemText(["Item Class: One Hand Maces", "Rarity: Rare", "Brute Smash", "Wooden Club", "--------", "Physical Damage: 20-32", "Attacks per Second: 1.60", "--------", "Item Level: 60"].join("\n"))!,
      bases,
    );
    const r = compareSwap(b, club, bases);
    const old = weaponDps(gearFromPob(b.items["3"].raw, bases).weapon).total;
    expect(r.slot).toBe("Weapon 1");
    expect(r.rows.find((x) => x.key === "wdps")?.after).toBe(Math.round(26 * 1.6));
    expect(r.rows.find((x) => x.key === "dps")?.after).toBe(Math.round(125000.5 * ((26 * 1.6) / old)));
  });

  it("warns about spirit and requirements", () => {
    const body = gearFromClipboard(
      parseItemText(["Item Class: Body Armours", "Rarity: Rare", "Sky Coat", "Rusted Cuirass", "--------", "Armour: 300", "--------", "Requires: Level 95, 200 Str", "--------", "Item Level: 80", "--------", "-80 to Spirit"].join("\n"))!,
      bases,
    );
    const r = compareSwap(b, body, bases);
    expect(r.warnings).toContain("Not enough spirit: your skills reserve 70 and you'd have 20.");
    expect(r.warnings).toContain("Needs level 95; the build is level 90.");
    expect(r.warnings).toContain("Needs 200 Strength; you'd have 180.");
    const armour = r.rows.find((x) => x.key === "armour")!;
    // 8000 / 2 = 4000 base, minus the old chest's 261, plus 300, × 2
    expect(armour.after).toBe(Math.round((4000 - 261 + 300) * 2));
  });
});
