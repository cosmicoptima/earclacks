// Seeded PRNG (mulberry32). The sim must NEVER touch Math.random / Date — all
// nondeterminism flows through one of these so a (seed, step-count) pair fully
// determines a fight. That's what makes the headless discovery engine possible.
export type Rng = () => number;

export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const range = (r: Rng, lo: number, hi: number): number => lo + (hi - lo) * r();
