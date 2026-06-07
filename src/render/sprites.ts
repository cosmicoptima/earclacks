// Editable pixel-art weapon sprites. Each is a tiny grid of characters; every
// non-empty char maps to a palette color. Drawn chunky (one fillRect per pixel)
// so it's crisp at any rotation/scale, tints trivially, and — key for the KO
// impact frame — silhouettes for free (any non-empty pixel -> the silhouette
// color). The grid's "up" (row 0) is the outward/blade end; handle at the bottom.
export type Sprite = { w: number; h: number; rows: string[]; palette: Record<string, string> };

export const SPRITES: Record<string, Sprite> = {
  sword: {
    w: 5,
    h: 11,
    rows: [
      '..#..',
      '..#..',
      '..#..',
      '..#..',
      '..#..',
      '.###.',
      'ggggg',
      '..h..',
      '..h..',
      '..h..',
      '..o..',
    ],
    palette: { '#': '#e9eef7', g: '#d8b24a', h: '#7a5230', o: '#caa15e' },
  },
  axe: {
    w: 6,
    h: 11,
    rows: [
      '...h..',
      '.AAAh.',
      'AAAAh.',
      'AAAAh.',
      'AAAAh.',
      '.AAAh.',
      '...h..',
      '...h..',
      '...h..',
      '...h..',
      '...o..',
    ],
    palette: { A: '#cdd6e2', h: '#7a5230', o: '#caa15e' },
  },
  katana: {
    w: 5,
    h: 13,
    rows: [
      '...#.',
      '..##.',
      '..#..',
      '..#..',
      '..#..',
      '..#..',
      '..#..',
      '..#..',
      '..#..',
      '.gg..',
      '..h..',
      '..h..',
      '..o..',
    ],
    palette: { '#': '#bfeee6', g: '#caa15e', h: '#3a3a46', o: '#5be0d0' },
  },
  spike: {
    w: 3,
    h: 5,
    rows: [
      '.#.',
      '.#.',
      '###',
      '###',
      'ooo',
    ],
    palette: { '#': '#d8ffe9', o: '#2aa86a' },
  },
  hammer: {
    w: 6,
    h: 11,
    rows: [
      'HHHHHH',
      'HHHHHH',
      'HHHHHH',
      '..hh..',
      '..hh..',
      '..hh..',
      '..hh..',
      '..hh..',
      '..hh..',
      '..hh..',
      '..oo..',
    ],
    palette: { H: '#aeb6c4', h: '#7a5230', o: '#caa15e' },
  },
  // 8-point throwing star with a center hole — its own steel color, like the
  // other weapons keep their material color.
  shuriken: {
    w: 7,
    h: 7,
    rows: [
      '...#...',
      '.#.#.#.',
      '..#o#..',
      '##o.o##',
      '..#o#..',
      '.#.#.#.',
      '...#...',
    ],
    palette: { '#': '#dfe6f0', o: '#9aa6b8' },
  },
};

// Draw a sprite centered at (cx, cy) in world space, rotated by `angle`, with
// each pixel `px` world units. `silhouette` overrides every pixel's color.
export function drawSprite(
  ctx: CanvasRenderingContext2D,
  sprite: Sprite,
  cx: number,
  cy: number,
  angle: number,
  px: number,
  silhouette?: string,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  const ox = (-sprite.w * px) / 2;
  const oy = (-sprite.h * px) / 2;
  for (let r = 0; r < sprite.h; r++) {
    const row = sprite.rows[r];
    for (let c = 0; c < sprite.w; c++) {
      const ch = row[c];
      if (!ch || ch === '.' || ch === ' ') continue;
      ctx.fillStyle = silhouette ?? sprite.palette[ch] ?? '#ffffff';
      // slight overlap (px + 0.6) hides seams between rotated pixels
      ctx.fillRect(ox + c * px, oy + r * px, px + 0.6, px + 0.6);
    }
  }
  ctx.restore();
}
