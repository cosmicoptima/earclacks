// The deterministic core. No rendering, no Math.random, no Date in here.
// Balls carry an orbiting weapon whose blade reach derives from the (possibly
// growing) body radius. Blade-vs-body deals damage (paced by a per-target
// cooldown); blade-vs-blade parries (bounce apart + both weapons deflect,
// reversing spin). Katana applies damage-over-time "slices"; Grower grows on
// wall hits. Each landed hit (and, for Katana, parry) scales the attacker.
import { add, sub, scale, dot, len, norm, pointSegDist, segSegDist, type Vec } from './vec2';
import { makeRng, range, type Rng } from './rng';
import { WORLD, BALL_RADIUS, BALL_SPEED, GRAVITY, RESTITUTION, MIN_FLOOR_BOUNCE, START_HP } from './config';
import { BALL_TYPES } from './balltypes';

export type Ball = {
  id: number;
  name: string;
  color: string;
  typeId: string;
  pos: Vec;
  vel: Vec;
  radius: number;
  speed: number;
  hp: number;
  maxHp: number;
  // orbiting weapon (reach derives from radius + bladeLen)
  wAngle: number;
  wOmega: number;
  bladeLen: number;
  hitR: number;
  wPx: number;
  spriteId: string;
  // scaling state (satisfies balltypes' Scalable / Sizable)
  power: number;
  critChance: number;
  critDmg: number;
  stat: { label: string; value: number };
  // runtime
  armed: boolean; // has a weapon (false = unarmed, damages by body contact)
  contactDamage: number; // body-contact damage for unarmed balls (Grower)
  wallContact: boolean; // touched a wall last step (debounces Grower's growth)
  hitFlash: number;
  hitCd: Map<number, number>; // contact-damage timer (Grower), keyed by victim id
  bladeContact: Set<number>; // victim ids the blade is currently inside (for hit-once-per-entry)
  parryCd: number;
  timer: number; // general per-type timer (e.g. Shuriken throw countdown)
  incoming: { n: number; timer: number; from: number } | null; // queued Katana slices
};

// Free-flying projectiles (Shuriken's stars): own position/velocity, bounce off
// walls a limited number of times, damage enemy bodies on contact (persisting).
export type Projectile = {
  pos: Vec;
  vel: Vec;
  radius: number;
  fromId: number;
  color: string;
  damage: number;
  bouncesLeft: number;
  spin: number; // visual
  scored: boolean; // has it grown its owner's bounce count yet (once per star)
  hitCd: Map<number, number>; // per-victim cooldown so a lingering star ticks, not every frame
};

export type Collision = {
  kind: 'wall' | 'bounce' | 'hit' | 'parry' | 'death';
  pos: Vec;
  intensity?: number;
  colors?: [string, string];
  damage?: number;
  crit?: boolean;
  slice?: boolean;
  ids?: [number, number]; // for death: [victim, killer]
};

export type World = {
  size: number;
  balls: Ball[];
  projectiles: Projectile[];
  rng: Rng;
  events: Collision[];
  time: number;
  over: boolean;
  winner: Ball | null;
};

// Weapons hit once per entry into a target (must exit + re-enter to hit again),
// so there's no time cooldown for them. EXIT_MARGIN is hysteresis: the blade
// must clear the target by this much to "leave", so grazing doesn't jitter-spam.
const EXIT_MARGIN = 12;
const CONTACT_CD = 0.1; // body-contact (Grower) ticks on a fast timer so a sustained pin grinds
const PARRY_CD = 0.22;
const PARRY_PAD = 4;
const KNOCKBACK = 150;
const PARRY_KNOCK = 220;
const SLICE_INTERVAL = 0.09; // seconds between Katana slice ticks

export function makeWorld(seed: number, typeIds?: string[]): World {
  const rng = makeRng(seed);
  const roster = Object.keys(BALL_TYPES);
  if (!typeIds) {
    // Random matchup: two distinct types.
    const i = Math.floor(rng() * roster.length);
    let j = Math.floor(rng() * (roster.length - 1));
    if (j >= i) j++;
    typeIds = [roster[i], roster[j]];
  }

  const R = BALL_RADIUS;
  const balls: Ball[] = [];
  for (let i = 0; i < typeIds.length; i++) {
    const def = BALL_TYPES[typeIds[i]];
    let pos: Vec;
    let tries = 0;
    do {
      pos = { x: range(rng, R * 2, WORLD - R * 2), y: range(rng, R * 2, WORLD - R * 2) };
    } while (++tries < 100 && balls.some((b) => len(sub(b.pos, pos)) < R * 3));
    const ang = range(rng, 0, Math.PI * 2);
    const s = def.init();
    balls.push({
      id: i,
      name: def.name,
      color: def.color,
      typeId: def.id,
      pos,
      vel: { x: Math.cos(ang) * BALL_SPEED, y: Math.sin(ang) * BALL_SPEED },
      radius: R,
      speed: BALL_SPEED,
      hp: START_HP,
      maxHp: START_HP,
      wAngle: range(rng, 0, Math.PI * 2),
      wOmega: def.weapon ? def.weapon.omega * (rng() < 0.5 ? -1 : 1) : 0,
      bladeLen: def.weapon?.bladeLen ?? 0,
      hitR: def.weapon?.hitR ?? 0,
      wPx: def.weapon?.px ?? 0,
      spriteId: def.spriteId ?? '',
      armed: !!def.weapon,
      contactDamage: def.contactDamage ?? 0,
      wallContact: false,
      power: s.power,
      critChance: s.critChance,
      critDmg: s.critDmg,
      stat: s.stat,
      hitFlash: 0,
      hitCd: new Map(),
      bladeContact: new Set(),
      parryCd: 0,
      timer: 0,
      incoming: null,
    });
  }
  return { size: WORLD, balls, projectiles: [], rng, events: [], time: 0, over: false, winner: null };
}

// The two endpoints of a ball's blade, in world space (reach grows with radius).
function blade(b: Ball): [Vec, Vec] {
  const d = { x: Math.cos(b.wAngle), y: Math.sin(b.wAngle) };
  return [add(b.pos, scale(d, b.radius * 0.96)), add(b.pos, scale(d, b.radius + b.bladeLen))];
}

// Unarmed bodies (Grower) deal contact damage on overlap, on a fast timer.
function contactHit(att: Ball, vic: Ball, w: World): void {
  if (att.contactDamage <= 0) return;
  if ((att.hitCd.get(vic.id) ?? 0) > 0) return;
  att.hitCd.set(vic.id, CONTACT_CD);
  BALL_TYPES[att.typeId].onLandHit?.(att);
  const before = vic.hp;
  const drained = Math.min(att.contactDamage, before);
  vic.hp = Math.max(0, before - att.contactDamage);
  vic.hitFlash = 1;
  w.events.push({ kind: 'hit', pos: { ...vic.pos }, colors: [att.color, vic.color], damage: drained, crit: false });
  if (before > 0 && vic.hp <= 0) {
    w.events.push({ kind: 'death', pos: { ...vic.pos }, colors: [vic.color, att.color], ids: [vic.id, att.id] });
  }
}

export function step(w: World, dt: number): void {
  w.events = [];
  const alive = w.balls.filter((b) => b.hp > 0);

  // Gravity + integrate + wall bounces. Grower grows on each wall touch.
  for (const b of alive) {
    b.vel.y += GRAVITY * dt;
    b.pos = add(b.pos, scale(b.vel, dt));
    let hitWall = false;
    if (b.pos.x - b.radius < 0) {
      b.pos.x = b.radius;
      b.vel.x = Math.abs(b.vel.x) * RESTITUTION;
      hitWall = true;
      w.events.push({ kind: 'wall', pos: { x: 0, y: b.pos.y }, intensity: Math.min(1, Math.abs(b.vel.x) / 1600) });
    } else if (b.pos.x + b.radius > w.size) {
      b.pos.x = w.size - b.radius;
      b.vel.x = -Math.abs(b.vel.x) * RESTITUTION;
      hitWall = true;
      w.events.push({ kind: 'wall', pos: { x: w.size, y: b.pos.y }, intensity: Math.min(1, Math.abs(b.vel.x) / 1600) });
    }
    if (b.pos.y - b.radius < 0) {
      b.pos.y = b.radius;
      b.vel.y = Math.abs(b.vel.y) * RESTITUTION;
      hitWall = true;
      w.events.push({ kind: 'wall', pos: { x: b.pos.x, y: 0 }, intensity: Math.min(1, Math.abs(b.vel.y) / 1600) });
    } else if (b.pos.y + b.radius > w.size) {
      b.pos.y = w.size - b.radius;
      b.vel.y = -Math.abs(b.vel.y) * RESTITUTION;
      if (-b.vel.y < MIN_FLOOR_BOUNCE) b.vel.y = -MIN_FLOOR_BOUNCE;
      hitWall = true;
      w.events.push({ kind: 'wall', pos: { x: b.pos.x, y: w.size }, intensity: Math.min(1, Math.abs(b.vel.y) / 1600) });
    }
    // Grow only on a FRESH wall contact, not every frame we're clamped against
    // it (that feedback loop made Grower jump straight to the cap). The arena is
    // the real limit — once wedged, fresh contacts stop and so does growth.
    if (hitWall && !b.wallContact) {
      BALL_TYPES[b.typeId].onWall?.(b);
      if (b.radius > w.size * 0.46) b.radius = w.size * 0.46; // never exceed the arena (physics safety)
    }
    b.wallContact = hitWall;
  }

  // Per-type per-step behavior: Hammer winds up its spin, Shuriken throws stars.
  for (const b of alive) BALL_TYPES[b.typeId].onStep?.(b, w, dt);

  // Advance weapons and tick down cooldowns.
  for (const b of alive) {
    b.wAngle += b.wOmega * dt;
    b.parryCd = Math.max(0, b.parryCd - dt);
    for (const [k, v] of b.hitCd) {
      const nv = v - dt;
      if (nv <= 0) b.hitCd.delete(k);
      else b.hitCd.set(k, nv);
    }
  }

  // Body-vs-body: elastic bounce, no damage (bodies just clack).
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i];
      const b = alive[j];
      const d = sub(b.pos, a.pos);
      const dist = len(d);
      const minDist = a.radius + b.radius;
      if (dist <= 0 || dist >= minDist) continue;
      const n = scale(d, 1 / dist);
      const overlap = minDist - dist;
      a.pos = add(a.pos, scale(n, -overlap / 2));
      b.pos = add(b.pos, scale(n, overlap / 2));
      contactHit(a, b, w); // unarmed bodies bite on touch
      contactHit(b, a, w);
      const relVel = dot(sub(a.vel, b.vel), n);
      if (relVel <= 0) continue;
      a.vel = add(a.vel, scale(n, -relVel));
      b.vel = add(b.vel, scale(n, relVel));
      w.events.push({ kind: 'bounce', pos: add(a.pos, scale(n, a.radius)), intensity: Math.min(1, relVel / 1600) });
    }
  }

  // Weapon-vs-body damage (ordered: A's blade striking B's body). Hit once per
  // entry: a blade that's still inside its target pierces on through without
  // re-hitting until it has exited (cleared by EXIT_MARGIN) and re-entered.
  for (let i = 0; i < alive.length; i++) {
    for (let j = 0; j < alive.length; j++) {
      if (i === j) continue;
      const a = alive[i];
      const b = alive[j];
      if (!a.armed) continue; // unarmed balls deal damage by body contact, not blade
      const [a0, a1] = blade(a);
      const dist = pointSegDist(b.pos, a0, a1);
      if (a.bladeContact.has(b.id)) {
        if (dist > b.radius + a.hitR + EXIT_MARGIN) a.bladeContact.delete(b.id); // blade left → can hit on re-entry
        continue; // already hit this pass
      }
      if (dist >= b.radius + a.hitR) continue; // not touching → no hit
      a.bladeContact.add(b.id); // fresh entry → one hit

      const computeDamage = BALL_TYPES[a.typeId].computeDamage;
      if (!computeDamage) continue;
      const roll = computeDamage(a, w.rng);
      BALL_TYPES[a.typeId].onLandHit?.(a);
      b.hitFlash = 1;
      b.vel = add(b.vel, scale(norm(sub(b.pos, a.pos)), KNOCKBACK));

      if (roll.slices && roll.slices > 0) {
        // Katana: queue damage-over-time slices instead of an instant hit.
        b.incoming = { n: (b.incoming?.n ?? 0) + roll.slices, timer: 0.02, from: a.id };
      } else {
        const before = b.hp;
        const drained = Math.min(roll.amount, before);
        b.hp = Math.max(0, before - roll.amount);
        w.events.push({ kind: 'hit', pos: { ...b.pos }, colors: [a.color, b.color], damage: drained, crit: roll.crit });
        if (before > 0 && b.hp <= 0) {
          w.events.push({ kind: 'death', pos: { ...b.pos }, colors: [b.color, a.color], ids: [b.id, a.id] });
        }
      }
    }
  }

  // Katana slices: apply one queued 1-damage tick per interval (stops if the
  // attacker is gone). Each tick is its own little hit — the satisfying stream.
  for (const b of alive) {
    if (!b.incoming) continue;
    b.incoming.timer -= dt;
    if (b.incoming.timer > 0) continue;
    const attacker = w.balls.find((x) => x.id === b.incoming!.from);
    if (!attacker || attacker.hp <= 0) {
      b.incoming = null;
      continue;
    }
    const before = b.hp;
    b.hp = Math.max(0, before - 1);
    b.hitFlash = 1;
    b.incoming.n -= 1;
    b.incoming.timer = SLICE_INTERVAL;
    w.events.push({ kind: 'hit', pos: { ...b.pos }, colors: [attacker.color, b.color], damage: 1, crit: false, slice: true });
    if (before > 0 && b.hp <= 0) {
      w.events.push({ kind: 'death', pos: { ...b.pos }, colors: [b.color, attacker.color], ids: [b.id, attacker.id] });
      b.incoming = null;
    } else if (b.incoming.n <= 0) {
      b.incoming = null;
    }
  }

  // Weapon-vs-weapon parry: bounce apart, deflect (reverse both spins), scale.
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i];
      const b = alive[j];
      if (!a.armed || !b.armed) continue; // unarmed balls have no blade to parry with
      if (a.parryCd > 0 || b.parryCd > 0) continue;
      const [a0, a1] = blade(a);
      const [b0, b1] = blade(b);
      if (segSegDist(a0, a1, b0, b1) >= a.hitR + b.hitR + PARRY_PAD) continue;
      a.parryCd = PARRY_CD;
      b.parryCd = PARRY_CD;
      const aSup = !!BALL_TYPES[a.typeId].suppressesParry;
      const bSup = !!BALL_TYPES[b.typeId].suppressesParry;
      if (aSup || bSup) {
        // Hammer is unparryable: flip ONLY the non-Hammer ball's spin — no bounce,
        // no pause, no scaling (so e.g. Katana can't farm parry-stacks off it).
        if (!aSup) a.wOmega = -a.wOmega;
        if (!bSup) b.wOmega = -b.wOmega;
      } else {
        const n = norm(sub(b.pos, a.pos));
        a.vel = add(a.vel, scale(n, -PARRY_KNOCK));
        b.vel = add(b.vel, scale(n, PARRY_KNOCK));
        a.wOmega = -a.wOmega; // deflection: blades recoil, spin reverses
        b.wOmega = -b.wOmega;
        BALL_TYPES[a.typeId].onParry?.(a);
        BALL_TYPES[b.typeId].onParry?.(b);
      }
      w.events.push({ kind: 'parry', pos: scale(add(a1, b1), 0.5), intensity: 1 });
    }
  }

  // Projectiles (Shuriken stars): move, wall-bounce (consuming a bounce each
  // time), damage enemy bodies on contact (persisting — they don't vanish on a
  // hit, and a landed star grows the owner's bounce count). Expire when spent.
  for (const p of w.projectiles) {
    p.pos = add(p.pos, scale(p.vel, dt));
    p.spin += dt * 14;
    if (p.pos.x - p.radius < 0) {
      p.pos.x = p.radius;
      p.vel.x = Math.abs(p.vel.x);
      p.bouncesLeft--;
    } else if (p.pos.x + p.radius > w.size) {
      p.pos.x = w.size - p.radius;
      p.vel.x = -Math.abs(p.vel.x);
      p.bouncesLeft--;
    }
    if (p.pos.y - p.radius < 0) {
      p.pos.y = p.radius;
      p.vel.y = Math.abs(p.vel.y);
      p.bouncesLeft--;
    } else if (p.pos.y + p.radius > w.size) {
      p.pos.y = w.size - p.radius;
      p.vel.y = -Math.abs(p.vel.y);
      p.bouncesLeft--;
    }
    for (const [k, v] of p.hitCd) {
      const nv = v - dt;
      if (nv <= 0) p.hitCd.delete(k);
      else p.hitCd.set(k, nv);
    }
    for (const b of alive) {
      if (b.id === p.fromId || b.hp <= 0) continue;
      if ((p.hitCd.get(b.id) ?? 0) > 0) continue;
      if (len(sub(b.pos, p.pos)) >= b.radius + p.radius) continue;
      p.hitCd.set(b.id, 0.28);
      const before = b.hp;
      b.hp = Math.max(0, before - p.damage);
      b.hitFlash = 1;
      if (!p.scored) {
        const owner = w.balls.find((x) => x.id === p.fromId);
        if (owner) {
          owner.power += 1; // +1 bounce per star, once, on its first landed hit
          owner.stat.value = Math.round(owner.power);
        }
        p.scored = true;
      }
      w.events.push({ kind: 'hit', pos: { ...b.pos }, colors: [p.color, b.color], damage: Math.min(p.damage, before) });
      if (before > 0 && b.hp <= 0) w.events.push({ kind: 'death', pos: { ...b.pos }, colors: [b.color, p.color], ids: [b.id, p.fromId] });
    }
  }
  w.projectiles = w.projectiles.filter((p) => p.bouncesLeft >= 0);

  for (const b of w.balls) b.hitFlash = Math.max(0, b.hitFlash - dt * 6);
  w.time += dt;

  const left = w.balls.filter((b) => b.hp > 0);
  if (!w.over && w.balls.length > 1 && left.length <= 1) {
    w.over = true;
    w.winner = left[0] ?? null;
  }
}
