import { mulberry32 } from '../equity/equity';

/**
 * Independent Chip Model (Malmuth–Harville): the probability of finishing 1st is
 * proportional to chips; later places are computed recursively on the remaining players.
 */

export const ICM_EXACT_MAX_PLAYERS = 16;

export interface IcmOptions {
  /** Force Monte Carlo (default: exact up to 16 players with chips). */
  method?: 'exact' | 'monte-carlo';
  samples?: number;
  seed?: number;
}

/**
 * Expected payout per player. `payouts[k]` is the prize for place k+1.
 * Players with 0 chips get nothing (they are treated as already busted).
 */
export function icmEquity(stacks: readonly number[], payouts: readonly number[], opts: IcmOptions = {}): number[] {
  const alive = stacks.map((s, i) => (s > 0 ? i : -1)).filter((i) => i >= 0);
  const result = new Array<number>(stacks.length).fill(0);
  if (alive.length === 0) return result;
  const pays = payouts.slice(0, alive.length);
  const s = alive.map((i) => stacks[i]!);
  const method = opts.method ?? (alive.length <= ICM_EXACT_MAX_PLAYERS ? 'exact' : 'monte-carlo');
  const eq = method === 'exact' ? icmExact(s, pays) : icmMonteCarlo(s, pays, opts.samples ?? 200_000, opts.seed ?? 1);
  alive.forEach((p, k) => (result[p] = eq[k]!));
  return result;
}

/** Exact Malmuth–Harville with memoization over subsets of remaining players. O(2^n · n²). */
function icmExact(stacks: number[], payouts: number[]): number[] {
  const n = stacks.length;
  if (n > 20) throw new Error('Too many players for exact ICM');
  const full = (1 << n) - 1;
  const memo = new Map<number, Float64Array>();

  // Equity of each player given only `mask` players remain and places from `place` on are open.
  const solve = (mask: number, place: number): Float64Array => {
    const out = new Float64Array(n);
    if (place >= payouts.length || mask === 0) return out;
    const cached = memo.get(mask);
    if (cached) return cached;
    let total = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) total += stacks[i]!;
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const p = stacks[i]! / total;
      out[i]! += p * payouts[place]!;
      const rest = solve(mask & ~(1 << i), place + 1);
      for (let j = 0; j < n; j++) out[j]! += p * rest[j]!;
    }
    memo.set(mask, out);
    return out;
  };
  // The place index is determined by the mask size, so memoizing by mask alone is safe.
  return Array.from(solve(full, 0));
}

/** Monte Carlo ICM: samples finishing orders (each place drawn proportional to chips). */
function icmMonteCarlo(stacks: number[], payouts: number[], samples: number, seed: number): number[] {
  const n = stacks.length;
  const rng = mulberry32(seed);
  const sums = new Float64Array(n);
  const remaining = new Float64Array(n);
  const total0 = stacks.reduce((a, b) => a + b, 0);
  for (let t = 0; t < samples; t++) {
    remaining.set(stacks);
    let total = total0;
    for (let place = 0; place < payouts.length; place++) {
      let r = rng() * total;
      let pick = 0;
      for (let i = 0; i < n; i++) {
        if (remaining[i] === 0) continue;
        r -= remaining[i]!;
        pick = i;
        if (r < 0) break;
      }
      sums[pick]! += payouts[place]!;
      total -= remaining[pick]!;
      remaining[pick] = 0;
    }
  }
  return Array.from(sums, (v) => v / samples);
}

/**
 * Bubble factor of player `i` vs player `j`: the $ lost when losing an all-in for the
 * effective stack divided by the $ gained when winning it. > 1 means calling needs more than chip-EV odds.
 */
export function bubbleFactor(stacks: readonly number[], payouts: readonly number[], i: number, j: number): number {
  const eff = Math.min(stacks[i]!, stacks[j]!);
  if (eff <= 0) return NaN;
  const base = icmEquity(stacks, payouts)[i]!;
  const win = [...stacks];
  win[i]! += eff;
  win[j]! -= eff;
  const lose = [...stacks];
  lose[i]! -= eff;
  lose[j]! += eff;
  const gain = icmEquity(win, payouts)[i]! - base;
  const loss = base - icmEquity(lose, payouts)[i]!;
  return gain > 0 ? loss / gain : Infinity;
}

/** All pairwise bubble factors (row = hero, column = villain; NaN on the diagonal). */
export function bubbleFactorMatrix(stacks: readonly number[], payouts: readonly number[]): number[][] {
  return stacks.map((_, i) => stacks.map((__, j) => (i === j ? NaN : bubbleFactor(stacks, payouts, i, j))));
}

/** Equity needed to call an all-in under ICM, given a bubble factor: BF / (BF + 1) scaled to the pot odds. */
export function icmRequiredEquity(chipEvRequired: number, bubble: number): number {
  // Converting chip odds risk:reward = r into $ odds: risk·BF : reward → equity = r·BF / (r·BF + 1)
  const r = chipEvRequired / (1 - chipEvRequired);
  return (r * bubble) / (r * bubble + 1);
}
