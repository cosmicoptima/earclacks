// Everything here is presentation-only and may use Math.random freely — none of
// it feeds back into the sim, so determinism is preserved. Particles, screen
// shake, glow, motion trails, plus impact effects: a cheap camera zoom-punch,
// stark impact-frame starbursts, and radial action lines.
import type { World, Ball } from '../sim/world';
import { SPRITES, drawSprite } from './sprites';

export type View = {
  scale: number; // world units -> css px
  ox: number;
  oy: number;
  dpr: number;
  dt: number; // real seconds since last frame (for render-only animation)
  arena?: number; // css px size of the square arena (for HUD layout)
  hudH?: number; // css px height of the bottom stat band
};

type Particle = { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string };
type Burst = { x: number; y: number; age: number; dur: number; intensity: number; rot: number };
type Punch = { x: number; y: number; age: number; dur: number; amount: number };
type Flash = { x: number; y: number; age: number; dur: number; intensity: number; c0: string; c1: string };
type Lens = { x: number; y: number; age: number; dur: number; strength: number };

let particles: Particle[] = [];
let bursts: Burst[] = [];
let punch: Punch | null = null;
let flash: Flash | null = null;
let lens: Lens | null = null;
let shake = 0;
// On-ball HP animates down toward the real value at 1/frame — the satisfying
// chip-by-chip tick. Snaps up instantly on a new round / heal.
const displayHp = new Map<number, number>();
function dispHp(b: Ball): number {
  const cur = displayHp.get(b.id);
  const v = cur === undefined || b.hp >= cur ? b.hp : Math.max(b.hp, cur - 1);
  displayHp.set(b.id, v);
  return v;
}

function pushParticle(pos: { x: number; y: number }, color: string, spread: number): void {
  const a = Math.random() * Math.PI * 2;
  const sp = 80 + Math.random() * spread;
  particles.push({ x: pos.x, y: pos.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.45, max: 0.45, color });
}

// Draw a ball's orbiting weapon sprite, oriented along the blade.
function drawWeapon(ctx: CanvasRenderingContext2D, b: Ball, silhouette?: string): void {
  const sprite = SPRITES[b.spriteId];
  if (!sprite) return;
  const innerR = b.radius * 0.55; // handle tucks into the body
  const outerR = b.radius + b.bladeLen; // tip lines up with the hitbox tip
  const px = (outerR - innerR) / sprite.h; // sprite length matches the blade reach (and grows with radius)
  const mid = (innerR + outerR) / 2;
  const cx = b.pos.x + Math.cos(b.wAngle) * mid;
  const cy = b.pos.y + Math.sin(b.wAngle) * mid;
  drawSprite(ctx, sprite, cx, cy, b.wAngle + Math.PI / 2, px, silhouette);
}

// Debug overlay (toggle with `h`): the blade segment expanded by hitR is the
// actual hit extent — compare it to the sprite to spot misalignment.
let showHitbox = true; // on by default so you can inspect; press `h` to hide
export function toggleHitbox(): void {
  showHitbox = !showHitbox;
}
function drawHitboxes(ctx: CanvasRenderingContext2D, w: World): void {
  ctx.lineCap = 'round';
  for (const b of w.balls) {
    if (b.hp <= 0) continue;
    if (b.armed) {
      const dx = Math.cos(b.wAngle);
      const dy = Math.sin(b.wAngle);
      const x0 = b.pos.x + dx * b.radius * 0.96;
      const y0 = b.pos.y + dy * b.radius * 0.96;
      const x1 = b.pos.x + dx * (b.radius + b.bladeLen);
      const y1 = b.pos.y + dy * (b.radius + b.bladeLen);
      ctx.strokeStyle = 'rgba(255,70,70,0.35)'; // blade capsule (± hitR)
      ctx.lineWidth = b.hitR * 2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,240,0,0.9)'; // center line
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    // Body radius — for Grower this *is* the hitbox (contact damage).
    ctx.strokeStyle = b.armed ? 'rgba(120,200,255,0.8)' : 'rgba(255,240,0,0.9)';
    ctx.lineWidth = b.armed ? 2 : 3;
    ctx.beginPath();
    ctx.arc(b.pos.x, b.pos.y, b.radius, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
  ctx.lineWidth = 1;
}

// Trigger the lens warp + chromatic aberration at a point — used to give the
// KO frame the same treatment as a special hit.
export function spawnLens(x: number, y: number, strength: number, dur: number): void {
  lens = { x, y, age: 0, dur, strength };
}

// Wipe all transient hit juice. Called on a KO so the death frame and its
// aftermath show ONLY the balls — nothing left over from the killing blow.
export function clearEffects(): void {
  particles = [];
  bursts = [];
  punch = null;
  flash = null;
  lens = null;
  shake = 0;
  displayHp.clear(); // snap HP readouts to truth so a drained corpse doesn't linger
}

// Append an alpha byte to a #rrggbb color (alpha in 0..1).
function hexA(hex: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  return hex + Math.round(a * 255).toString(16).padStart(2, '0');
}

// Pull this frame's collisions out of the world and turn them into juice.
// Every hit throws particles + a little shake. A hit's freeze and flourish scale
// with the damage it dealt: a 1-damage chip is a 1-frame tick, while a big
// (late-game / crit) hit earns the starburst + aura + zoom + lens. Returns the
// largest single hit's damage this call, which the loop turns into freeze frames.
export function spawnFromEvents(w: World): number {
  let maxDmg = 0;
  for (const e of w.events) {
    if (e.kind === 'death') continue; // the main loop owns the KO sequence
    if (e.kind === 'wall' || e.kind === 'bounce') {
      shake = Math.max(shake, 3 + (e.intensity ?? 0) * 8);
      for (let k = 0; k < 3; k++) pushParticle(e.pos, e.kind === 'bounce' ? '#9fb4e6' : '#5a78b0', 130);
    } else if (e.kind === 'parry') {
      shake = Math.max(shake, 9);
      for (let k = 0; k < 10; k++) pushParticle(e.pos, k % 2 ? '#ffffff' : '#ffd23b', 280);
    } else if (e.kind === 'hit') {
      const dmg = e.damage ?? 1;
      maxDmg = Math.max(maxDmg, dmg);
      if (e.slice) {
        // Katana tick: a small teal slash, no big flourish.
        shake = Math.max(shake, 4);
        for (let k = 0; k < 5; k++) pushParticle(e.pos, '#5be0d0', 220);
        continue;
      }
      shake = Math.max(shake, 6 + Math.min(1, dmg / 12) * 16);
      const count = 5 + Math.min(20, dmg * 2);
      const col = e.crit ? '#ffd23b' : '#ffffff'; // crits spit gold (so small crits still read)
      for (let k = 0; k < count; k++) pushParticle(e.pos, col, 300);
      if (dmg >= 4) {
        // Flourish is purely damage-driven now — a small early crit gets gold
        // sparks but no big flash; the flash unlocks as crits scale up.
        const drama = Math.min(1, dmg / 18);
        const cols = e.colors ?? ['#ffffff', '#ffffff'];
        punch = { x: e.pos.x, y: e.pos.y, age: 0, dur: 0.3, amount: 0.05 + drama * 0.1 };
        bursts.push({ x: e.pos.x, y: e.pos.y, age: 0, dur: 0.28, intensity: 0.6 + drama * 0.6, rot: Math.random() * Math.PI * 2 });
        flash = { x: e.pos.x, y: e.pos.y, age: 0, dur: 0.3, intensity: 0.6 + drama * 0.6, c0: cols[0], c1: cols[1] };
        lens = { x: e.pos.x, y: e.pos.y, age: 0, dur: 0.26, strength: 0.5 + drama * 0.4 };
      }
    }
  }
  return maxDmg;
}

// Stark impact-frame starburst + radial action lines, drawn crisp on top.
function drawBursts(ctx: CanvasRenderingContext2D, view: View): void {
  for (const b of bursts) {
    const p = Math.min(1, b.age / b.dur);
    const a = 1 - p;
    if (a <= 0) continue;
    const base = 34 + b.intensity * 64;

    // A white spiky star, only in the first instant.
    if (p < 0.45) {
      ctx.globalAlpha = 1 - p / 0.45;
      ctx.fillStyle = '#ffffff';
      const spikes = 10;
      const rO = base * 1.1 * (0.6 + p);
      const rI = rO * 0.42;
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const ang = b.rot * 0.5 + (i / (spikes * 2)) * Math.PI * 2;
        const rr = i % 2 === 0 ? rO : rI;
        const x = b.x + Math.cos(ang) * rr;
        const y = b.y + Math.sin(ang) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}

// Weak, global lens warp + chromatic aberration, centered on a special impact.
// One pass over the arena pixels; only ever active during a (rare, brief)
// special hit, so the full-screen read stays affordable.
function applyLens(ctx: CanvasRenderingContext2D, view: View): void {
  if (!lens) return;
  const prog = Math.min(1, lens.age / lens.dur);
  const str = lens.strength * (1 - prog);
  if (str <= 0.02) return;

  const cw = ctx.canvas.width;
  const ah = Math.round((view.arena ?? cw / view.dpr) * view.dpr); // arena only — leave the HUD alone
  const cx = (lens.x * view.scale + view.ox) * view.dpr;
  const cy = (lens.y * view.scale + view.oy) * view.dpr;
  const R = Math.hypot(cw, ah);
  const bulge = str * 0.06; // very weak — magnify the center a few %
  const caOff = 1 + str * 5; // chromatic aberration radial offset (px)

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const src = ctx.getImageData(0, 0, cw, ah);
  const sd = src.data;
  const out = ctx.createImageData(cw, ah);
  const od = out.data;
  const STEP = 2; // sample one pixel per 2x2 block (~4x cheaper); the warp is soft enough to hide it
  for (let y = 0; y < ah; y += STEP) {
    for (let x = 0; x < cw; x += STEP) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy) || 1;
      const sc = 1 - bulge * (1 - Math.min(1, d / R));
      const gx = cx + dx * sc;
      const gy = cy + dy * sc;
      const dirx = dx / d;
      const diry = dy / d;
      const rx = Math.min(cw - 1, Math.max(0, Math.round(gx + dirx * caOff)));
      const ry = Math.min(ah - 1, Math.max(0, Math.round(gy + diry * caOff)));
      const gxi = Math.min(cw - 1, Math.max(0, Math.round(gx)));
      const gyi = Math.min(ah - 1, Math.max(0, Math.round(gy)));
      const bx = Math.min(cw - 1, Math.max(0, Math.round(gx - dirx * caOff)));
      const by = Math.min(ah - 1, Math.max(0, Math.round(gy - diry * caOff)));
      const r = sd[(ry * cw + rx) * 4];
      const g = sd[(gyi * cw + gxi) * 4 + 1];
      const bl = sd[(by * cw + bx) * 4 + 2];
      for (let yy = y; yy < y + STEP && yy < ah; yy++) {
        for (let xx = x; xx < x + STEP && xx < cw; xx++) {
          const di = (yy * cw + xx) * 4;
          od[di] = r;
          od[di + 1] = g;
          od[di + 2] = bl;
          od[di + 3] = 255;
        }
      }
    }
  }
  ctx.putImageData(out, 0, 0);
}

// Shuriken's flying stars — a spinning pixel-art throwing star, tinted to the
// owner's color, with a soft glow behind it.
function drawProjectiles(ctx: CanvasRenderingContext2D, w: World): void {
  const sprite = SPRITES.shuriken;
  for (const p of w.projectiles) {
    ctx.globalAlpha = 0.4;
    ctx.shadowColor = '#cfd7e4';
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#cfd7e4';
    ctx.beginPath();
    ctx.arc(p.pos.x, p.pos.y, p.radius * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    drawSprite(ctx, sprite, p.pos.x, p.pos.y, p.spin, (p.radius * 2) / sprite.h); // own steel palette, not owner-tinted
  }
}

export function render(ctx: CanvasRenderingContext2D, w: World, view: View): void {
  const cw = ctx.canvas.width;
  const ch = ctx.canvas.height;

  // Opaque clear — no motion trails (they were too busy). We can reintroduce
  // trails later as a *special* flourish rather than an always-on effect.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#080a12';
  ctx.fillRect(0, 0, cw, ch);

  let sx = 0;
  let sy = 0;
  if (shake > 0) {
    sx = (Math.random() * 2 - 1) * shake;
    sy = (Math.random() * 2 - 1) * shake;
    shake = Math.max(0, shake - view.dt * 55);
  }

  // Camera zoom-punch: a brief eased zoom-in centered on the latest heavy hit.
  let z = 1;
  let px = 0;
  let py = 0;
  if (punch) {
    const pr = Math.min(1, punch.age / punch.dur);
    z = 1 + punch.amount * (1 - pr) * (1 - pr); // quadratic ease back to 1
    px = punch.x;
    py = punch.y;
  }

  // Map world space -> device pixels, folding in shake and the zoom-punch.
  // Scaling by z about world point (px,py) keeps that point fixed on screen.
  const s = view.scale * view.dpr;
  const setWorld = () => {
    const a = s * z;
    const ex = (view.ox + sx) * view.dpr + px * s * (1 - z);
    const ey = (view.oy + sy) * view.dpr + py * s * (1 - z);
    ctx.setTransform(a, 0, 0, a, ex, ey);
  };
  setWorld();

  // Arena border.
  ctx.lineWidth = 4 / view.scale;
  ctx.strokeStyle = '#283052';
  ctx.strokeRect(0, 0, w.size, w.size);

  // Particles.
  particles = particles.filter((p) => p.life > 0);
  for (const p of particles) {
    p.life -= view.dt;
    p.x += p.vx * view.dt;
    p.y += p.vy * view.dt;
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Balls: glowing body + orbiting weapon + the (animated) HP number.
  for (const b of w.balls) {
    const hp = dispHp(b);
    if (hp <= 0) continue;
    ctx.shadowColor = b.color;
    ctx.shadowBlur = 18 + b.hitFlash * 34;
    ctx.fillStyle = b.color;
    ctx.beginPath();
    ctx.arc(b.pos.x, b.pos.y, b.radius * (1 + b.hitFlash * 0.12), 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    drawWeapon(ctx, b);

    if (b.hitFlash > 0.01) {
      ctx.globalAlpha = b.hitFlash * 0.5;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(b.pos.x, b.pos.y, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    ctx.fillStyle = '#0a0e16';
    ctx.font = `bold ${Math.round(b.radius * 0.95)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(Math.ceil(hp)), b.pos.x, b.pos.y + b.radius * 0.06);
  }

  drawProjectiles(ctx, w);
  if (showHitbox) drawHitboxes(ctx, w);

  // Crisp impact frames on top (drawn in the same zoomed world space).
  drawBursts(ctx, view);

  // Hitstop aura: a big additive color bloom from the impact in the two balls'
  // colors, peaking during the freeze so the hitstop reads as a glowing beat.
  if (flash) {
    const fp = Math.min(1, flash.age / flash.dur);
    const a = (1 - fp) * (1 - fp);
    const arena = view.arena ?? cw / view.dpr;
    const fcx = flash.x * view.scale + view.ox;
    const fcy = flash.y * view.scale + view.oy;
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const k = 0.55 + flash.intensity * 0.45;
    const g = ctx.createRadialGradient(fcx, fcy, 0, fcx, fcy, arena * 0.95);
    g.addColorStop(0, hexA('#ffffff', 0.5 * a * k));
    g.addColorStop(0.18, hexA(flash.c0, 0.42 * a * k));
    g.addColorStop(0.5, hexA(flash.c1, 0.22 * a * k));
    g.addColorStop(1, hexA(flash.c1, 0));
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, arena, arena);
    ctx.globalCompositeOperation = 'source-over';
  }

  // Global weak lens warp + chromatic aberration — special hits only.
  applyLens(ctx, view);

  // Age out timed effects.
  for (const b of bursts) b.age += view.dt;
  bursts = bursts.filter((x) => x.age < x.dur);
  if (punch) {
    punch.age += view.dt;
    if (punch.age >= punch.dur) punch = null;
  }
  if (flash) {
    flash.age += view.dt;
    if (flash.age >= flash.dur) flash = null;
  }
  if (lens) {
    lens.age += view.dt;
    if (lens.age >= lens.dur) lens = null;
  }

}

// Winner banner — drawn by the caller only after the KO impact frame has played,
// so it can never flash before the death sequence.
export function drawWinnerBanner(ctx: CanvasRenderingContext2D, w: World): void {
  if (!w.winner) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffffff';
  ctx.font = `bold ${Math.round(ctx.canvas.width * 0.045)}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${w.winner.name} wins`, ctx.canvas.width / 2, ctx.canvas.height * 0.4);
}

// A proper anime-style impact frame for a KO: the whole arena collapses to
// stark monochrome — survivor balls as silhouettes, a spiky star where the
// victim died, and bold action lines blasting outward. `remaining` drives a
// brief flicker (inverted vs black-on-white) before settling. Drawn instead of
// the normal scene for a few frozen frames, so a death really lands.
export function renderImpactFrame(
  ctx: CanvasRenderingContext2D,
  w: World,
  view: View,
  remaining: number,
  ids: number[],
): void {
  const cw = ctx.canvas.width;
  const invert = remaining > 2 && remaining % 2 === 0; // flicker, then settle on black-on-white
  const bg = invert ? '#000000' : '#ffffff';
  const fg = invert ? '#ffffff' : '#000000';

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const arenaPx = (view.arena ?? cw / view.dpr) * view.dpr;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, arenaPx);

  const s = view.scale * view.dpr;
  ctx.setTransform(s, 0, 0, s, view.ox * view.dpr, view.oy * view.dpr);

  // Just the silhouettes: each living ball (plus the one that just died) filled
  // solid, no numbers. Weapon shapes will fill in here too, once balls have
  // them. To instead show ALL balls ever (older corpses flash back — the wilder
  // look we went back and forth on), delete the `recentlyDead` guard below.
  ctx.fillStyle = fg;
  for (const b of w.balls) {
    if (!ids.includes(b.id)) continue; // only the two balls involved in this kill
    ctx.beginPath();
    ctx.arc(b.pos.x, b.pos.y, b.radius, 0, Math.PI * 2);
    ctx.fill();
    drawWeapon(ctx, b, fg); // the weapon shape fills into the silhouette too
  }

  // Same warp + chromatic aberration as a special hit, on the stark silhouettes.
  applyLens(ctx, view);
  if (lens) {
    lens.age += view.dt;
    if (lens.age >= lens.dur) lens = null;
  }
}

// Bottom stat band, earclacks-style: one color-coded chip per ball showing its
// name and headline stat (e.g. "Power: 2.4"), so the watcher can read each
// ball's deal at a glance. Drawn in css-pixel screen space, below the arena.
export function drawHud(ctx: CanvasRenderingContext2D, w: World, view: View): void {
  const hudH = view.hudH ?? 0;
  if (hudH <= 0) return;
  const arena = view.arena ?? ctx.canvas.width / view.dpr;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

  const top = arena;
  ctx.fillStyle = '#0a0d18';
  ctx.fillRect(0, top, arena, hudH);
  ctx.fillStyle = '#1a2138';
  ctx.fillRect(0, top, arena, 2);

  const n = w.balls.length;
  const colW = arena / n;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  for (let i = 0; i < n; i++) {
    const b = w.balls[i];
    const dead = b.hp <= 0;
    const cx = colW * i + colW / 2;
    const cy = top + hudH / 2;

    ctx.globalAlpha = dead ? 0.4 : 1;
    ctx.fillStyle = '#aeb9d6';
    ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(b.name, cx, cy - 13);

    const valStr = Number.isInteger(b.stat.value) ? String(b.stat.value) : b.stat.value.toFixed(1);
    ctx.fillStyle = dead ? '#7a8088' : b.color;
    ctx.font = 'bold 18px ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(dead ? 'OUT' : `${b.stat.label}: ${valStr}`, cx, cy + 8);
  }
  ctx.globalAlpha = 1;
}
