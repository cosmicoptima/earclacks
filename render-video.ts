// Record a full playthrough to MP4 by replaying the exact main-loop logic
// (hitstop, death-holds, specials, winner banner) headlessly and piping raw
// frames to ffmpeg. Usage: npx tsx render-video.ts [seed]
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { spawn } from 'node:child_process';
import { makeWorld, step } from './src/sim/world';
import { DT, WORLD } from './src/sim/config';
import { render, renderImpactFrame, drawHud, spawnFromEvents, clearEffects, spawnLens, type View } from './src/render/renderer';

for (const p of ['/System/Library/Fonts/Supplemental/Arial.ttf', '/System/Library/Fonts/Helvetica.ttc']) {
  try {
    GlobalFonts.registerFromPath(p, 'ui-sans-serif');
    break;
  } catch {
    /* next */
  }
}

const seed = Number(process.argv[2] ?? 1);
const ARENA = 720;
const HUD = 74;
const FPS = 60;
const W = ARENA;
const H = ARENA + HUD; // 794 — even, ok for yuv420p
const out = `/Users/a/software/clacksim/playthrough_seed${seed}.mp4`;

const cnv = createCanvas(W, H);
const ctx = cnv.getContext('2d') as unknown as CanvasRenderingContext2D;
ctx.fillStyle = '#080a12';
ctx.fillRect(0, 0, W, H);
const view: View = { scale: ARENA / WORLD, ox: 0, oy: 0, dpr: 1, dt: 1 / FPS, arena: ARENA, hudH: HUD };

const ff = spawn(
  'ffmpeg',
  [
    '-y', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${W}x${H}`, '-framerate', `${FPS}`,
    '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out,
  ],
  { stdio: ['pipe', 'ignore', 'inherit'] },
);

async function writeFrame(): Promise<void> {
  const data = ctx.getImageData(0, 0, W, H).data;
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (!ff.stdin.write(buf)) await new Promise((res) => ff.stdin.once('drain', res));
}

const w = makeWorld(seed);
let hitstop = 0;
let deathHold = 0;
let deathIds: number[] = [];
let endHold = -1;
let frames = 0;
const MAX = FPS * 60;

while (frames < MAX) {
  if (deathHold > 0) {
    deathHold--;
    renderImpactFrame(ctx, w, view, deathHold + 1, deathIds);
    drawHud(ctx, w, view);
    await writeFrame();
    frames++;
    continue;
  }
  if (hitstop > 0) {
    hitstop--;
    render(ctx, w, view);
    drawHud(ctx, w, view);
    await writeFrame();
    frames++;
    continue;
  }
  if (!w.over) {
    let special = false;
    let died = false;
    for (let s = 0; s < 2; s++) {
      step(w, DT);
      if (spawnFromEvents(w)) special = true;
      const death = w.events.find((e) => e.kind === 'death');
      if (death) {
        clearEffects();
        spawnLens(death.pos.x, death.pos.y, 0.85, 0.2);
        deathIds = death.ids ?? [];
        deathHold = 12;
        renderImpactFrame(ctx, w, view, deathHold, deathIds);
        drawHud(ctx, w, view);
        await writeFrame();
        frames++;
        died = true;
        break;
      }
    }
    if (died) continue;
    if (special) hitstop = 3;
    render(ctx, w, view);
    drawHud(ctx, w, view);
    await writeFrame();
    frames++;
  } else {
    if (endHold < 0) endHold = FPS * 3;
    render(ctx, w, view);
    drawHud(ctx, w, view);
    await writeFrame();
    frames++;
    if (--endHold <= 0) break;
  }
}

ff.stdin.end();
await new Promise((res) => ff.on('close', res));
console.log(`wrote ${out} (${frames} frames, ${(frames / FPS).toFixed(1)}s)`);
