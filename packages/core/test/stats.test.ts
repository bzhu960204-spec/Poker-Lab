import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type Hand,
  aggressionFactor,
  asPlayer,
  bb100,
  buildStatsReport,
  handFacts,
  heroAllInEvNet,
  importHandHistoryText,
} from '../src';

const FIX = join(__dirname, 'fixtures', 'hh');
const load = (rel: string) => importHandHistoryText(readFileSync(join(FIX, rel), 'utf8')).hands as Hand[];
const [handA, handB, walk] = load('pokerstars/cash-6max.txt') as [Hand, Hand, Hand];
const heroFacts = (h: Hand) => handFacts(h).find((f) => f.isHero)!;
const by = (h: Hand, name: string) => handFacts(h).find((f) => f.name === name)!;

describe('handFacts', () => {
  it('tracks preflop opportunities and actions (open, face 3-bet, call)', () => {
    const s = heroFacts(handA).stats;
    expect(s.vpip).toEqual({ n: 1, d: 1 });
    expect(s.pfr).toEqual({ n: 1, d: 1 });
    expect(s.rfi).toEqual({ n: 1, d: 1 });
    expect(s.ats).toEqual({ n: 1, d: 1 }); // CO open
    expect(s.foldTo3Bet).toEqual({ n: 0, d: 1 }); // called the 3-bet
    expect(s.fourBet).toEqual({ n: 0, d: 1 });
    expect(s.threeBet).toEqual({ n: 0, d: 0 });
    expect(s.foldToCbet).toEqual({ n: 0, d: 1 }); // raised the c-bet
    expect(s.wtsd).toEqual({ n: 1, d: 1 });
    expect(s.wsd).toEqual({ n: 1, d: 1 });

    const bb = by(handA, 'Player6').stats;
    expect(bb.threeBet).toEqual({ n: 1, d: 1 });
    expect(bb.cbet).toEqual({ n: 1, d: 1 });
    expect(bb.rfi.d).toBe(0);

    const utg = by(handA, 'Villain1').stats;
    expect(utg.rfi).toEqual({ n: 0, d: 1 });
    expect(utg.vpip).toEqual({ n: 0, d: 1 });
  });

  it('tracks c-bets and folds to raises', () => {
    const s = heroFacts(handB).stats;
    expect(s.cbet).toEqual({ n: 1, d: 1 });
    expect(s.wtsd).toEqual({ n: 0, d: 1 });
    expect(s.wwsf).toEqual({ n: 0, d: 1 });
    expect(heroFacts(handB).postflop).toEqual({ betsRaises: 1, calls: 0, folds: 1 });
    expect(by(handB, 'Villain1').stats.threeBet).toEqual({ n: 0, d: 1 }); // BB flatted the open
  });

  it('excludes walks from VPIP/PFR opportunities', () => {
    const s = heroFacts(walk).stats;
    expect(s.vpip.d).toBe(0);
    expect(s.pfr.d).toBe(0);
    expect(heroFacts(walk).netBB).toBe(0.5);
  });
});

describe('all-in EV', () => {
  it('replaces the result of a heads-up all-in by its equity share', () => {
    // Turn all-in, AhKd vs QsQd on 7c8d2hKh: 42/44 equity of a 19.70 net pot, hero put in 10.
    expect(heroAllInEvNet(handA)).toBeCloseTo((42 / 44) * 19.7 - 10, 5);
    expect(heroAllInEvNet(handB)).toBeUndefined();
    const [multiway] = load('pokerstars/mtt.txt');
    expect(heroAllInEvNet(multiway!)).toBeUndefined(); // 3-way
  });
});

describe('buildStatsReport', () => {
  const hands = [...load('pokerstars/cash-6max.txt'), ...load('ggpoker/cash-6max.txt')];
  const report = buildStatsReport(hands, { allInEv: true });

  it('aggregates hero stats, positions and results', () => {
    expect(report.hero.hands).toBe(5);
    expect(report.hero.stats.vpip).toEqual({ n: 4, d: 4 });
    expect(report.hero.stats.rfi).toEqual({ n: 3, d: 4 }); // the GG limp is a first-in opportunity, not a raise
    expect(report.hero.netBB).toBeCloseTo(97 - 5.5 + 0.5 - 2.76 + 8.16, 6);
    expect(report.hero.evNetBB).toBeCloseTo(report.hero.netBB - 97 + ((42 / 44) * 19.7 - 10) / 0.1, 4);
    expect(bb100(report.hero)).toBeCloseTo((report.hero.netBB / 5) * 100, 6);
    expect(Object.keys(report.byPosition).sort()).toEqual(['BB', 'BTN', 'CO', 'HJ']);
    expect(report.byPosition.CO!.hands).toBe(2);
    expect(report.graph).toHaveLength(5);
    expect(report.graph.at(-1)!.netBB).toBeCloseTo(report.hero.netBB, 6);
    expect(aggressionFactor(report.hero)).toBeUndefined(); // hero never called postflop
  });

  it('aggregates opponents by site and name', () => {
    const v1 = report.players.find((p) => p.key === 'PokerStars:Villain1')!;
    expect(v1.summary.hands).toBe(3);
    expect(report.players.some((p) => p.key === 'GGPoker:9e1c5d77')).toBe(true);
  });
});

describe('asPlayer', () => {
  it('makes another player the hero, with cards known from the showdown', () => {
    const p6 = asPlayer(handA, 'Player6')!;
    const facts = by(handA, 'Player6');
    expect(p6.ext).toMatchObject({ heroPosition: 'BB', heroCards: ['Qs', 'Qd'], heroNetBB: facts.netBB, preflopScenario: 'vs-RFI' });
    expect(heroFacts(p6).stats).toEqual(facts.stats);
    expect(asPlayer(handA, 'Hero')).toBe(handA);
    expect(asPlayer(handA, 'Nobody')).toBeUndefined();
    // Cards never shown stay unknown instead of leaking the real hero's cards.
    expect(asPlayer(handB, 'Player6')!.ext.heroCards).toBeUndefined();
  });
});
