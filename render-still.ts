// Single full frame (arena + HUD band) for verifying the stat readout layout.
// Usage: npx tsx render-still.ts [seed] [steps]
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { makeWorld, step } from './src/sim/world';
import { DT, WORLD } from './src/sim/config';
import { render, drawHud, spawnFromEvents, type View } from './src/render/renderer';

for (const p of ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']) {
  try {
    GlobalFonts.registerFromPath(p, 'Label');
    break;
  } catch {
    /* next */
  }
}

const seed = Number(process.argv[2] ?? 1);
const steps = Number(process.argv[3] ?? 700);
const types = process.argv[4] && process.argv[5] ? [process.argv[4], process.argv[5]] : undefined;
const ARENA = 600;
const HUD = 74;

const cnv = createCanvas(ARENA, ARENA + HUD);
const ctx = cnv.getContext('2d') as unknown as CanvasRenderingContext2D;
ctx.fillStyle = '#080a12';
ctx.fillRect(0, 0, ARENA, ARENA + HUD);
const view: View = { scale: ARENA / WORLD, ox: 0, oy: 0, dpr: 1, dt: 1 / 60, arena: ARENA, hudH: HUD };

// Render every frame (like the real loop) so transient effects age out instead
// of piling up into the final still.
const w = makeWorld(seed, types);
let n = 0;
while (n < steps) {
  for (let k = 0; k < 2 && n < steps; k++) {
    step(w, DT);
    spawnFromEvents(w);
    n++;
  }
  render(ctx, w, view);
}
drawHud(ctx, w, view);

const out = `/Users/a/software/clacksim/render_still${seed}.png`;
writeFileSync(out, cnv.toBuffer('image/png'));
console.log(`wrote ${out} (t=${w.time.toFixed(2)}s)`);
