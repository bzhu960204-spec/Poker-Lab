import { type Card, NUM_CARDS } from '../cards/card';
import { COMBO_CARDS, COMBO_TO_CLASS, HAND_CLASSES, NUM_COMBOS } from '../cards/combos';
import type { ComboWeights } from '../range/range';

/** Equity needed to call: call / (pot + call). `pot` includes the bet being faced. */
export const potOdds = (pot: number, call: number): number => (call <= 0 ? 0 : call / (pot + call));

/** Minimum defense frequency vs a bet into `pot` (pot before the bet): pot / (pot + bet). */
export const mdf = (pot: number, bet: number): number => (bet <= 0 ? 1 : pot / (pot + bet));

/** Fold frequency a pure bluff needs to break even: bet / (pot + bet). */
export const alpha = (pot: number, bet: number): number => (bet <= 0 ? 0 : bet / (pot + bet));

/** Share of bluffs in a polarized river betting range that makes the caller indifferent: bet / (pot + 2·bet). */
export const riverBluffShare = (pot: number, bet: number): number => (bet <= 0 ? 0 : bet / (pot + 2 * bet));

/** Stack-to-pot ratio. */
export const spr = (effectiveStack: number, pot: number): number => (pot <= 0 ? Infinity : effectiveStack / pot);

export const betToPotFraction = (pot: number, bet: number): number => (pot <= 0 ? 0 : bet / pot);
export const potFractionToBet = (pot: number, fraction: number): number => pot * fraction;

/** EV of calling now (ignoring future streets): equity·(pot + call) − call. `pot` includes the bet faced. */
export const callEv = (pot: number, call: number, equity: number): number => equity * (pot + call) - call;

/**
 * Extra chips you must win on later streets for a call to break even (implied odds),
 * given current equity. 0 when the call is already +EV.
 */
export function impliedOddsNeeded(pot: number, call: number, equity: number): number {
  if (equity <= 0) return Infinity;
  return Math.max(0, (call - equity * (pot + call)) / equity);
}

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/**
 * Exact probability of hitting at least one of `outs` within `cardsToCome` cards drawn from
 * `unseen` unknown cards (47 on the flop, 46 on the turn, from your own perspective).
 */
export function outsProbability(outs: number, cardsToCome: 1 | 2, unseen: number): number {
  if (outs <= 0) return 0;
  return 1 - binom(unseen - outs, cardsToCome) / binom(unseen, cardsToCome);
}

/** "Rule of 2 and 4" approximation, for comparison. */
export const outsRuleOfThumb = (outs: number, cardsToCome: 1 | 2): number =>
  Math.min(1, (outs * (cardsToCome === 2 ? 4 : 2)) / 100);

export interface ComboRemoval {
  before: number;
  after: number;
  /** Weighted combos per hand class that has any weight. */
  byClass: { classIndex: number; name: string; before: number; after: number }[];
}

/** Weighted combos of a range before/after removing known cards (board, own hand, dead cards). */
export function combosAfterRemoval(weights: ComboWeights, removed: readonly Card[]): ComboRemoval {
  const blocked = new Uint8Array(NUM_CARDS);
  for (const c of removed) blocked[c] = 1;
  const before = new Float64Array(HAND_CLASSES.length);
  const after = new Float64Array(HAND_CLASSES.length);
  for (let i = 0; i < NUM_COMBOS; i++) {
    const w = weights[i]!;
    if (w <= 0) continue;
    const cls = COMBO_TO_CLASS[i]!;
    before[cls]! += w;
    if (!blocked[COMBO_CARDS[2 * i]!] && !blocked[COMBO_CARDS[2 * i + 1]!]) after[cls]! += w;
  }
  const byClass = HAND_CLASSES.filter((h) => before[h.index]! > 0).map((h) => ({
    classIndex: h.index,
    name: h.name,
    before: before[h.index]!,
    after: after[h.index]!,
  }));
  return {
    before: byClass.reduce((s, c) => s + c.before, 0),
    after: byClass.reduce((s, c) => s + c.after, 0),
    byClass,
  };
}
