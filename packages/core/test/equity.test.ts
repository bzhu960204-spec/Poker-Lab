import { describe, expect, it } from 'vitest';
import {
  HAND_CLASSES,
  type PlayerEquity,
  calcEquity,
  comboCards,
  createEquityCalc,
  handClassByName,
  parseCards,
  parseRange,
  preflopEquity,
  preflopMatrixInfo,
} from '../src';

const r = (text: string) => parseRange(text).weights;
const board = (s: string) => parseCards(s);

describe('calcEquity — exact', () => {
  it('enumerates all 1,712,304 boards for hand vs hand preflop', () => {
    const res = calcEquity([r('AsAh'), r('KdKc')]);
    expect(res.method).toBe('exact');
    expect(res.samples).toBe(1_712_304);
    const [aa, kk] = res.players as [PlayerEquity, PlayerEquity];
    expect(aa.equity + kk.equity).toBeCloseTo(1, 9);
    expect(aa.equity).toBeGreaterThan(0.81);
    expect(aa.equity).toBeLessThan(0.83);
    expect(aa.tie).toBeCloseTo(kk.tie, 9);
  });

  it('handles river showdowns and split pots', () => {
    const win = calcEquity([r('AhKh'), r('QsQd')], { board: board('Kd 7c 2s 3h 9d') });
    expect(win.players.map((p) => p.equity)).toEqual([1, 0]);
    expect(win.samples).toBe(1);

    const chop = calcEquity([r('2c3d'), r('4c5d')], { board: board('Ah Kh Qh Jh Th') });
    expect(chop.players.map((p) => [p.equity, p.tie])).toEqual([
      [0.5, 1],
      [0.5, 1],
    ]);
  });

  it('applies card removal from board and dead cards', () => {
    // Only AsAd remains for "AA" when Ah and Ac are on board / dead.
    const res = calcEquity([r('AA'), r('KK')], { board: board('Ah 7c 2d'), dead: board('Ac') });
    expect(res.players[0]!.combos).toBe(1);
    expect(res.players[1]!.combos).toBe(6);
  });

  it('supports 3+ players', () => {
    const res = calcEquity([r('AhAd'), r('KhKd'), r('QhQd')], { board: board('2c 7s 9d') });
    const sum = res.players.reduce((s, p) => s + p.equity, 0);
    expect(sum).toBeCloseTo(1, 9);
    expect(res.players[0]!.equity).toBeGreaterThan(res.players[1]!.equity);
  });

  it('rejects impossible inputs', () => {
    expect(() => calcEquity([r('AhKh'), r('AhKh')], { board: board('Ah 2c 3d') })).toThrow(/no possible hands/);
    expect(() => calcEquity([r('AA')])).toThrow();
    expect(() => calcEquity([r('AA'), r('KK')], { board: board('2c 3c') })).toThrow(/Board/);
  });
});

describe('calcEquity — Monte Carlo', () => {
  it('matches exact enumeration within a few standard errors', () => {
    const ranges = [r('AhKh'), r('QQ+, AK, 77, T9s')];
    const opts = { board: board('Qh 7h 2c') };
    const exact = calcEquity(ranges, { ...opts, method: 'exact' });
    const mc = calcEquity(ranges, { ...opts, method: 'monte-carlo', maxSamples: 200_000, targetStdErr: 0, seed: 7 });
    expect(mc.method).toBe('monte-carlo');
    expect(Math.abs(mc.players[0]!.equity - exact.players[0]!.equity)).toBeLessThan(4 * mc.stdErr + 1e-3);
  });

  it('reproduces well-known preflop numbers', () => {
    const vsRandom = calcEquity([r('AA'), r('any')], { maxSamples: 300_000, targetStdErr: 0 });
    expect(vsRandom.method).toBe('monte-carlo');
    expect(vsRandom.players[0]!.equity).toBeCloseTo(0.852, 2); // AA vs random ≈ 85.2%
    const aaKK = calcEquity([r('AA'), r('KK')], { method: 'monte-carlo', maxSamples: 300_000, targetStdErr: 0 });
    expect(aaKK.players[0]!.equity).toBeCloseTo(0.82, 2); // AA vs KK ≈ 82%
  });

  it('is deterministic for a given seed and can be stepped', () => {
    const a = calcEquity([r('22+'), r('AKo')], { maxSamples: 20_000, targetStdErr: 0, seed: 3 });
    const b = calcEquity([r('22+'), r('AKo')], { maxSamples: 20_000, targetStdErr: 0, seed: 3 });
    expect(a.players).toEqual(b.players);

    const calc = createEquityCalc([r('any'), r('any')], { maxSamples: 50_000, targetStdErr: 0 });
    const first = calc.step(0);
    expect(first.done).toBe(false);
    expect(first.samples).toBeGreaterThan(0);
  });
});

describe('preflop matrix', () => {
  const eq = (a: string, b: string) => preflopEquity(handClassByName(a)!.index, handClassByName(b)!.index);

  it.runIf(preflopMatrixInfo.samplesPerPair > 0)('contains sensible, consistent values', () => {
    expect(eq('AA', 'KK')).toBeCloseTo(0.82, 2);
    expect(eq('KK', 'AA')).toBeCloseTo(1 - eq('AA', 'KK'), 4);
    expect(eq('AKo', '22')).toBeGreaterThan(0.44);
    expect(eq('AKo', '22')).toBeLessThan(0.49);
    expect(eq('AA', 'AA')).toBeCloseTo(0.5, 4); // 16-bit quantization
    // AA vs a random hand ≈ 85.2%: weight each class by its combos that don't share cards with AA.
    const aa = HAND_CLASSES[handClassByName('AA')!.index]!;
    let num = 0;
    let den = 0;
    for (const h of HAND_CLASSES) {
      let pairs = 0;
      for (const a of aa.combos)
        for (const b of h.combos) {
          const [a1, a2] = comboCards(a);
          const [b1, b2] = comboCards(b);
          if (a1 !== b1 && a1 !== b2 && a2 !== b1 && a2 !== b2) pairs++;
        }
      num += pairs * preflopEquity(aa.index, h.index);
      den += pairs;
    }
    expect(num / den).toBeCloseTo(0.852, 2);
  });
});
