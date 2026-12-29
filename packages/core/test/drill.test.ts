import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type Hand,
  buildReplay,
  categoryLabel,
  classWeights,
  describeChartSpot,
  gradeGuess,
  gradeRangeAnswer,
  guessSpots,
  handClassByName,
  importHandHistoryText,
  isDrillResult,
  latestDrillAnswers,
  normalizeChart,
  parseCombo,
  pickRangeQuestion,
  rangeOptions,
} from '../src';

const FIX = join(__dirname, 'fixtures', 'hh');
const [handA] = importHandHistoryText(readFileSync(join(FIX, 'pokerstars', 'cash-6max.txt'), 'utf8')).hands as Hand[];

describe('guess the action', () => {
  const ohh = handA!.ohh;
  const hero = ohh.players.find((p) => p.name === 'Hero')!;
  const spots = guessSpots(buildReplay(ohh), hero.id, ohh.big_blind_amount);

  it('finds every decision with the options the player had', () => {
    expect(spots.map((s) => [s.street, s.actual.category])).toEqual([
      ['Preflop', 'aggressive'],
      ['Preflop', 'passive'],
      ['Flop', 'aggressive'],
      ['Turn', 'aggressive'],
    ]);
    const [open, vs3bet, flopRaise, turnShove] = spots as [(typeof spots)[0], (typeof spots)[0], (typeof spots)[0], (typeof spots)[0]];
    expect(open.categories).toEqual(['fold', 'passive', 'aggressive']);
    expect(open.sizes.map((s) => s.label)).toEqual(['2 BB', '2.5 BB', '3 BB', '4 BB', 'All-in']);
    expect(open.sizes[open.actual.sizeIndex!]!.label).toBe('3 BB'); // raised to $0.30
    expect(vs3bet.toCall).toBeCloseTo(0.9, 6);
    expect(categoryLabel(vs3bet, 'passive')).toBe('Call');
    expect(flopRaise.sizes[flopRaise.actual.sizeIndex!]!.label).toBe('3x'); // $1.50 -> $4.50
    // Checked to on the turn: a bet, and the shove maps to all-in.
    expect(categoryLabel(turnShove, 'aggressive')).toBe('Bet');
    expect(turnShove.categories).toEqual(['passive', 'aggressive']);
    expect(turnShove.sizes[turnShove.actual.sizeIndex!]!.allIn).toBe(true);
  });

  it('grades the category, then the size', () => {
    const open = spots[0]!;
    expect(gradeGuess(open, { category: 'passive' })).toEqual({ correct: false });
    expect(gradeGuess(open, { category: 'aggressive', sizeIndex: 2 })).toEqual({ correct: true, sizing: true });
    expect(gradeGuess(open, { category: 'aggressive', sizeIndex: 0 })).toEqual({ correct: true, sizing: false });
    expect(gradeGuess(spots[1]!, { category: 'passive' })).toEqual({ correct: true });
  });
});

describe('range trainer', () => {
  const chart = normalizeChart(
    {
      name: 'CO open',
      context: { heroPosition: 'CO', effectiveStackBB: 100, tableSize: 6 },
      actions: [{ key: 'raise:2.5bb' }],
      rangeText: { 'raise:2.5bb': 'AA, AKs' },
      cells: { A5s: { 'raise:2.5bb': 0.4 } },
    },
    { now: '2026-01-01T00:00:00.000Z' },
  ).chart;

  it('offers the chart actions plus fold and grades by frequency', () => {
    const a5s = rangeOptions(chart, parseCombo('As5s'));
    expect(a5s.map((o) => [o.key, o.frequency])).toEqual([
      ['raise:2.5bb', 0.4],
      ['fold', 0.6],
    ]);
    expect(gradeRangeAnswer({ options: a5s }, 'fold').verdict).toBe('best');
    expect(gradeRangeAnswer({ options: a5s }, 'raise:2.5bb').verdict).toBe('ok');
    const aa = rangeOptions(chart, parseCombo('AsAh'));
    expect(gradeRangeAnswer({ options: aa }, 'fold')).toMatchObject({ verdict: 'mistake', frequency: 0 });
  });

  it('asks mostly about played, mixed and edge hands, and missed ones more', () => {
    const w = classWeights(chart);
    const at = (name: string) => w[handClassByName(name)!.index]!;
    expect(at('A5s')).toBeGreaterThan(at('AA')); // mixed
    expect(at('KK')).toBeGreaterThan(at('72o')); // next to AA
    expect(classWeights(chart, new Set(['72o']))[handClassByName('72o')!.index]).toBeGreaterThan(at('72o'));

    let seed = 1;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const q = pickRangeQuestion([chart], rng)!;
    expect(q.chart).toBe(chart);
    expect(q.options.at(-1)!.key).toBe('fold');
    expect(q.comboText).toHaveLength(4);
    expect(pickRangeQuestion([], rng)).toBeUndefined();
    expect(describeChartSpot(chart)).toBe('CO · 100bb · first in · 6-max');
  });
});

describe('drill results', () => {
  it('validates results and keeps the latest answer per question', () => {
    const base = { kind: 'range', chartId: 'c', chartName: 'C', combo: 'AhKh', chosen: 'fold', frequency: 0 } as const;
    const first = { ...base, id: '1', createdAt: '2026-01-01', hand: 'AKs', verdict: 'mistake' } as const;
    const again = { ...first, id: '2', createdAt: '2026-01-02', verdict: 'best' } as const;
    const other = { ...first, id: '3', hand: 'AQs' } as const;
    expect(isDrillResult(first)).toBe(true);
    expect(isDrillResult({ ...first, kind: 'nope' })).toBe(false);
    expect(latestDrillAnswers([first, other, again]).map((r) => r.id).sort()).toEqual(['2', '3']);
  });
});
