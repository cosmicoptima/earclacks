// The seed of the DSL: a registry of ball *types*, each a small declarative
// bundle of identity (name, color, weapon sprite/geometry) and behavior hooks.
// Hooks now receive the full Ball (type-only import — erased at runtime, so no
// import cycle) plus the World where they need it (spawning projectiles).
import type { Rng } from './rng';
import type { Ball, World } from './world';
import { norm, sub, scale } from './vec2';

export type InitScaling = {
  power: number;
  critChance: number;
  critDmg: number;
  stat: { label: string; value: number };
};

export type DamageRoll = {
  amount: number; // instant damage
  crit: boolean;
  slices?: number; // if set, queue this many 1-damage-over-time ticks instead (Katana)
};

export type BallTypeDef = {
  id: string;
  name: string;
  color: string;
  spriteId?: string; // weapon sprite (absent = unarmed)
  weapon?: { omega: number; bladeLen: number; hitR: number; px: number }; // absent = unarmed
  contactDamage?: number; // body-contact damage (unarmed melee, e.g. Grower)
  suppressesParry?: boolean; // Hammer: never parried; flips only the enemy's spin
  init(): InitScaling;
  onLandHit?(b: Ball): void; // a landed weapon/contact hit
  onParry?(b: Ball): void; // Katana scales on parries
  onWall?(b: Ball): void; // Grower grows on wall hits
  onStep?(b: Ball, w: World, dt: number): void; // per-step (Hammer wind-up, Shuriken throws)
  computeDamage?(b: Ball, rng: Rng): DamageRoll; // armed melee balls
};

const BASE = 1.6;
const GROW_RATE = 4;
const HP_PER_SIZE = 0.15;
const START_RADIUS = 56;

// Hammer wind-up
const H_BASE = 2; // spin (and damage) after a reset
const H_ACCEL = 6; // how fast spin ramps toward the max
const H_OMEGA_K = 0.85; // visual rad/s per unit of spin
const H_DMG_K = 1.1; // damage per unit of spin

// Shuriken
const S_THROW = 1.5; // seconds between throws
const S_SPEED = 520;
const S_RADIUS = 23;

export const BALL_TYPES: Record<string, BallTypeDef> = {
  // Steady attack-scaler.
  sword: {
    id: 'sword',
    name: 'Sword',
    color: '#37d4ff',
    spriteId: 'sword',
    weapon: { omega: 4.2, bladeLen: 96, hitR: 10, px: 12 },
    init: () => ({ power: 1, critChance: 0, critDmg: 0, stat: { label: 'Power', value: 1 } }),
    onLandHit: (b) => {
      b.power += 0.7;
      b.stat.value = b.power;
    },
    computeDamage: (b) => ({ amount: Math.max(1, Math.round(BASE * b.power)), crit: false }),
  },
  // One number is both crit chance % and crit damage; +2 per hit.
  axe: {
    id: 'axe',
    name: 'Axe',
    color: '#ff3b6b',
    spriteId: 'axe',
    weapon: { omega: 3.4, bladeLen: 88, hitR: 14, px: 12 },
    init: () => ({ power: 1, critChance: 3, critDmg: 0, stat: { label: 'Crit %', value: 3 } }),
    onLandHit: (b) => {
      b.critChance += 2;
      b.stat.value = b.critChance;
    },
    computeDamage: (b, rng) => {
      const crit = rng() * 100 < b.critChance;
      return { amount: crit ? Math.round(b.critChance) : 1, crit };
    },
  },
  // Slice DoT; scales on hit AND parry.
  katana: {
    id: 'katana',
    name: 'Katana',
    color: '#5be0d0',
    spriteId: 'katana',
    weapon: { omega: 5.0, bladeLen: 104, hitR: 8, px: 11 },
    init: () => ({ power: 1, critChance: 0, critDmg: 0, stat: { label: 'Slices', value: 1 } }),
    onLandHit: (b) => {
      b.power += 1;
      b.stat.value = Math.round(b.power);
    },
    onParry: (b) => {
      b.power += 1;
      b.stat.value = Math.round(b.power);
    },
    computeDamage: (b) => ({ amount: 0, crit: false, slices: Math.round(b.power) }),
  },
  // Unarmed; body contact damage; Size (and HP) grow on wall hits.
  grower: {
    id: 'grower',
    name: 'Grower',
    color: '#3bff9e',
    contactDamage: 1,
    init: () => ({ power: 1, critChance: 0, critDmg: 0, stat: { label: 'Size', value: START_RADIUS } }),
    onWall: (b) => {
      b.radius += GROW_RATE;
      const gain = GROW_RATE * HP_PER_SIZE;
      b.maxHp += gain;
      b.hp += gain;
      b.stat.value = Math.round(b.radius);
    },
  },
  // Heavy wind-up; unparryable (flips only the enemy's spin). `power` is current
  // spin, `critDmg` is the max spin (grows +1/hit). Damage = spin.
  hammer: {
    id: 'hammer',
    name: 'Hammer',
    color: '#ffa23b',
    spriteId: 'hammer',
    weapon: { omega: 3, bladeLen: 64, hitR: 16, px: 12 },
    suppressesParry: true,
    init: () => ({ power: H_BASE, critChance: 0, critDmg: 5, stat: { label: 'Power', value: 5 } }),
    onStep: (b, _w, dt) => {
      const dir = Math.sign(b.wOmega) || 1;
      b.power = Math.min(b.critDmg, b.power + H_ACCEL * dt); // ramp toward max
      b.wOmega = dir * b.power * H_OMEGA_K; // weapon visibly winds up
    },
    onLandHit: (b) => {
      b.critDmg += 1; // max spin grows
      b.power = H_BASE; // reset to slow, wind up again
      b.stat.value = Math.round(b.critDmg);
    },
    computeDamage: (b) => ({ amount: Math.max(1, Math.round(b.power * H_DMG_K)), crit: false }),
  },
  // Unarmed; throws persistent bouncing star projectiles. `power` = bounce count
  // (each thrown star can wall-bounce that many times; +1 per landed star-hit).
  shuriken: {
    id: 'shuriken',
    name: 'Shuriken',
    color: '#c8a0ff',
    init: () => ({ power: 2, critChance: 0, critDmg: 0, stat: { label: 'Bounces', value: 2 } }),
    onStep: (b, w, dt) => {
      b.timer -= dt;
      if (b.timer > 0) return;
      b.timer = S_THROW;
      if (w.projectiles.length > 180) return; // safety cap
      const enemy = w.balls.find((x) => x.id !== b.id && x.hp > 0);
      if (!enemy) return;
      const dir = norm(sub(enemy.pos, b.pos));
      w.projectiles.push({
        pos: { x: b.pos.x, y: b.pos.y },
        vel: scale(dir, S_SPEED),
        radius: S_RADIUS,
        fromId: b.id,
        color: b.color,
        damage: 1,
        bouncesLeft: Math.round(b.power),
        spin: 0,
        scored: false,
        hitCd: new Map(),
      });
    },
  },
};
