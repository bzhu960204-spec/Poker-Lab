import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type Hand,
  computeLedger,
  detectFormat,
  exportOhh,
  importHandHistoryText,
  narrateHand,
  validateHand,
} from '../src';

const FIX = join(__dirname, 'fixtures', 'hh');
const load = (rel: string) => readFileSync(join(FIX, rel), 'utf8');
const importFile = (rel: string) => {
  const r = importHandHistoryText(load(rel), { importedAt: '2026-01-01T00:00:00Z' });
  expect(r.failures).toEqual([]);
  return r;
};
const actions = (h: Hand) => h.ohh.rounds.flatMap((r) => r.actions);

describe('format detection', () => {
  it('detects each supported format', () => {
    expect(detectFormat(load('pokerstars/cash-6max.txt'))).toBe('pokerstars');
    expect(detectFormat(load('ggpoker/mtt.txt'))).toBe('ggpoker');
    expect(detectFormat('{"ohh": {}}')).toBe('ohh');
    expect(detectFormat('{"kind": "chart-library"}')).toBe('study-json');
    expect(detectFormat('hello')).toBe('unknown');
  });
});

describe('PokerStars cash', () => {
  const { hands, format } = importFile('pokerstars/cash-6max.txt');
  const [a, b, walk] = hands as [Hand, Hand, Hand];

  it('parses header, table and players', () => {
    expect(format).toBe('pokerstars');
    expect(hands).toHaveLength(3);
    expect(a.id).toBe('PokerStars:250000000001');
    expect(a.ohh.start_date_utc).toBe('2024-03-15T20:10:05Z'); // 16:10 EDT
    expect(a.ohh).toMatchObject({
      table_name: 'Aludra III',
      table_size: 6,
      dealer_seat: 4,
      small_blind_amount: 0.05,
      big_blind_amount: 0.1,
      currency: 'USD',
      tournament: false,
      hero_player_id: 2,
    });
    expect(a.ohh.players.find((p) => p.name === 'SitOutGuy')?.is_sitting_out).toBe(true);
  });

  it('converts "raises X to Y" into the chips added by the action (OHH semantics)', () => {
    const raises = actions(a).filter((x) => x.action === 'Raise');
    expect(raises.map((r) => [r.player_id, r.amount])).toEqual([
      [2, 0.3], // Hero opens to 0.30
      [6, 1.1], // BB 3-bets to 1.20 having posted 0.10
      [2, 4.5], // flop raise to 4.50
    ]);
    expect(actions(a).find((x) => x.action === 'Bet' && x.player_id === 2)).toMatchObject({ amount: 4.3, is_allin: true });
  });

  it('builds rounds, showdown and pots', () => {
    expect(a.ohh.rounds.map((r) => [r.street, r.cards ?? []])).toEqual([
      ['Preflop', []],
      ['Flop', ['7c', '8d', '2h']],
      ['Turn', ['Kh']],
      ['River', ['3s']],
      ['Showdown', []],
    ]);
    expect(a.ohh.rounds.at(-1)!.actions.map((x) => x.cards)).toEqual([['Qs', 'Qd'], ['Ah', 'Kd']]);
    expect(a.ohh.pots).toEqual([
      { number: 0, amount: 20.35, rake: 0.65, player_wins: [{ player_id: 2, win_amount: 19.7 }] },
    ]);
  });

  it('derives hero fields', () => {
    expect(a.ext).toMatchObject({
      heroPosition: 'CO',
      heroCards: ['Ah', 'Kd'],
      heroNet: 9.7,
      heroNetBB: 97,
      preflopScenario: 'RFI',
      potType: '3bet',
      sawFlop: true,
      wentToShowdown: true,
      playersDealt: 5,
    });
    expect(b.ext).toMatchObject({ heroPosition: 'HJ', heroNet: -0.55, sawFlop: true, wentToShowdown: false });
    expect(walk.ext).toMatchObject({ heroPosition: 'BB', heroNet: 0.05, preflopScenario: 'walk', potType: 'walk' });
  });

  it('computes uncalled-bet returns matching the text', () => {
    expect(computeLedger(b.ohh).returned.get(1)).toBe(0.7);
    expect(b.ext.warnings).toBeUndefined();
  });
});

describe('PokerStars tournament', () => {
  const { hands } = importFile('pokerstars/mtt.txt');
  const [allin, second] = hands as [Hand, Hand];

  it('parses tournament info, antes and side pots', () => {
    expect(allin.ohh.tournament).toBe(true);
    expect(allin.ohh.tournament_info).toMatchObject({
      tournament_number: '3600000001',
      buyin_amount: 10,
      fee_amount: 1,
      currency: 'USD',
    });
    expect(allin.ohh.ante_amount).toBe(30);
    expect(allin.ohh.start_date_utc).toBe('2024-03-16T00:05:00Z');
    expect(allin.ohh.pots.map((p) => [p.number, p.amount, p.player_wins])).toEqual([
      [0, 4830, [{ player_id: 5, win_amount: 4830 }]],
      [1, 4000, [{ player_id: 5, win_amount: 4000 }]],
    ]);
    expect(allin.ext).toMatchObject({
      heroPosition: 'BTN',
      heroNet: -3500,
      preflopScenario: 'vs-RFI',
      effectiveStackBB: 30,
    });
    expect(second.ext).toMatchObject({ heroPosition: 'BB', heroNet: 1260 });
  });
});

describe('GGPoker', () => {
  it('parses cash hands with anonymized names and run-it-twice', () => {
    const { hands, format } = importFile('ggpoker/cash-6max.txt');
    const [rit, limp] = hands as [Hand, Hand];
    expect(format).toBe('ggpoker');
    expect(rit.id).toBe('GGPoker:RC1000000001');
    expect(rit.ohh.hero_player_id).toBe(2);
    expect(rit.ext.runItTwice).toBe(true);
    expect(rit.ext.boards).toEqual([
      ['2c', '7s', 'Jc', '3d', '8h'],
      ['Kd', '5h', '6s', '9c', '4d'],
    ]);
    expect(rit.ohh.pots[0]).toMatchObject({ amount: 100.25, rake: 3 });
    expect(rit.ext).toMatchObject({ heroPosition: 'BTN', heroNet: -1.38, potType: '4bet+' });
    // Shown cards are moved to the Showdown round.
    expect(rit.ohh.rounds.at(-1)!.street).toBe('Showdown');
    expect(rit.ohh.rounds.at(-1)!.actions).toHaveLength(2);
    expect(limp.ext).toMatchObject({ heroPosition: 'CO', heroNet: 4.08, preflopScenario: 'RFI', potType: 'SRP' });
  });

  it('parses tournaments with thousands separators and big-blind ante', () => {
    const { hands } = importFile('ggpoker/mtt.txt');
    const h = hands[0]!;
    expect(h.ohh).toMatchObject({ tournament: true, small_blind_amount: 600, big_blind_amount: 1200, ante_amount: 1200 });
    expect(h.ohh.tournament_info).toMatchObject({ name: 'Daily Special', buyin_amount: 10.8 });
    expect(h.ext).toMatchObject({ heroPosition: 'CO', heroNet: 6000, heroNetBB: 5 });
  });
});

describe('all fixtures', () => {
  const files = ['pokerstars', 'ggpoker'].flatMap((dir) => readdirSync(join(FIX, dir)).map((f) => `${dir}/${f}`));
  // Real, private samples can be dropped in fixtures/hh/real (git-ignored).
  if (existsSync(join(FIX, 'real'))) files.push(...readdirSync(join(FIX, 'real')).map((f) => `real/${f}`));

  it.each(files)('%s: money adds up and no warnings', (file) => {
    for (const h of importFile(file).hands) {
      expect(validateHand(h.ohh), h.id).toEqual([]);
      expect(h.ext.warnings, h.id).toBeUndefined();
    }
  });
});

describe('narrateHand', () => {
  it('reports raise-to totals, running pot and uncalled returns', () => {
    const [a, b] = importFile('pokerstars/cash-6max.txt').hands as [Hand, Hand];
    const rounds = narrateHand(a.ohh);
    const bbRaise = rounds[0]!.actions.find((x) => x.action.player_id === 6 && x.action.action === 'Raise')!;
    expect(bbRaise).toMatchObject({ verb: 'raises to', amount: 1.1, toAmount: 1.2 });
    expect(rounds.map((r) => r.potStart)).toEqual([0, 2.75, 11.75, 20.35, 20.35]);

    const rb = narrateHand(b.ohh);
    expect(rb[1]!.returned).toEqual({ playerName: 'Villain1', amount: 0.7 });
  });
});

describe('OHH round trip', () => {
  it('re-imports exported hands identically', () => {
    const original = importFile('pokerstars/mtt.txt').hands;
    const text = exportOhh(original);
    expect(detectFormat(text)).toBe('ohh');
    const again = importHandHistoryText(text);
    expect(again.failures).toEqual([]);
    expect(again.hands.map((h) => h.ohh)).toEqual(original.map((h) => h.ohh));
    expect(again.hands[0]!.ext.heroNet).toBe(original[0]!.ext.heroNet);
  });

  it('reports schema errors per hand', () => {
    const r = importHandHistoryText('{"ohh": {"spec_version": "1.4.9"}}\n\n{"ohh": {"site_name": 1}}');
    expect(r.hands).toHaveLength(0);
    expect(r.failures).toHaveLength(2);
  });
});
