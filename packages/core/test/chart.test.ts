import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  HAND_CLASSES,
  actionRangeText,
  chartLibraryJsonSchema,
  chartScenario,
  chartStats,
  chartToInput,
  classStrategy,
  comboStrategy,
  compareCharts,
  groupStrategy,
  handClassByName,
  importStudyJson,
  normalizeChart,
  paintClass,
  parseCombo,
  setActionRangeText,
  type ChartInput,
} from '../src';

const DOCS = join(__dirname, '..', '..', '..', 'docs', 'import-formats');
const cls = (name: string) => handClassByName(name)!.index;

const base: ChartInput = {
  name: 'Test',
  context: { heroPosition: 'BB', preflopLine: ['BTN:raise:2.5bb'] },
  actions: [{ key: 'raise:11bb' }, { key: 'call' }],
};

describe('normalizeChart', () => {
  it('builds class cells from per-action range text and applies overrides', () => {
    const { chart, warnings } = normalizeChart({
      ...base,
      rangeText: { 'raise:11bb': 'QQ+, AKs, A5s:0.5', call: 'JJ-TT, A5s:0.5' },
      cells: { KQs: { call: 75 } },
      combos: { AhKh: { call: 1 } },
    });
    expect(warnings).toEqual([]);
    expect(chart.context).toMatchObject({ gameType: 'cash', tableSize: 6, effectiveStackBB: 100 });
    expect(chart.cells.QQ).toEqual({ 'raise:11bb': 1 });
    expect(chart.cells.A5s).toEqual({ 'raise:11bb': 0.5, call: 0.5 });
    expect(chart.cells.KQs).toEqual({ call: 0.75 }); // percentages accepted
    // AKs is no longer uniform -> combo overrides + averaged class strategy
    expect(chart.cells.AKs).toBeUndefined();
    expect(comboStrategy(chart, parseCombo('AhKh'))).toEqual({ call: 1 });
    expect(comboStrategy(chart, parseCombo('AsKs'))).toEqual({ 'raise:11bb': 1 });
    expect(classStrategy(chart, cls('AKs'))).toEqual({ 'raise:11bb': 0.75, call: 0.25 });
    expect(chart.actions.map((a) => [a.key, a.label])).toEqual([
      ['raise:11bb', 'Raise 11bb'],
      ['call', 'Call'],
    ]);
  });

  it('warns about bad hands, undeclared actions and frequencies above 100%', () => {
    const { chart, warnings } = normalizeChart({
      ...base,
      rangeText: { 'raise:11bb': 'AA, XYZ', call: 'AA', allin: 'KK' },
      cells: { AKx: { call: 1 } },
    });
    expect(warnings.join('\n')).toMatch(/XYZ/);
    expect(warnings.join('\n')).toMatch(/unknown hand class "AKx"/);
    expect(warnings.join('\n')).toMatch(/scaled down for: AA/);
    expect(warnings.join('\n')).toMatch(/not declared.*allin/);
    expect(chart.cells.AA).toEqual({ 'raise:11bb': 0.5, call: 0.5 });
    expect(chart.actions.map((a) => a.key)).toContain('allin');
  });

  it('rejects invalid structure via the schema', () => {
    expect(() => normalizeChart({ ...base, actions: [{ key: 'shove' }] })).toThrow();
    expect(() => normalizeChart({ ...base, context: { heroPosition: 'MP' as never } })).toThrow();
  });
});

describe('chart editing and stats', () => {
  const { chart } = normalizeChart({ ...base, rangeText: { 'raise:11bb': 'AA', call: 'KK, AKs' } });

  it('paints a class while keeping the total at or below 100%', () => {
    let c = paintClass(chart, 'KK', 'raise:11bb', 0.5);
    expect(c.cells.KK).toEqual({ call: 0.5, 'raise:11bb': 0.5 });
    c = paintClass(c, 'KK', 'raise:11bb', 0.75);
    expect(c.cells.KK).toEqual({ call: 0.25, 'raise:11bb': 0.75 });
    c = paintClass(c, 'KK', 'fold', 1);
    expect(c.cells.KK).toBeUndefined();
    expect(chart.cells.KK).toEqual({ call: 1 }); // immutable
  });

  it('edits an action via range text without exceeding 100%', () => {
    const { chart: c, errors } = setActionRangeText(chart, 'raise:11bb', 'AA, KK, QQ:0.5');
    expect(errors).toEqual([]);
    expect(c.cells.KK).toEqual({ call: 1 }); // no room left for raise
    expect(c.cells.QQ).toEqual({ 'raise:11bb': 0.5 });
    expect(actionRangeText(c, 'raise:11bb')).toBe('AA, QQ:0.5');
  });

  it('reports combos and percentages per action including fold', () => {
    const stats = chartStats(chart);
    expect(stats.map((s) => [s.key, s.combos])).toEqual([
      ['raise:11bb', 6],
      ['call', 10],
      ['fold', 1326 - 16],
    ]);
  });

  it('derives the scenario from the preflop line', () => {
    expect(chartScenario({ preflopLine: [] })).toBe('RFI');
    expect(chartScenario({ preflopLine: ['UTG:limp'] })).toBe('vs-limp');
    expect(chartScenario({ preflopLine: ['CO:raise'] })).toBe('vs-RFI');
    expect(chartScenario({ preflopLine: ['CO:raise', 'BTN:raise'] })).toBe('vs-3bet');
    expect(chartScenario({ preflopLine: ['CO:raise', 'BTN:raise', 'CO:allin'] })).toBe('vs-4bet+');
  });

  it('round-trips through the import format', () => {
    const { chart: c } = normalizeChart({
      ...base,
      rangeText: { 'raise:11bb': 'QQ+, AKs:0.6, AhKh', call: 'JJ-22, AQs-A2s, KTo+:0.33' },
    });
    const { chart: again, warnings } = normalizeChart(chartToInput(c), { now: c.updatedAt });
    expect(warnings).toEqual([]);
    for (const h of HAND_CLASSES) {
      for (const combo of h.combos) {
        const a = comboStrategy(c, combo);
        const b = comboStrategy(again, combo);
        expect(Object.keys(b).sort(), h.name).toEqual(Object.keys(a).sort());
        for (const k of Object.keys(a)) expect(b[k]).toBeCloseTo(a[k]!, 3);
      }
    }
  });
});

describe('study JSON import', () => {
  it('imports the documented example without warnings', () => {
    const r = importStudyJson(readFileSync(join(DOCS, 'chart-library.example.json'), 'utf8'));
    expect(r.errors).toEqual([]);
    expect(r.warnings).toEqual([]);
    expect(r.libraryName).toBe('Sample 6-max charts');
    expect(r.charts.map((c) => c.id)).toEqual([
      'sample-6-max-charts:cash-6max-100bb-co-rfi',
      'sample-6-max-charts:cash-6max-100bb-bb-vs-btn',
      'sample-6-max-charts:mtt-10bb-sb-push',
    ]);
    expect(r.charts[0]!.cells.A9o).toEqual({ 'raise:2.3bb': 0.5 });
  });

  it('reports structural errors with paths', () => {
    const r = importStudyJson(JSON.stringify({ kind: 'chart-library', name: 'x', charts: [{ name: 'a' }] }));
    expect(r.charts).toEqual([]);
    expect(r.errors.some((e) => e.startsWith('charts.0.context'))).toBe(true);
    expect(importStudyJson('{"kind":"quiz"}').errors[0]).toMatch(/Unsupported kind/);
    expect(importStudyJson('nope').errors[0]).toMatch(/Invalid JSON/);
  });

  it('keeps the shipped JSON Schema in sync (run `npm run gen:schemas`)', () => {
    const shipped = JSON.parse(readFileSync(join(DOCS, 'chart-library.schema.json'), 'utf8'));
    expect(shipped).toEqual(JSON.parse(JSON.stringify(chartLibraryJsonSchema())));
  });
});

describe('compareCharts', () => {
  it('compares by action group, whatever the sizes are called', () => {
    const a = normalizeChart({ ...base, rangeText: { 'raise:11bb': 'AA, KK', call: 'QQ' } }).chart;
    const b = normalizeChart({ ...base, actions: [{ key: 'allin' }, { key: 'call' }], rangeText: { allin: 'AA', call: 'KK, QQ:0.5' } }).chart;
    expect(groupStrategy({ 'raise:3x': 0.25, limp: 0.5 })).toEqual({ fold: 0.25, call: 0.5, raise: 0.25 });
    const cmp = compareCharts(a, b);
    expect(cmp.classes[cls('AA')]).toEqual({ a: { fold: 0, call: 0, raise: 1 }, b: { fold: 0, call: 0, raise: 1 } });
    expect(cmp.classes[cls('KK')]!.b).toEqual({ fold: 0, call: 1, raise: 0 });
    expect(cmp.combos.a).toEqual({ fold: 1326 - 18, call: 6, raise: 12 });
    expect(cmp.combos.b).toEqual({ fold: 1326 - 15, call: 9, raise: 6 });
    // KK (6 combos) and half of QQ (3 combos) are played differently.
    expect(cmp.agreement).toBeCloseTo((1326 - 9) / 1326, 10);
  });
});
