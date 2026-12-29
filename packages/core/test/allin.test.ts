import { describe, expect, it } from 'vitest';
import { importPhhText, parsePayouts, reviewAllIns } from '../src';

const hand = (actions: string[], extra = '') =>
  importPhhText(
    `
variant = "NT"
antes = [0, 0, 0]
blinds_or_straddles = [50, 100, 0]
min_bet = 100
starting_stacks = [1000, 1000, 1000]
actions = [${actions.map((a) => JSON.stringify(a)).join(', ')}]
players = ["Sb", "Bb", "Btn"]
${extra}
`,
    { importedAt: '2026-01-01T00:00:00.000Z' },
  ).hands[0]!;

const RUNOUT = ['d db 3s4s9d', 'd db Th', 'd db Jc'];

describe('all-in review', () => {
  it('checks a SB shove against Nash and a BB call against the pot odds', () => {
    const h = hand(['d dh p1 AsAh', 'd dh p2 7c2d', 'd dh p3 KcKd', 'p3 f', 'p1 cbr 1000', 'p2 cc', ...RUNOUT, 'p1 sm AsAh', 'p2 sm 7c2d']);
    const [shove, call, ...rest] = reviewAllIns(h);
    expect(rest).toEqual([]);

    expect(shove).toMatchObject({ player: 'Sb', kind: 'shove', effStackBB: 10, verdict: 'good', opponents: ['Bb'] });
    expect(shove!.nash).toMatchObject({ role: 'push', stackBB: 10, frequency: 1 });
    expect(shove!.equity).toBeGreaterThan(0.85);

    expect(call).toMatchObject({ player: 'Bb', kind: 'call', toCall: 900, pot: 1100, verdict: 'mistake', hindsight: 'wrong' });
    expect(call!.requiredEquity).toBeCloseTo(0.45, 6);
    expect(call!.equity).toBeLessThan(0.15);
    expect(call!.callEv).toBeLessThan(0);
    expect(call!.nash).toMatchObject({ role: 'call', frequency: 0 });
    expect(call!.bubbleFactor).toBeUndefined();
  });

  it('flags folding a hand Nash calls with, which also had the odds against the actual hand', () => {
    const h = hand(['d dh p1 7c2d', 'd dh p2 AsAh', 'd dh p3 5c5d', 'p3 f', 'p1 cbr 1000', 'p2 f']);
    const fold = reviewAllIns(h).find((s) => s.kind === 'fold')!;
    expect(fold).toMatchObject({ player: 'Bb', opponents: ['Sb'], verdict: 'mistake', hindsight: 'wrong' });
    expect(fold.nash).toMatchObject({ role: 'call', frequency: 1 });
    expect(fold.equity).toBeGreaterThan(0.85);
  });

  it('keeps the hindsight result separate from the verdict outside Nash spots', () => {
    // Button shoves 3-handed: no heads-up Nash reference, so only the hindsight result is set.
    const h = hand(['d dh p1 KsQs', 'd dh p2 9c9d', 'd dh p3 AhKh', 'p3 cbr 1000', 'p1 f', 'p2 f']);
    const folds = reviewAllIns(h).filter((s) => s.kind === 'fold');
    expect(folds.map((s) => [s.player, s.hindsight, s.verdict])).toEqual([
      ['Sb', 'right', undefined],
      ['Bb', 'wrong', undefined],
    ]);
  });

  it('raises the equity needed under ICM when payouts are known', () => {
    const h = hand(
      ['d dh p1 AsAh', 'd dh p2 7c2d', 'd dh p3 KcKd', 'p3 f', 'p1 cbr 1000', 'p2 cc', ...RUNOUT, 'p1 sm AsAh', 'p2 sm 7c2d'],
      'event = "Test WSOP Event #1"',
    );
    const call = reviewAllIns(h, { payouts: [50, 30, 20], stacks: { Sb: 1000, Bb: 1000, Btn: 1000 } }).find((s) => s.kind === 'call')!;
    expect(call.bubbleFactor).toBeGreaterThan(1);
    expect(call.icmRequiredEquity).toBeGreaterThan(call.requiredEquity!);
  });

  it('parses payout lists', () => {
    expect(parsePayouts('1.2M 800k $500')).toEqual([1_200_000, 800_000, 500]);
    expect(parsePayouts('50,30,20')).toEqual([50, 30, 20]);
    expect(parsePayouts('1,000,000; 600,000')).toEqual([1_000_000, 600_000]);
  });
});
