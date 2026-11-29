// Where the game's HUD covers the atlas in a screenshot, so stitching and detection skip it.

/** A rectangle of the screen to ignore, as fractions of the shot's width and height. */
export interface MaskRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Where PoE2 draws HUD over the atlas (fractions of the screen): the World / Act tabs and search
 * box along the top, the buttons down both edges, the life and mana globes and skill bar along
 * the bottom.
 */
export const ATLAS_HUD: MaskRect[] = [
  // top strip, World title and act tabs, search box
  { x0: 0, y0: 0, x1: 1, y1: 0.035 },
  { x0: 0.38, y0: 0, x1: 0.61, y1: 0.08 },
  { x0: 0.2, y0: 0, x1: 0.29, y1: 0.045 },
  // buttons down the left edge, and the right edge
  { x0: 0, y0: 0, x1: 0.035, y1: 0.32 },
  { x0: 0, y0: 0, x1: 0.012, y1: 1 },
  { x0: 0.95, y0: 0.25, x1: 1, y1: 0.6 },
  { x0: 0.985, y0: 0, x1: 1, y1: 1 },
  { x0: 0.88, y0: 0, x1: 1, y1: 0.05 },
  // life and mana globes, skill bar, life / mana numbers
  { x0: 0, y0: 0.79, x1: 0.225, y1: 1 },
  { x0: 0, y0: 0.72, x1: 0.085, y1: 1 },
  { x0: 0.765, y0: 0.83, x1: 1, y1: 1 },
  { x0: 0.89, y0: 0.73, x1: 1, y1: 1 },
  { x0: 0, y0: 0.97, x1: 1, y1: 1 },
];

/** Is this pixel (in a shot of size w×h) part of the map rather than the HUD? */
export function onMap(x: number, y: number, w: number, h: number, mask: MaskRect[] = ATLAS_HUD): boolean {
  const fx = x / w, fy = y / h;
  for (const r of mask) if (fx >= r.x0 && fx < r.x1 && fy >= r.y0 && fy < r.y1) return false;
  return true;
}
