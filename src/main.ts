// Browser entry: drives the sim with a fixed-timestep accumulator (so the sim
// is framerate-independent) and renders each frame. On a win it pauses, then
// reseeds and runs the next fight.
import { makeWorld, step, type World } from './sim/world';
import { DT, WORLD } from './sim/config';
import { render, renderImpactFrame, drawHud, drawWinnerBanner, spawnFromEvents, clearEffects, spawnLens, toggleHitbox, type View } from './render/renderer';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d')!;

const view: View = { scale: 1, ox: 0, oy: 0, dpr: Math.min(2, window.devicePixelRatio || 1), dt: 0 };

const HUD_H = 74; // css px stat band below the arena
function resize(): void {
  const arena = Math.max(240, Math.min(window.innerWidth, window.innerHeight - HUD_H) - 24);
  canvas.style.width = `${arena}px`;
  canvas.style.height = `${arena + HUD_H}px`;
  canvas.width = Math.floor(arena * view.dpr);
  canvas.height = Math.floor((arena + HUD_H) * view.dpr);
  view.scale = arena / WORLD;
  view.ox = 0;
  view.oy = 0;
  view.arena = arena;
  view.hudH = HUD_H;
}
window.addEventListener('resize', resize);
resize();

// Press `h` to toggle the hitbox debug overlay.
window.addEventListener('keydown', (e) => {
  if (e.key === 'h') toggleHitbox();
});

// Random starting seed so each page load opens on a different matchup (each
// fight is still fully deterministic for its seed — only the entry point varies).
let seed = 1 + Math.floor(Math.random() * 100000);
let world: World = makeWorld(seed);
let resetAt = 0;
let acc = 0;
let hitstop = 0; // frames frozen after a hit — length scales with the damage dealt (the HP tick)
let deathHold = 0; // frames to hold the stark KO impact frame
let deathIds: number[] = [];
let pendingDeath: { ids: number[]; x: number; y: number } | null = null; // KO queued until HP finishes draining
let last = performance.now();

function frame(now: number): void {
  view.dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (deathHold > 0) {
    deathHold--;
    renderImpactFrame(ctx, world, view, deathHold + 1, deathIds);
    drawHud(ctx, world, view);
    requestAnimationFrame(frame);
    return;
  }

  if (hitstop > 0) {
    // Frozen, but the renderer keeps draining displayHp 1/frame — the HP tick.
    hitstop--;
    render(ctx, world, view);
    drawHud(ctx, world, view);
    requestAnimationFrame(frame);
    return;
  }

  // Drain finished: if a KO was queued, the victim's HP has now ticked to 0, so
  // start the impact frame (no winner banner can sneak in before it).
  if (pendingDeath) {
    clearEffects();
    spawnLens(pendingDeath.x, pendingDeath.y, 0.85, 0.2);
    deathIds = pendingDeath.ids;
    deathHold = 12;
    pendingDeath = null;
    renderImpactFrame(ctx, world, view, deathHold, deathIds);
    drawHud(ctx, world, view);
    requestAnimationFrame(frame);
    return;
  }

  if (!world.over) {
    acc += view.dt;
    let maxDmg = 0;
    while (acc >= DT) {
      step(world, DT);
      maxDmg = Math.max(maxDmg, spawnFromEvents(world));
      const death = world.events.find((e) => e.kind === 'death');
      if (death) {
        pendingDeath = { ids: death.ids ?? [], x: death.pos.x, y: death.pos.y };
        acc = 0;
        break;
      }
      acc -= DT;
    }
    if (maxDmg > 0) hitstop = Math.min(24, Math.round(maxDmg)); // freeze N frames per N damage (cap so a huge crit still resolves)
  } else if (resetAt === 0) {
    resetAt = now + 2400;
  } else if (now >= resetAt) {
    seed++;
    world = makeWorld(seed);
    resetAt = 0;
    acc = 0;
  }

  render(ctx, world, view);
  if (world.over && !pendingDeath) drawWinnerBanner(ctx, world);
  drawHud(ctx, world, view);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
