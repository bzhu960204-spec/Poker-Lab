import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type ChartInput,
  type Hand,
  type RangeChart,
  analyzeHand,
  createChartMatcher,
  heroPreflopSpots,
  importHandHistoryText,
  normalizeChart,
  normalizeChartLine,
  summarizeDeviations,
} from '../src';

const FIX = join(__dirname, 'fixtures', 'hh');
const load = (text: string) => importHandHistoryText(text).hands as Hand[];
// A: hero CO opens to 3bb with AhKd, BTN calls, BB 3-bets, hero calls. B: hero HJ opens 2.5bb with 99. C: walk.
const [handA, handB, walk] = load(readFileSync(join(FIX, 'pokerstars', 'cash-6max.txt'), 'utf8')) as [Hand, Hand, Hand];

const HU_SHOVE = `PokerStars Hand #250000000099: Hold'em No Limit ($0.05/$0.10 USD) - 2024/03/15 21:10:05 CET [2024/03/15 16:10:05 ET]
Table 'Heads Up' 2-max Seat #1 is the button
Seat 1: Hero ($1 in chips)
Seat 2: Villain ($5 in chips)
Hero: posts small blind $0.05
Villain: posts big blind $0.10
*** HOLE CARDS ***
Dealt to Hero [As 5d]
Hero: raises $0.90 to $1 and is all-in
Villain: folds
Uncalled bet ($0.90) returned to Hero
Hero collected $0.20 from pot
*** SUMMARY ***
Total pot $0.20 | Rake $0
Seat 1: Hero (button) (small blind) collected ($0.20)
Seat 2: Villain (big blind) folded before Flop
`;

let n = 0;
const chart = (context: Partial<ChartInput['context']>, rangeText: Record<string, string>): RangeChart =>
  normalizeChart({
    id: `c${++n}`,
    name: `chart ${n}`,
    context: { heroPosition: 'CO', ...context },
    actions: Object.keys(rangeText).map((key) => ({ key })),
    rangeText,
  }).chart;

const analyze = (hand: Hand, charts: RangeChart[]) => analyzeHand(hand, createChartMatcher(charts));

describe('heroPreflopSpots', () => {
  it('normalizes every hero preflop decision', () => {
    const [open, vs3bet] = heroPreflopSpots(handA);
    expect(open).toMatchObject({
      heroPosition: 'CO',
      line: [],
      scenario: 'RFI',
      effectiveStackBB: 100,
      toCallBB: 1,
      action: { base: 'raise', raiseToBB: 3, multiple: 3 },
    });
    expect(vs3bet).toMatchObject({
      line: ['CO:raise', 'BTN:call', 'BB:raise'],
      scenario: 'vs-3bet',
      toCallBB: 9,
      action: { base: 'call' },
    });
    expect(heroPreflopSpots(handB)[0]).toMatchObject({ heroPosition: 'HJ', action: { raiseToBB: 2.5 } });
    expect(heroPreflopSpots(walk)).toEqual([]);
  });

  it('reports the heads-up button as SB', () => {
    const [spot] = heroPreflopSpots(load(HU_SHOVE)[0]!);
    expect(spot).toMatchObject({ headsUp: true, heroPosition: 'SB', effectiveStackBB: 10, action: { base: 'allin' } });
  });

  it('treats chart calls before any raise as limps', () => {
    expect(normalizeChartLine(['UTG:call', 'CO:raise:3bb', 'UTG:limp'])).toEqual(['UTG:limp', 'CO:raise', 'UTG:call']);
  });
});

describe('analyzeHand', () => {
  const grade = (rangeText: Record<string, string>) => analyze(handA, [chart({}, rangeText)]).decisions[0]!;

  it('grades by the chart frequency of the action taken', () => {
    expect(grade({ 'raise:3bb': 'AKo' }).severity).toBe('ok');
    expect(grade({ raise: 'AKo' }).severity).toBe('ok');
    expect(grade({ 'raise:3x': 'AKo' }).severity).toBe('ok');
    expect(grade({ 'raise:2.5bb': 'AKo' })).toMatchObject({ severity: 'sizing', frequency: 1, expectedKeys: ['raise:2.5bb'] });
    expect(grade({ 'raise:3bb': 'AKo:0.1' })).toMatchObject({ severity: 'inaccuracy', frequency: 0.1 });
    expect(grade({ 'raise:3bb': 'AQo' })).toMatchObject({ severity: 'error', frequency: 0 });
  });

  it('honours a custom inaccuracy threshold', () => {
    const c = chart({}, { 'raise:3bb': 'AKo:0.1' });
    expect(analyzeHand(handA, createChartMatcher([c]), { inaccuracyThreshold: 0.05 }).worst).toBe('ok');
  });

  it('requires the same position and line, and reports the worst decision', () => {
    const rfi = chart({}, { 'raise:3bb': 'AKo' });
    const vs3bet = chart({ preflopLine: ['CO:raise:3bb', 'BTN:call', 'BB:raise:12bb'] }, { 'raise:25bb': 'AKo' });
    const wrongLine = chart({ preflopLine: ['CO:raise', 'BB:raise'] }, { call: 'AKo' });
    const a = analyze(handA, [rfi, vs3bet, wrongLine]);
    expect(a.decisions.map((d) => [d.chart?.id, d.severity])).toEqual([
      [rfi.id, 'ok'],
      [vs3bet.id, 'error'], // the chart only 4-bets AKo
    ]);
    expect(a.worst).toBe('error');
    expect(analyze(handA, [chart({ heroPosition: 'BTN' }, { raise: 'AKo' })])).toEqual({
      decisions: expect.any(Array),
    });
  });

  it('prefers the same game type and the closest stack, within 1.5x', () => {
    const mtt100 = chart({ gameType: 'mtt' }, { raise: 'AKo' });
    const cash40 = chart({ effectiveStackBB: 40 }, { raise: 'AKo' });
    const cash80 = chart({ effectiveStackBB: 80 }, { raise: 'AKo' });
    const cashRange = chart({ effectiveStackBB: [90, 150] }, { raise: 'AKo' });
    const pick = (charts: RangeChart[]) => analyze(handA, charts).decisions[0]!.chart?.id;
    expect(pick([mtt100, cash80])).toBe(cash80.id);
    expect(pick([cash80, cashRange])).toBe(cashRange.id);
    expect(pick([mtt100])).toBe(mtt100.id);
    expect(pick([cash40])).toBeUndefined();
  });

  it('matches heads-up charts only to heads-up hands', () => {
    const hu = load(HU_SHOVE)[0]!;
    const huPush = chart({ gameType: 'mtt', tableSize: 2, effectiveStackBB: 10, heroPosition: 'SB' }, { allin: 'A2+' });
    const ringSb = chart({ heroPosition: 'SB', effectiveStackBB: 10 }, { allin: 'A2+' });
    expect(analyze(hu, [ringSb]).worst).toBeUndefined();
    expect(analyze(hu, [huPush, ringSb]).decisions[0]).toMatchObject({ chart: { id: huPush.id }, severity: 'ok' });
    expect(analyze(hu, [chart({ tableSize: 2, effectiveStackBB: 10, heroPosition: 'SB' }, { 'raise:2bb': 'A2+' })]).worst).toBe('sizing');
  });

  it('summarizes decisions by severity, scenario and position', () => {
    const charts = [chart({}, { 'raise:2.5bb': 'AKo' }), chart({ heroPosition: 'HJ' }, { raise: '22+' })];
    const s = summarizeDeviations([handA, handB, walk].map((h) => analyze(h, charts)));
    expect(s).toMatchObject({ decisions: 3, graded: 2, counts: { ok: 1, sizing: 1, inaccuracy: 0, error: 0 } });
    expect(s.byScenario['vs-3bet']).toMatchObject({ decisions: 1, graded: 0 });
    expect(s.byPosition.HJ).toMatchObject({ graded: 1, counts: { ok: 1 } });
  });
});
