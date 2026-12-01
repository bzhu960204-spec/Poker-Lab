import { describe, expect, it } from 'vitest';
import {
  alpha,
  bubbleFactor,
  bubbleFactorMatrix,
  callEv,
  combosAfterRemoval,
  icmEquity,
  icmRequiredEquity,
  impliedOddsNeeded,
  mdf,
  outsProbability,
  parseCards,
  parseRange,
  potOdds,
  riverBluffShare,
  spr,
} from '../src';

describe('odds helpers', () => {
  it('computes the standard ratios', () => {
    expect(potOdds(100, 50)).toBeCloseTo(1 / 3); // call 50 into 100 (incl. bet)
    expect(mdf(100, 100)).toBeCloseTo(0.5); // pot-sized bet
    expect(alpha(100, 50)).toBeCloseTo(1 / 3); // half-pot bluff needs 33% folds
    expect(riverBluffShare(100, 100)).toBeCloseTo(1 / 3); // pot bet: 1 bluff per 2 value
    expect(spr(500, 100)).toBe(5);
    expect(callEv(150, 50, 0.25)).toBeCloseTo(0); // exactly break-even
    expect(impliedOddsNeeded(150, 50, 0.2)).toBeCloseTo(50); // need to win 50 more
    expect(impliedOddsNeeded(150, 50, 0.5)).toBe(0);
  });

  it('computes exact outs probabilities', () => {
    expect(outsProbability(9, 2, 47)).toBeCloseTo(1 - 703 / 1081, 6); // flush draw on flop ≈ 35%
    expect(outsProbability(9, 1, 46)).toBeCloseTo(9 / 46, 6);
    expect(outsProbability(0, 2, 47)).toBe(0);
  });

  it('counts combos after card removal', () => {
    const r = combosAfterRemoval(parseRange('AA, KQs').weights, parseCards('Ah Kd 7c'));
    expect(r.before).toBe(10);
    expect(r.after).toBe(3 + 3);
    expect(r.byClass.map((c) => [c.name, c.after])).toEqual([
      ['AA', 3],
      ['KQs', 3],
    ]);
  });
});

/** Reference ICM by enumerating every finishing order (only for small n). */
function icmBrute(stacks: number[], payouts: number[]): number[] {
  const n = stacks.length;
  const eq = new Array(n).fill(0);
  const rec = (remaining: number[], place: number, prob: number) => {
    if (place >= payouts.length || remaining.length === 0) return;
    const total = remaining.reduce((s, i) => s + stacks[i]!, 0);
    for (const i of remaining) {
      const p = (prob * stacks[i]!) / total;
      eq[i] += p * payouts[place]!;
      rec(
        remaining.filter((x) => x !== i),
        place + 1,
        p,
      );
    }
  };
  rec([...Array(n).keys()], 0, 1);
  return eq;
}

describe('ICM', () => {
  it('matches brute-force Malmuth–Harville', () => {
    const cases: [number[], number[]][] = [
      [[5000, 3000, 2000], [50, 30, 20]],
      [[1500, 4000, 2500, 800, 1200], [50, 30, 20]],
      [[10, 20, 30, 40, 50, 60], [40, 25, 15, 10, 6, 4]],
    ];
    for (const [stacks, pays] of cases) {
      const a = icmEquity(stacks, pays);
      const b = icmBrute(stacks, pays);
      a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));
      expect(a.reduce((s, x) => s + x, 0)).toBeCloseTo(pays.slice(0, stacks.length).reduce((s, x) => s + x, 0), 9);
    }
  });

  it('handles special cases', () => {
    expect(icmEquity([1, 3], [100])).toEqual([25, 75]); // winner-take-all = chip share
    expect(icmEquity([100, 100, 100], [50, 30, 20]).map((x) => +x.toFixed(9))).toEqual([
      33.333333333, 33.333333333, 33.333333333,
    ]);
    expect(icmEquity([0, 500, 500], [50, 30, 20])).toEqual([0, 40, 40]); // busted player gets nothing here
  });

  it('Monte Carlo approximates exact ICM', () => {
    const stacks = [3200, 2100, 1800, 1500, 900, 700, 500, 300];
    const pays = [40, 25, 15, 10, 6, 4];
    const exact = icmEquity(stacks, pays);
    const mc = icmEquity(stacks, pays, { method: 'monte-carlo', samples: 200_000 });
    mc.forEach((v, i) => expect(Math.abs(v - exact[i]!)).toBeLessThan(0.15));
  });

  it('computes bubble factors', () => {
    expect(bubbleFactor([1000, 2000, 3000], [100], 0, 1)).toBeCloseTo(1, 9); // winner-take-all: no ICM pressure
    const bf = bubbleFactor([3000, 3000, 3000, 1000], [50, 30, 20], 0, 1); // bubble with a short stack
    expect(bf).toBeGreaterThan(1.3);
    const m = bubbleFactorMatrix([3000, 3000, 3000, 1000], [50, 30, 20]);
    expect(Number.isNaN(m[0]![0]!)).toBe(true);
    expect(m[0]![1]).toBeCloseTo(bf, 9);
    // Calling getting 2:1 (33% needed in chips) with BF 1.5 needs 42.9%.
    expect(icmRequiredEquity(1 / 3, 1.5)).toBeCloseTo(0.75 / 1.75, 9);
  });
});
