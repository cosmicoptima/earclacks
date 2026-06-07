// Headless runner — proves the sim is deterministic and decoupled from
// rendering. This is the seed of the discovery engine: run many fights fast,
// with nobody watching, and surface only the interesting ones.
import { makeWorld, step } from './src/sim/world';
import { DT } from './src/sim/config';

const MAX_STEPS = 60_000; // ~500s of fight at most

function run(seed: number) {
  const w = makeWorld(seed);
  let steps = 0;
  let hits = 0;
  let crits = 0;
  let maxDmg = 0;
  while (steps < MAX_STEPS && !w.over) {
    step(w, DT);
    steps++;
    for (const e of w.events) {
      if (e.kind !== 'hit') continue;
      hits++;
      if (e.crit) crits++;
      maxDmg = Math.max(maxDmg, e.damage ?? 0);
    }
  }
  // Cheap state checksum for the determinism assertion.
  let checksum = 0;
  for (const b of w.balls) checksum += b.pos.x + b.pos.y * 1.3 + b.hp * 7;
  return {
    seed,
    secs: +(w.time).toFixed(1),
    winner: w.winner?.name ?? null,
    hits,
    crits,
    maxDmg,
    checksum: +checksum.toFixed(4),
  };
}

const a = run(1);
const b = run(1);
console.log('run A:', a);
console.log('run B:', b);
console.log('deterministic:', JSON.stringify(a) === JSON.stringify(b) ? 'YES ✓' : 'NO ✗');
console.log('---');
for (const s of [1, 2, 3, 4, 5]) console.log(run(s));
