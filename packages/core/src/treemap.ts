// Squarified treemap layout (Bruls, Huizing, van Wijk). Pure function so it can be unit tested.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Tile<T> extends Rect {
  datum: T;
}

function worst(row: number[], side: number): number {
  const s = row.reduce((a, b) => a + b, 0);
  const max = Math.max(...row);
  const min = Math.min(...row);
  const s2 = s * s;
  const side2 = side * side;
  return Math.max((side2 * max) / s2, s2 / (side2 * min));
}

export function squarify<T>(data: T[], weight: (d: T) => number, bounds: Rect): Tile<T>[] {
  const items = data
    .map((d) => ({ d, w: weight(d) }))
    .filter((x) => x.w > 0 && Number.isFinite(x.w))
    .sort((a, b) => b.w - a.w);
  const total = items.reduce((a, b) => a + b.w, 0);
  if (!items.length || total <= 0) return [];
  const scale = (bounds.w * bounds.h) / total;
  const areas = items.map((x) => x.w * scale);

  const tiles: Tile<T>[] = [];
  let rect = { ...bounds };
  let i = 0;
  while (i < areas.length) {
    const side = Math.min(rect.w, rect.h);
    const row: number[] = [areas[i]];
    let j = i + 1;
    while (j < areas.length && worst([...row, areas[j]], side) <= worst(row, side)) {
      row.push(areas[j]);
      j++;
    }
    const rowSum = row.reduce((a, b) => a + b, 0);
    const horizontal = rect.w >= rect.h; // lay the row along the short side
    const thickness = rowSum / side;
    let offset = 0;
    row.forEach((a, k) => {
      const len = a / thickness;
      const datum = items[i + k].d;
      tiles.push(
        horizontal
          ? { x: rect.x, y: rect.y + offset, w: thickness, h: len, datum }
          : { x: rect.x + offset, y: rect.y, w: len, h: thickness, datum },
      );
      offset += len;
    });
    rect = horizontal
      ? { x: rect.x + thickness, y: rect.y, w: rect.w - thickness, h: rect.h }
      : { x: rect.x, y: rect.y + thickness, w: rect.w, h: rect.h - thickness };
    i = j;
  }
  return tiles;
}

/** Diverging colour for a percent change: red for falling, green for rising, grey near zero. */
export function changeColor(pct: number | undefined, clamp = 30): string {
  if (pct === undefined || !Number.isFinite(pct)) return "hsl(220 10% 30%)";
  const t = Math.max(-1, Math.min(1, pct / clamp));
  const hue = t >= 0 ? 145 : 0;
  const sat = 15 + 50 * Math.abs(t);
  const light = 28 + 8 * Math.abs(t);
  return `hsl(${hue} ${sat.toFixed(0)}% ${light.toFixed(0)}%)`;
}
