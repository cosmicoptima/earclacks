// Headless filmstrip renderer. Replays a deterministic fight and composites a
// grid of still frames into one PNG so the sim can be "seen" without a browser.
// Reuses the real renderer, so the trails/glow/particles are exactly what the
// browser shows. Usage: npx tsx render-frames.ts [seed]
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { makeWorld, step } from './src/sim/world';
import { DT, WORLD } from './src/sim/config';
import { render, spawnFromEvents, type View } from './src/render/renderer';

// Register a label font (napi-rs/canvas doesn't auto-load system fonts).
for (const p of [
  '/System/Library/Fonts/Supplemental/Arial.ttf',
  '/System/Library/Fonts/Helvetica.ttc',
  '/Library/Fonts/Arial.ttf',
]) {
  try {
    GlobalFonts.registerFromPath(p, 'Label');
    break;
  } catch {
    /* try next */
  }
}

const seed = Number(process.argv[2] ?? 1);
const CELL = 300;
const COLS = 4;
const ROWS = 4;
const FRAMES = COLS * ROWS;
const LABEL = 26;
const PAD = 8;

// Pass 1: how long does this fight run?
function fightLength(s: number): number {
  const w = makeWorld(s);
  let n = 0;
  while (n < 60_000 && !w.over) {
    step(w, DT);
    n++;
  }
  return n;
}
const total = fightLength(seed);
const captureEvery = Math.max(1, Math.floor(total / (FRAMES - 1)));

const mw = COLS * CELL + (COLS + 1) * PAD;
const mh = ROWS * (CELL + LABEL) + (ROWS + 1) * PAD;
const montage = createCanvas(mw, mh);
const mctx = montage.getContext('2d');
mctx.fillStyle = '#05060c';
mctx.fillRect(0, 0, mw, mh);

// One reused arena canvas; trails persist across display frames.
const live = createCanvas(CELL, CELL);
const lctx = live.getContext('2d') as unknown as CanvasRenderingContext2D;
lctx.fillStyle = '#080a12';
lctx.fillRect(0, 0, CELL, CELL);
const view: View = { scale: CELL / WORLD, ox: 0, oy: 0, dpr: 1, dt: 1 / 60 };

const w = makeWorld(seed);
let simSteps = 0;
let captured = 0;
let nextCapture = 0;

function snapshot(): void {
  const cx = PAD + (captured % COLS) * (CELL + PAD);
  const cy = PAD + Math.floor(captured / COLS) * (CELL + LABEL + PAD);
  mctx.drawImage(live, cx, cy);
  const hps = w.balls.map((b) => `${Math.ceil(Math.max(0, b.hp))}`).join(' · ');
  mctx.fillStyle = '#9fb0d0';
  mctx.font = '16px Label';
  mctx.fillText(`#${captured + 1}  t=${w.time.toFixed(1)}s   hp ${hps}`, cx + 3, cy + CELL + 18);
  captured++;
  nextCapture += captureEvery;
}

render(lctx, w, view);
snapshot();
while (captured < FRAMES && simSteps < 70_000) {
  for (let k = 0; k < 2; k++) {
    if (!w.over) {
      step(w, DT);
      spawnFromEvents(w);
      simSteps++;
    }
  }
  render(lctx, w, view);
  if (simSteps >= nextCapture) snapshot();
}
while (captured < FRAMES) {
  render(lctx, w, view);
  snapshot();
}

const out = `/Users/a/software/clacksim/render_seed${seed}.png`;
writeFileSync(out, montage.toBuffer('image/png'));
console.log(`wrote ${out}  (fight: ${total} steps, ${w.time.toFixed(2)}s, winner ${w.winner?.name ?? '—'})`);
