import { type Card, NUM_CARDS } from '../cards/card';
import { COMBO_CARDS, NUM_COMBOS } from '../cards/combos';
import { evaluate } from '../eval/evaluator';
import type { ComboWeights } from '../range/range';

export interface EquityOptions {
  board?: readonly Card[];
  dead?: readonly Card[];
  /** Max (assignments × boards) for exact enumeration; beyond this Monte Carlo is used. */
  exactLimit?: number;
  /** Force a method. */
  method?: 'exact' | 'monte-carlo';
  /** Monte Carlo: stop after this many samples. */
  maxSamples?: number;
  /** Monte Carlo: stop once the standard error of player 1's equity is below this. */
  targetStdErr?: number;
  seed?: number;
}

export interface PlayerEquity {
  /** win + tie shares, 0..1 */
  equity: number;
  /** Fraction of outcomes won outright. */
  win: number;
  /** Fraction of outcomes tied for the best hand. */
  tie: number;
  /** Weighted combos remaining after card removal (board / dead cards). */
  combos: number;
}

export interface EquityResult {
  players: PlayerEquity[];
  method: 'exact' | 'monte-carlo';
  /** Outcomes evaluated (boards × assignments for exact, samples for MC). */
  samples: number;
  /** Standard error of player 1's equity (0 for exact). */
  stdErr: number;
  done: boolean;
  /** 0..1 (exact: assignments processed; MC: samples / maxSamples). */
  progress: number;
  elapsedMs: number;
}

export interface EquityCalc {
  readonly method: 'exact' | 'monte-carlo';
  /** Runs for up to `budgetMs` and returns the current result. */
  step(budgetMs: number): EquityResult;
}

interface PlayerCombos {
  c1: Uint8Array;
  c2: Uint8Array;
  w: Float64Array;
  cdf: Float64Array;
  total: number;
}

const DEFAULTS = { exactLimit: 3_000_000, maxSamples: 2_000_000, targetStdErr: 0.0005, seed: 1 };

/** Small, fast, seedable PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return Math.round(r);
}

function playerCombos(weights: ComboWeights, blocked: Uint8Array): PlayerCombos {
  const c1: number[] = [];
  const c2: number[] = [];
  const w: number[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) {
    const wi = weights[i]!;
    if (wi <= 0) continue;
    const a = COMBO_CARDS[2 * i]!;
    const b = COMBO_CARDS[2 * i + 1]!;
    if (blocked[a] || blocked[b]) continue;
    c1.push(a);
    c2.push(b);
    w.push(wi);
  }
  const cdf = new Float64Array(w.length);
  let total = 0;
  for (let i = 0; i < w.length; i++) cdf[i] = total += w[i]!;
  return { c1: Uint8Array.from(c1), c2: Uint8Array.from(c2), w: Float64Array.from(w), cdf, total };
}

/**
 * Creates an equity calculation for 2..10 players, each given as combo weights
 * (a single hand is just a one-combo range). Card removal between players, the
 * board and dead cards is handled exactly in both methods.
 */
export function createEquityCalc(ranges: readonly ComboWeights[], options: EquityOptions = {}): EquityCalc {
  const opts = { ...DEFAULTS, ...options };
  const board = [...(opts.board ?? [])];
  const dead = [...(opts.dead ?? [])];
  const n = ranges.length;
  if (n < 2 || n > 10) throw new Error('Need 2 to 10 players');
  if (board.length > 5 || board.length === 1 || board.length === 2) throw new Error('Board must have 0, 3, 4 or 5 cards');

  const blocked = new Uint8Array(NUM_CARDS);
  for (const c of [...board, ...dead]) {
    if (blocked[c]) throw new Error('Duplicate card in board / dead cards');
    blocked[c] = 1;
  }
  const players = ranges.map((r) => playerCombos(r, blocked));
  players.forEach((p, i) => {
    if (p.total <= 0) throw new Error(`Player ${i + 1} has no possible hands`);
  });

  const need = 5 - board.length;
  const deck: number[] = [];
  for (let c = 0; c < NUM_CARDS; c++) if (!blocked[c]) deck.push(c);
  const boardsPerAssignment = binom(deck.length - 2 * n, need);
  const assignmentsBound = players.reduce((p, x) => p * x.w.length, 1);
  const method =
    opts.method ?? (assignmentsBound * boardsPerAssignment <= opts.exactLimit ? 'exact' : 'monte-carlo');

  const winW = new Float64Array(n);
  const tieW = new Float64Array(n);
  const shareW = new Float64Array(n);
  let totalW = 0;
  let samples = 0;
  const hands = Array.from({ length: n }, () => new Uint8Array(7));
  for (const h of hands) for (let k = 0; k < board.length; k++) h[2 + k] = board[k]!;
  const values = new Int32Array(n);
  const start = performance.now();

  /** Scores the current 7-card hands with weight `w`; returns player 1's share. */
  const score = (w: number): number => {
    let best = -1;
    let count = 0;
    for (let p = 0; p < n; p++) {
      const v = evaluate(hands[p]!, 7);
      values[p] = v;
      if (v > best) {
        best = v;
        count = 1;
      } else if (v === best) count++;
    }
    const share = 1 / count;
    for (let p = 0; p < n; p++) {
      if (values[p] !== best) continue;
      if (count === 1) winW[p]! += w;
      else tieW[p]! += w;
      shareW[p]! += w * share;
    }
    totalW += w;
    samples++;
    return values[0] === best ? share : 0;
  };

  const result = (done: boolean, progress: number, stdErr: number): EquityResult => ({
    players: players.map((p, i) => ({
      equity: totalW ? shareW[i]! / totalW : 0,
      win: totalW ? winW[i]! / totalW : 0,
      tie: totalW ? tieW[i]! / totalW : 0,
      combos: p.total,
    })),
    method,
    samples,
    stdErr,
    done,
    progress,
    elapsedMs: performance.now() - start,
  });

  if (method === 'exact') {
    // Depth-first over assignments (one combo per player, no shared cards).
    const idx = new Int32Array(n).fill(-1);
    const used = new Uint8Array(NUM_CARDS);
    let depth = 0;
    let finished = false;
    let processed = 0;
    const avail = new Uint8Array(deck.length);
    const pos = new Int32Array(Math.max(need, 1));

    const nextAssignment = (): boolean => {
      while (depth >= 0) {
        const p = players[depth]!;
        if (idx[depth]! >= 0) {
          used[p.c1[idx[depth]!]!] = 0;
          used[p.c2[idx[depth]!]!] = 0;
        }
        let i = idx[depth]! + 1;
        while (i < p.w.length && (used[p.c1[i]!] || used[p.c2[i]!])) i++;
        if (i >= p.w.length) {
          idx[depth] = -1;
          depth--;
          continue;
        }
        idx[depth] = i;
        used[p.c1[i]!] = 1;
        used[p.c2[i]!] = 1;
        if (depth === n - 1) return true;
        depth++;
      }
      return false;
    };

    const runBoards = () => {
      let w = 1;
      for (let p = 0; p < n; p++) {
        const pl = players[p]!;
        const i = idx[p]!;
        hands[p]![0] = pl.c1[i]!;
        hands[p]![1] = pl.c2[i]!;
        w *= pl.w[i]!;
      }
      let m = 0;
      for (const c of deck) if (!used[c]) avail[m++] = c;
      if (need === 0) {
        score(w);
        return;
      }
      for (let k = 0; k < need; k++) pos[k] = k;
      const off = 2 + board.length;
      for (;;) {
        for (let k = 0; k < need; k++) {
          const c = avail[pos[k]!]!;
          for (let p = 0; p < n; p++) hands[p]![off + k] = c;
        }
        score(w);
        let k = need - 1;
        while (k >= 0 && pos[k] === m - need + k) k--;
        if (k < 0) break;
        pos[k]!++;
        for (let j = k + 1; j < need; j++) pos[j] = pos[j - 1]! + 1;
      }
    };

    return {
      method,
      step(budgetMs) {
        const t0 = performance.now();
        while (!finished && performance.now() - t0 < budgetMs) {
          if (!nextAssignment()) {
            finished = true;
            break;
          }
          runBoards();
          processed++;
        }
        return result(finished, finished ? 1 : Math.min(0.99, processed / assignmentsBound), 0);
      },
    };
  }

  // ---- Monte Carlo ----
  const rng = mulberry32(opts.seed);
  const used = new Uint8Array(NUM_CARDS);
  const drawn = new Int32Array(Math.max(need, 1));
  let sum = 0;
  let sumSq = 0;
  let rejects = 0;
  let finished = false;

  const pick = (p: PlayerCombos): number => {
    const r = rng() * p.total;
    let lo = 0;
    let hi = p.cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (p.cdf[mid]! > r) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  const stdErr = () => {
    if (samples < 2) return 1;
    const mean = sum / samples;
    return Math.sqrt(Math.max(0, sumSq / samples - mean * mean) / samples);
  };
  const release = (upTo: number) => {
    for (let q = 0; q < upTo; q++) {
      used[hands[q]![0]!] = 0;
      used[hands[q]![1]!] = 0;
    }
  };

  const sampleOnce = () => {
    // Joint sample of non-overlapping combos; rejecting conflicts keeps the joint distribution exact.
    for (;;) {
      let p = 0;
      for (; p < n; p++) {
        const pl = players[p]!;
        const i = pick(pl);
        const a = pl.c1[i]!;
        const b = pl.c2[i]!;
        if (used[a] || used[b]) break;
        used[a] = 1;
        used[b] = 1;
        hands[p]![0] = a;
        hands[p]![1] = b;
      }
      if (p === n) break;
      release(p);
      if (++rejects > 10_000 && rejects > samples * 50) throw new Error('Ranges overlap too much to sample');
    }
    const off = 2 + board.length;
    for (let k = 0; k < need; k++) {
      let c: number;
      do c = deck[(rng() * deck.length) | 0]!;
      while (used[c]);
      used[c] = 1;
      drawn[k] = c;
      for (let p = 0; p < n; p++) hands[p]![off + k] = c;
    }
    const s = score(1);
    sum += s;
    sumSq += s * s;
    for (let k = 0; k < need; k++) used[drawn[k]!] = 0;
    release(n);
  };

  const isDone = () => samples >= opts.maxSamples || (samples >= 5000 && stdErr() <= opts.targetStdErr);

  return {
    method,
    step(budgetMs) {
      const t0 = performance.now();
      while (!finished) {
        for (let i = 0; i < 1000; i++) sampleOnce();
        if (isDone()) finished = true;
        if (performance.now() - t0 >= budgetMs) break;
      }
      return result(finished, finished ? 1 : Math.min(0.99, samples / opts.maxSamples), stdErr());
    },
  };
}

/** Runs an equity calculation to completion (synchronously). */
export function calcEquity(ranges: readonly ComboWeights[], options: EquityOptions = {}): EquityResult {
  const calc = createEquityCalc(ranges, options);
  let r = calc.step(Infinity);
  while (!r.done) r = calc.step(Infinity);
  return r;
}
