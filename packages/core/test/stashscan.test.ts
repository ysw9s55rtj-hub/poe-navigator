import { describe, expect, it } from "vitest";
import { confidence, findSlots, iconFeature, matchSlot, slotFeature, tierMark, withTier, type RgbaImage } from "../src/stashscan";

function blank(w: number, h: number, rgb: [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], i * 4);
  return { width: w, height: h, data };
}
function rect(img: RgbaImage, x: number, y: number, w: number, h: number, rgb: [number, number, number]) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) img.data.set([...rgb, 255], (j * img.width + i) * 4);
}

// a stash-like picture: grey-brown background, navy filled slots with a coloured shape inside
const SIZE = 48;
function stash() {
  const img = blank(400, 200, [52, 48, 44]);
  const slots = [
    { x: 20, y: 20, colour: [200, 40, 40] as [number, number, number] },
    { x: 80, y: 20, colour: [40, 200, 60] as [number, number, number] },
    { x: 140, y: 20, colour: [220, 200, 60] as [number, number, number] },
    { x: 20, y: 90, colour: [200, 40, 40] as [number, number, number] },
  ];
  for (const s of slots) {
    rect(img, s.x, s.y, SIZE, SIZE, [10, 8, 40]);
    rect(img, s.x + 14, s.y + 14, 20, 20, s.colour);
  }
  return { img, slots };
}
function icon(colour: [number, number, number]): RgbaImage {
  const img = blank(64, 64, [0, 0, 0]);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 0;
  rect(img, 18, 18, 28, 28, colour);
  return img;
}

describe("stash screen reading", () => {
  it("finds the filled slots", () => {
    const { img, slots } = stash();
    const found = findSlots(img);
    expect(found.length).toBe(slots.length);
    for (const s of slots) expect(found.some((f) => Math.abs(f.x - s.x) <= 3 && Math.abs(f.y - s.y) <= 3)).toBe(true);
  });

  it("matches each slot to the closest item picture", () => {
    const { img } = stash();
    const refs = [
      { name: "Red", feature: iconFeature(icon([200, 40, 40])) },
      { name: "Green", feature: iconFeature(icon([40, 200, 60])) },
      { name: "Yellow", feature: iconFeature(icon([220, 200, 60])) },
    ];
    const names = findSlots(img)
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((s) => matchSlot(slotFeature(img, s), refs, 3)[0].name);
    expect(names).toEqual(["Red", "Green", "Yellow", "Red"]);
  });

  it("rates a clear winner as sure and a tie as unsure", () => {
    expect(confidence([{ name: "a", distance: 500 }, { name: "b", distance: 2000 }])).toBe("sure");
    expect(confidence([{ name: "a", distance: 3500 }, { name: "b", distance: 3600 }])).toBe("unsure");
  });

  it("reads the II / III tier mark", () => {
    const img = blank(300, 100, [10, 8, 40]);
    const mark = (x0: number, bars: number) => {
      for (let k = 0; k < bars; k++) rect(img, x0 + 70 + k * 6, 70, 3, 20, [190, 190, 185]);
    };
    mark(0, 2);
    mark(100, 3);
    expect(tierMark(img, { x: 0, y: 0, size: 100 })).toBe(2);
    expect(tierMark(img, { x: 100, y: 0, size: 100 })).toBe(3);
    expect(tierMark(img, { x: 200, y: 0, size: 100 })).toBe(0);
  });

  it("swaps to the tier's name only within a tiered family", () => {
    const names = new Set(["Orb of Transmutation", "Greater Orb of Transmutation", "Perfect Orb of Transmutation", "Lesser Jeweller's Orb", "Greater Jeweller's Orb", "Divine Orb"]);
    expect(withTier("Greater Orb of Transmutation", 0, names)).toBe("Orb of Transmutation");
    expect(withTier("Orb of Transmutation", 3, names)).toBe("Perfect Orb of Transmutation");
    expect(withTier("Greater Jeweller's Orb", 0, names)).toBe("Greater Jeweller's Orb");
    expect(withTier("Divine Orb", 2, names)).toBe("Divine Orb");
  });
});
