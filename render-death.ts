// Preview the KO impact frame across its flicker phases.
// Usage: npx tsx render-death.ts [seed]
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { writeFileSync } from 'node:fs';
import { makeWorld, step } from './src/sim/world';
import { DT, WORLD } from './src/sim/config';
import { renderImpactFrame, spawnFromEvents, spawnLens, type View } from './src/render/renderer';

for (const p of ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']) {
  try {
    GlobalFonts.registerFromPath(p, 'Label');
    break;
  } catch {
    /* next */
  }
}

const seed = Number(process.argv[2] ?? 1);
const CELL = 360;
const COLS = 4;
const PAD = 8;
const LABEL = 24;

// Target the FIRST KO in a 3-ball round — there's still an uninvolved living
// ball at that point, so we can confirm it's excluded from the frame.
function findDeathStep(s: number): number {
  const w = makeWorld(s);
  for (let n = 1; n < 60_000; n++) {
    step(w, DT);
    if (w.events.some((e) => e.kind === 'death')) return n;
    if (w.over) break;
  }
  return -1;
}
const deathStep = findDeathStep(seed);
if (deathStep < 0) {
  console.log('no death found for seed', seed);
  process.exit(0);
}

const w = makeWorld(seed);
let dx = 0;
let dy = 0;
let deathIds: number[] = [];
for (let n = 1; n <= deathStep; n++) {
  step(w, DT);
  spawnFromEvents(w);
  const d = w.events.find((e) => e.kind === 'death');
  if (d) {
    dx = d.pos.x;
    dy = d.pos.y;
    deathIds = d.ids ?? [];
  }
}

const phases = [7, 6, 5, 2]; // flicker frames, then the settled black-on-white
const mw = COLS * CELL + (COLS + 1) * PAD;
const mh = CELL + LABEL + 2 * PAD;
const montage = createCanvas(mw, mh);
const mctx = montage.getContext('2d');
mctx.fillStyle = '#05060c';
mctx.fillRect(0, 0, mw, mh);

const live = createCanvas(CELL, CELL);
const lctx = live.getContext('2d') as unknown as CanvasRenderingContext2D;
const view: View = { scale: CELL / WORLD, ox: 0, oy: 0, dpr: 1, dt: 1 / 60, arena: CELL, hudH: 0 };

for (let i = 0; i < phases.length; i++) {
  spawnLens(dx, dy, 0.85, 0.2); // fresh lens each phase so the warp/CA shows at full strength
  renderImpactFrame(lctx, w, view, phases[i], deathIds);
  const cx = PAD + i * (CELL + PAD);
  mctx.drawImage(live, cx, PAD);
  const inverted = phases[i] > 2 && phases[i] % 2 === 0;
  mctx.fillStyle = '#9fb0d0';
  mctx.font = '15px Label';
  mctx.fillText(`phase ${phases[i]} — ${inverted ? 'white-on-black' : 'black-on-white'}`, cx + 3, PAD + CELL + 16);
}

const out = `/Users/a/software/clacksim/render_death${seed}.png`;
writeFileSync(out, montage.toBuffer('image/png'));
console.log(`wrote ${out} (death at step ${deathStep})`);
