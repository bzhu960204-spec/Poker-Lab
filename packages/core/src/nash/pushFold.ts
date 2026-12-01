import { COMBO_CARDS, HAND_CLASSES, NUM_COMBOS, NUM_HAND_CLASSES } from '../cards/combos';
import { preflopMatrix } from '../equity/preflopMatrix';

/**
 * Heads-up push/fold Nash equilibrium (chip EV).
 * Both players start the hand with `stackBB` (blinds and antes come out of it).
 * SB either shoves all-in or folds; BB either calls or folds.
 * Card removal is modelled by weighting class matchups by their number of non-conflicting combo pairs.
 */

export interface PushFoldParams {
  stackBB: number;
  /** Ante per player in BB (e.g. 0.125). */
  anteBB?: number;
  iterations?: number;
}

export interface PushFoldSolution {
  stackBB: number;
  anteBB: number;
  /** SB shove frequency per hand class (grid index). */
  push: Float64Array;
  /** BB call frequency per hand class vs the shove. */
  call: Float64Array;
  /** SB expected value in BB, relative to the start of the hand. */
  sbEv: number;
  /** Total BB a best-responding opponent could gain against the result (both sides summed). */
  exploitability: number;
  /** % of all hands shoved / called. */
  pushPct: number;
  callPct: number;
}

const N = NUM_HAND_CLASSES;
let pairCounts: Float64Array | undefined;

/** Number of non-conflicting combo pairs between hand classes i and j. */
function getPairCounts(): Float64Array {
  if (pairCounts) return pairCounts;
  const m = new Float64Array(N * N);
  for (const a of HAND_CLASSES)
    for (const b of HAND_CLASSES) {
      let n = 0;
      for (const ca of a.combos) {
        const a1 = COMBO_CARDS[2 * ca]!;
        const a2 = COMBO_CARDS[2 * ca + 1]!;
        for (const cb of b.combos) {
          const b1 = COMBO_CARDS[2 * cb]!;
          const b2 = COMBO_CARDS[2 * cb + 1]!;
          if (a1 !== b1 && a1 !== b2 && a2 !== b1 && a2 !== b2) n++;
        }
      }
      m[a.index * N + b.index] = n;
    }
  pairCounts = m;
  return m;
}

const classShare = Float64Array.from(HAND_CLASSES, (h) => h.combos.length / NUM_COMBOS);

interface Game {
  S: number;
  ante: number;
  eq: Float32Array;
  n: Float64Array;
  rowTotal: Float64Array;
}

/** SB EV of shoving class i against BB call frequencies c. */
function pushEv(g: Game, i: number, c: Float64Array): number {
  const { S, ante, eq, n } = g;
  let ev = 0;
  for (let j = 0; j < N; j++) {
    const w = n[i * N + j]!;
    if (!w) continue;
    const cj = c[j]!;
    ev += w * (cj * (eq[i * N + j]! * 2 * S - S) + (1 - cj) * (1 + ante));
  }
  return ev / g.rowTotal[i]!;
}

const foldEvSb = (g: Game) => -(0.5 + g.ante);
const foldEvBb = (g: Game) => -(1 + g.ante);

/** BB EV of calling with class j against SB push frequencies p (NaN if never shoved into). */
function callEv(g: Game, j: number, p: Float64Array): number {
  const { S, eq, n } = g;
  let ev = 0;
  let w = 0;
  for (let i = 0; i < N; i++) {
    const wi = n[j * N + i]! * p[i]!;
    if (!wi) continue;
    ev += wi * (eq[j * N + i]! * 2 * S - S);
    w += wi;
  }
  return w ? ev / w : NaN;
}

function bestResponseSb(g: Game, c: Float64Array): Float64Array {
  const out = new Float64Array(N);
  const fold = foldEvSb(g);
  for (let i = 0; i < N; i++) out[i] = pushEv(g, i, c) > fold ? 1 : 0;
  return out;
}

function bestResponseBb(g: Game, p: Float64Array): Float64Array {
  const out = new Float64Array(N);
  const fold = foldEvBb(g);
  for (let j = 0; j < N; j++) {
    const ev = callEv(g, j, p);
    out[j] = !Number.isNaN(ev) && ev > fold ? 1 : 0;
  }
  return out;
}

/** SB's expected value given both strategies. */
function sbValue(g: Game, p: Float64Array, c: Float64Array): number {
  const fold = foldEvSb(g);
  let v = 0;
  for (let i = 0; i < N; i++) v += classShare[i]! * (p[i]! * pushEv(g, i, c) + (1 - p[i]!) * fold);
  return v;
}

export function solveHeadsUpPushFold({ stackBB, anteBB = 0, iterations = 3000 }: PushFoldParams): PushFoldSolution {
  if (!(stackBB > 1)) throw new Error('Stack must be larger than 1 BB');
  const n = getPairCounts();
  const rowTotal = new Float64Array(N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) rowTotal[i]! += n[i * N + j]!;
  const g: Game = { S: stackBB, ante: anteBB, eq: preflopMatrix(), n, rowTotal };

  // Fictitious play: each player best-responds to the other's average strategy.
  const push = new Float64Array(N).fill(1);
  const call = new Float64Array(N).fill(0.5);
  for (let t = 1; t <= iterations; t++) {
    const brS = bestResponseSb(g, call);
    for (let i = 0; i < N; i++) push[i]! += (brS[i]! - push[i]!) / (t + 1);
    const brB = bestResponseBb(g, push);
    for (let j = 0; j < N; j++) call[j]! += (brB[j]! - call[j]!) / (t + 1);
  }
  // Snap near-pure frequencies; keep genuine mixing at the margins.
  for (const arr of [push, call])
    for (let k = 0; k < N; k++) arr[k] = arr[k]! > 0.97 ? 1 : arr[k]! < 0.03 ? 0 : Math.round(arr[k]! * 100) / 100;

  const exploitability = sbValue(g, bestResponseSb(g, call), call) - sbValue(g, push, bestResponseBb(g, push));
  const pct = (s: Float64Array) => s.reduce((acc, v, k) => acc + v * classShare[k]!, 0) * 100;
  return {
    stackBB,
    anteBB,
    push,
    call,
    sbEv: sbValue(g, push, call),
    exploitability,
    pushPct: pct(push),
    callPct: pct(call),
  };
}

export interface NashThresholds {
  /** Largest stack (BB) at which each class is shoved (0 = never, Infinity = at every computed stack). */
  push: Float64Array;
  call: Float64Array;
  stacks: number[];
}

/**
 * Classic "Nash push/call chart" numbers: for each hand class, the largest effective stack
 * (from `stacks`) at which it is shoved / called at least half the time.
 */
export function nashThresholds(stacks: number[], anteBB = 0, onProgress?: (done: number) => void): NashThresholds {
  const sorted = [...stacks].sort((a, b) => a - b);
  const solutions = sorted.map((s, k) => {
    const sol = solveHeadsUpPushFold({ stackBB: s, anteBB, iterations: 1500 });
    onProgress?.(k + 1);
    return sol;
  });
  return thresholdsFromSolutions(solutions);
}

/** Derives per-class thresholds from solutions at several stack depths. */
export function thresholdsFromSolutions(solutions: readonly PushFoldSolution[]): NashThresholds {
  const sorted = [...solutions].sort((a, b) => a.stackBB - b.stackBB);
  const push = new Float64Array(N);
  const call = new Float64Array(N);
  for (const sol of sorted) {
    for (let i = 0; i < N; i++) {
      if (sol.push[i]! >= 0.5) push[i] = sol.stackBB;
      if (sol.call[i]! >= 0.5) call[i] = sol.stackBB;
    }
  }
  const max = sorted[sorted.length - 1]?.stackBB;
  for (const arr of [push, call]) for (let i = 0; i < N; i++) if (arr[i] === max) arr[i] = Infinity;
  return { push, call, stacks: sorted.map((s) => s.stackBB) };
}
