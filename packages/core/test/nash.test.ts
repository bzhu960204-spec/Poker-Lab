import { describe, expect, it } from 'vitest';
import { handClassByName, nashThresholds, pushFoldCharts, solveHeadsUpPushFold } from '../src';

const idx = (name: string) => handClassByName(name)!.index;

describe('heads-up push/fold Nash', () => {
  const s10 = solveHeadsUpPushFold({ stackBB: 10 });

  it('converges to a near-unexploitable equilibrium', () => {
    expect(s10.exploitability).toBeGreaterThanOrEqual(-1e-9);
    expect(s10.exploitability).toBeLessThan(0.005);
  });

  it('matches the well-known 10bb ranges (≈58% push, ≈37% call)', () => {
    expect(s10.pushPct).toBeGreaterThan(55);
    expect(s10.pushPct).toBeLessThan(62);
    expect(s10.callPct).toBeGreaterThan(33);
    expect(s10.callPct).toBeLessThan(41);
    expect(s10.push[idx('AA')]).toBe(1);
    expect(s10.call[idx('AA')]).toBe(1);
    expect(s10.push[idx('K2o')]).toBe(1);
    expect(s10.push[idx('72o')]).toBe(0);
    expect(s10.call[idx('K8o')]).toBe(1);
    expect(s10.call[idx('Q2o')]).toBe(0);
  });

  it('tightens as stacks get deeper and loosens with antes', () => {
    const pct = [3, 6, 10, 15, 20].map((s) => solveHeadsUpPushFold({ stackBB: s, iterations: 800 }).pushPct);
    for (let i = 1; i < pct.length; i++) expect(pct[i]!).toBeLessThan(pct[i - 1]!);
    const withAnte = solveHeadsUpPushFold({ stackBB: 15, anteBB: 0.125, iterations: 800 });
    expect(withAnte.pushPct).toBeGreaterThan(pct[3]!);
  });

  it('computes push/call thresholds per hand class', () => {
    const t = nashThresholds([2, 4, 6, 8, 10, 12]);
    expect(t.push[idx('AA')]).toBe(Infinity);
    expect(t.push[idx('72o')]).toBeLessThan(6);
    expect(t.push[idx('K2o')]).toBeGreaterThanOrEqual(10);
    expect(t.call[idx('KK')]).toBe(Infinity);
  });

  it('converts solutions into range charts', () => {
    const [push, call] = pushFoldCharts(s10);
    expect(push.id).toBe('nash-hu-push-fold:sb-push-10bb');
    expect(push.cells.AA).toEqual({ allin: 1 });
    expect(push.cells['72o']).toBeUndefined();
    expect(push.context).toMatchObject({ heroPosition: 'SB', effectiveStackBB: 10, tableSize: 2, preflopLine: [] });
    expect(call.context.preflopLine).toEqual(['SB:allin']);
    expect(call.cells.AA).toEqual({ call: 1 });
  });
});
