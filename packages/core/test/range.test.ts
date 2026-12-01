import { describe, expect, it } from 'vitest';
import {
  NUM_COMBOS,
  comboCount,
  formatRange,
  handClassByName,
  parseCombo,
  parseRange,
  rangePercent,
  toClassWeights,
} from '../src';

const classW = (text: string, name: string) =>
  toClassWeights(parseRange(text).weights)[handClassByName(name)!.index];

describe('parseRange', () => {
  it('expands standard notation into the right number of combos', () => {
    const cases: [string, number][] = [
      ['AA', 6],
      ['AKs', 4],
      ['AKo', 12],
      ['AK', 16],
      ['TT+', 30],
      ['AA-TT', 30],
      ['ATs+', 16],
      ['A5s-A2s', 16],
      ['KTo+', 36],
      ['AhKh', 1],
      ['any', NUM_COMBOS],
      ['22+, A2s+, K9s+, ATo+', 78 + 48 + 16 + 48],
    ];
    for (const [text, n] of cases) {
      const { weights, errors } = parseRange(text);
      expect(errors, text).toEqual([]);
      expect(comboCount(weights), text).toBeCloseTo(n, 5);
    }
    expect(rangePercent(parseRange('any').weights)).toBeCloseTo(100);
  });

  it('is tolerant of case, separators, reversed spans and "10"', () => {
    expect(comboCount(parseRange('aks  qq;jj\nA2s-A5s').weights)).toBe(4 + 6 + 6 + 16);
    expect(comboCount(parseRange('22-44').weights)).toBe(18);
    expect(comboCount(parseRange('A10s').weights)).toBe(4);
  });

  it('supports weights in all common formats; later tokens override', () => {
    expect(classW('AKs:0.5', 'AKs')).toBeCloseTo(0.5);
    expect(classW('AKs:50%', 'AKs')).toBeCloseTo(0.5);
    expect(classW('[25]AKs, AQs[/25], AJs', 'AQs')).toBeCloseTo(0.25);
    expect(classW('[25]AKs, AQs[/25], AJs', 'AJs')).toBeCloseTo(1);
    expect(classW('TT+, QQ:0.3', 'QQ')).toBeCloseTo(0.3);
    expect(classW('TT+, QQ:0.3', 'KK')).toBeCloseTo(1);
  });

  it('reports bad tokens without aborting the rest', () => {
    const { weights, errors } = parseRange('AA, XYZ, KK, AKs:150, 72s-83s');
    expect(errors.map((e) => e.token)).toEqual(['XYZ', 'AKs:150', '72s-83s']);
    expect(comboCount(weights)).toBe(12);
  });
});

describe('formatRange', () => {
  it('produces compact notation', () => {
    expect(formatRange(parseRange('TT+, 88-66, AKs, AQs, AJs, A5s-A2s, KQo').weights)).toBe(
      'TT+, 88-66, AJs+, A5s-A2s, KQo',
    );
    expect(formatRange(parseRange('AKs:0.5, AQs:0.5').weights)).toBe('AQs+:0.5');
  });

  it('round-trips arbitrary ranges including partial classes', () => {
    const inputs = [
      '22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 97s+, 87s, 76s, 65s, ATo+, KJo+, QJo',
      'QQ+:0.75, AKs, AKo:0.4, A5s:0.33, AhKh, KsQs:0.2',
      'any',
      '',
    ];
    for (const text of inputs) {
      const a = parseRange(text).weights;
      const formatted = formatRange(a);
      const b = parseRange(formatted);
      expect(b.errors, formatted).toEqual([]);
      for (let i = 0; i < NUM_COMBOS; i++) expect(b.weights[i]).toBeCloseTo(a[i]!, 3);
    }
  });

  it('lists individual combos when a class is partially selected', () => {
    const w = parseRange('AhKh, AsKs').weights;
    expect(w[parseCombo('AhKh')]).toBe(1);
    expect(formatRange(w)).toBe('AhKh, AsKs');
  });
});
