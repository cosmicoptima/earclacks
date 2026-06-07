// Zoomed, dense filmstrip centered on a single heavy collision, so the impact
// effects (fisheye warp, starburst, action lines, hitstop hold) can be seen
// frame-by-frame. Usage: npx tsx render-impact.ts [seed]
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { makeWorld, step } from './src/sim/world';
import { DT, WORLD } from './src/sim/config';
import { render, spawnFromEvents, setForceSpecial, type View } from './src/render/renderer';

for (const p of ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']) {
  try {
    GlobalFonts.registerFromPath(p, 'Label');
    break;
  } catch {
    /* next */
  }
}

const seed = Number(process.argv[2] ?? 1);
const LIVE = 460; // arena render resolution
const CELL = 300;
const COLS = 4;
const ROWS = 4;
const FRAMES = COLS * ROWS;
const LABEL = 26;
const PAD = 8;
const ZOOM = 2.4;

// Pass 1: find the first heavy ball-vs-ball collision and where it happens.
function findHit(s: number): { step: number; x: number; y: number } | null {
  const w = makeWorld(s);
  for (let n = 1; n < 60_000; n++) {
    step(w, DT);
    for (const e of w.events) if (e.kind === 'ball' && (e.hpFrac ?? 1) < 0.3) return { step: n, x: e.pos.x, y: e.pos.y };
    if (w.over) break;
  }
  return null;
}
const hit = findHit(seed);
if (!hit) {
  console.log('no heavy collision found for seed', seed);
  process.exit(0);
}

const mw = COLS * CELL + (COLS + 1) * PAD;
const mh = ROWS * (CELL + LABEL) + (ROWS + 1) * PAD;
const montage = createCanvas(mw, mh);
const mctx = montage.getContext('2d');
mctx.fillStyle = '#05060c';
mctx.fillRect(0, 0, mw, mh);

const live = createCanvas(LIVE, LIVE);
const lctx = live.getContext('2d') as unknown as CanvasRenderingContext2D;
lctx.fillStyle = '#080a12';
lctx.fillRect(0, 0, LIVE, LIVE);
const view: View = { scale: LIVE / WORLD, ox: 0, oy: 0, dpr: 1, dt: 1 / 60 };

const w = makeWorld(seed);
let s = 0;
const prerollEnd = Math.max(0, hit.step - 2);
for (; s < prerollEnd - 12; s++) {
  step(w, DT);
  spawnFromEvents(w);
}
for (let f = 0; f < 6 && s < prerollEnd; f++) {
  for (let k = 0; k < 2 && s < prerollEnd; k++) {
    step(w, DT);
    spawnFromEvents(w);
    s++;
  }
  render(lctx, w, view);
}

const cropPx = LIVE / ZOOM;
const lx = hit.x * (LIVE / WORLD);
const ly = hit.y * (LIVE / WORLD);
const srcX = Math.max(0, Math.min(LIVE - cropPx, lx - cropPx / 2));
const srcY = Math.max(0, Math.min(LIVE - cropPx, ly - cropPx / 2));

setForceSpecial(true); // force the targeted low-HP hit to fire its special so we can see it

for (let f = 0; f < FRAMES; f++) {
  for (let k = 0; k < 2; k++) {
    step(w, DT);
    spawnFromEvents(w);
    s++;
  }
  render(lctx, w, view);
  const cx = PAD + (f % COLS) * (CELL + PAD);
  const cy = PAD + Math.floor(f / COLS) * (CELL + LABEL + PAD);
  mctx.drawImage(live, srcX, srcY, cropPx, cropPx, cx, cy, CELL, CELL);
  mctx.fillStyle = '#9fb0d0';
  mctx.font = '16px Label';
  mctx.fillText(`frame ${f + 1}  (+${((f * 2) / 120).toFixed(3)}s)`, cx + 3, cy + CELL + 18);
}

const out = `/Users/a/software/clacksim/render_impact${seed}.png`;
writeFileSync(out, montage.toBuffer('image/png'));
console.log(`wrote ${out}  (heavy hit at step ${hit.step}, zoom ${ZOOM}x on impact)`);
