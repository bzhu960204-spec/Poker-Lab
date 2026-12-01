import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Hand, buildReplay, importHandHistoryText, money, streetStartIndices } from '../src';

const FIX = join(__dirname, 'fixtures', 'hh');
const load = (rel: string) =>
  importHandHistoryText(readFileSync(join(FIX, rel), 'utf8')).hands as Hand[];

describe('buildReplay', () => {
  it('tracks stacks, bets and pot through a 3-bet pot to showdown', () => {
    const [a] = load('pokerstars/cash-6max.txt');
    const steps = buildReplay(a!.ohh);
    const hero = (i: number) => steps[i]!.seats.find((s) => s.isHero)!;

    expect(steps[0]).toMatchObject({ street: 'Start', totalPot: 0, description: 'Hand start' });
    expect(hero(0).cards).toEqual(['Ah', 'Kd']);
    // Opponent cards are hidden until shown, but known for "reveal all".
    const p6 = (i: number) => steps[i]!.seats.find((s) => s.playerId === 6)!;
    expect(p6(0).cards).toBeUndefined();
    expect(p6(0).knownCards).toEqual(['Qs', 'Qd']);

    const threeBet = steps.find((s) => s.actorId === 6 && s.actionType === 'Raise')!;
    expect(threeBet.description).toBe('Player6 raises to 1.2');
    expect(p6(threeBet.index)).toMatchObject({ committed: 1.2, stack: 9.3 });
    // Decision before hero faces the 3-bet: call 0.90 into 1.85 (0.30 + 0.30 + 0.05 + 1.20).
    expect(steps[threeBet.index]!.next).toMatchObject({ playerId: 2, toCall: 0.9, pot: 1.85 });
    expect(steps[threeBet.index]!.next!.potOdds).toBeCloseTo(0.9 / 2.75, 6);

    const idx = streetStartIndices(steps);
    expect(steps[idx.Flop!]).toMatchObject({ board: ['7c', '8d', '2h'], pot: 2.75, totalPot: 2.75 });
    expect(steps[idx.River!]!.board).toHaveLength(5);
    expect(p6(idx.End!).cards).toEqual(['Qs', 'Qd']);

    const end = steps.at(-1)!;
    expect(end.street).toBe('End');
    expect(end.seats.find((s) => s.isHero)).toMatchObject({ stack: 19.7, won: 19.7 });
    expect(end.seats.every((s) => s.committed === 0)).toBe(true);
  });

  it('returns uncalled bets to the stack', () => {
    const [, b] = load('pokerstars/cash-6max.txt');
    const steps = buildReplay(b!.ohh);
    const ret = steps.find((s) => s.actionType === 'Return')!;
    expect(ret.description).toBe('Uncalled 0.7 returned to Villain1');
    expect(ret.seats.find((s) => s.playerId === 1)).toMatchObject({ committed: 0.3 });
  });

  it('exposes all boards on the final step for run-it-twice', () => {
    const [rit] = load('ggpoker/cash-6max.txt');
    const steps = buildReplay(rit!.ohh, { boards: rit!.ext.boards });
    expect(steps.at(-1)!.boards).toHaveLength(2);
  });

  const files = ['pokerstars', 'ggpoker'].flatMap((d) => readdirSync(join(FIX, d)).map((f) => `${d}/${f}`));
  it.each(files)('%s: final stacks = start + net and chips are conserved', (file) => {
    for (const h of load(file)) {
      const steps = buildReplay(h.ohh);
      const end = steps.at(-1)!;
      for (const s of steps) {
        const onTable = s.seats.reduce((t, x) => t + x.stack, 0) + s.totalPot;
        if (s.street !== 'End') expect(money(onTable), `${h.id} step ${s.index}`).toBeCloseTo(sumStacks(h), 6);
        for (const seat of s.seats) expect(seat.stack, `${h.id} ${seat.name}`).toBeGreaterThanOrEqual(-1e-9);
      }
      const rake = h.ohh.pots.reduce((t, p) => t + (p.rake ?? 0) + (p.jackpot ?? 0), 0);
      expect(money(end.seats.reduce((t, x) => t + x.stack, 0) + rake)).toBeCloseTo(sumStacks(h), 6);
      const hero = end.seats.find((x) => x.isHero);
      const heroStart = h.ohh.players.find((p) => p.id === h.ohh.hero_player_id)!.starting_stack;
      if (hero) expect(money(hero.stack - heroStart)).toBeCloseTo(h.ext.heroNet!, 6);
    }
  });
});

const sumStacks = (h: Hand) => h.ohh.players.reduce((t, p) => t + p.starting_stack, 0);
