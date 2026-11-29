// Heavy atlas work off the page's thread: decoding shots, finding icons and nodes, lining shots
// up and painting the big map. The page talks to it through atlasWorker() in client.ts.

import {
  ATLAS_HUD,
  AtlasCanvas,
  findBadges,
  findNodes,
  matchPair,
  prepareShot,
  type MaskRect,
  type Mat3,
  type RgbaImage,
  type ShotPrep,
} from "@poe-nav/core";

export type WorkerRequest =
  | { op: "detect"; id: string; blob: Blob; mask: MaskRect[] }
  | { op: "match"; a: { id: string; blob: Blob; mask: MaskRect[] }; b: { id: string; blob: Blob; mask: MaskRect[] } }
  | { op: "compose"; shots: { blob: Blob; h: Mat3; mask: MaskRect[] }[]; bounds: { x: number; y: number; width: number; height: number }; scale: number }
  | { op: "forget"; id: string };

async function decode(blob: Blob): Promise<RgbaImage> {
  const bmp = await createImageBitmap(blob);
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, c.width, c.height);
}

// prepared shots are kept so a new shot can be matched against all earlier ones quickly
const preps = new Map<string, ShotPrep>();

async function prep(s: { id: string; blob: Blob; mask: MaskRect[] }, img?: RgbaImage): Promise<ShotPrep> {
  let p = preps.get(s.id);
  if (!p) {
    p = prepareShot(img ?? (await decode(s.blob)), [...ATLAS_HUD, ...s.mask]);
    preps.set(s.id, p);
  }
  return p;
}

async function handle(req: WorkerRequest): Promise<unknown> {
  switch (req.op) {
    case "detect": {
      const img = await decode(req.blob);
      const mask = [...ATLAS_HUD, ...req.mask];
      const r = Math.round(img.height / 97);
      const badges = findBadges(img, mask, r);
      const marks = findNodes(img, mask);
      await prep(req, img);
      return { width: img.width, height: img.height, r, badges, marks };
    }
    case "match": {
      const a = await prep(req.a), b = await prep(req.b);
      return matchPair(a, b) ?? null;
    }
    case "compose": {
      const canvas = new AtlasCanvas(req.bounds, req.scale);
      for (const s of req.shots) canvas.paint(await decode(s.blob), s.h, [...ATLAS_HUD, ...s.mask]);
      const c = new OffscreenCanvas(canvas.width, canvas.height);
      c.getContext("2d")!.putImageData(new ImageData(canvas.data as Uint8ClampedArray<ArrayBuffer>, canvas.width, canvas.height), 0, 0);
      return await c.convertToBlob({ type: "image/jpeg", quality: 0.88 });
    }
    case "forget":
      preps.delete(req.id);
      return null;
  }
}

self.onmessage = async (e: MessageEvent<{ n: number; req: WorkerRequest }>) => {
  const { n, req } = e.data;
  try {
    (self as unknown as Worker).postMessage({ n, ok: await handle(req) });
  } catch (err) {
    (self as unknown as Worker).postMessage({ n, error: err instanceof Error ? err.message : String(err) });
  }
};
