import { parseCards } from '../cards/card';
import { calcEquity } from '../equity/equity';
import { parseRange } from '../range/range';
import { computeLedger, computePositions, dealtPlayers, money } from '../hh/derive';
import type { Hand, OhhAction, Position } from '../hh/types';

/**
 * HUD statistics. Definitions follow the design doc (§8), modelled on PokerTracker / HM:
 * every stat is `taken / opportunities`, both tracked per player per hand.
 */

export const STAT_KEYS = [
  'vpip',
  'pfr',
  'rfi',
  'ats',
  'threeBet',
  'foldTo3Bet',
  'fourBet',
  'foldTo4Bet',
  'cbet',
  'foldToCbet',
  'wtsd',
  'wsd',
  'wwsf',
] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export const STAT_LABELS: Record<StatKey, string> = {
  vpip: 'VPIP',
  pfr: 'PFR',
  rfi: 'RFI',
  ats: 'ATS',
  threeBet: '3Bet',
  foldTo3Bet: 'Fold to 3Bet',
  fourBet: '4Bet',
  foldTo4Bet: 'Fold to 4Bet',
  cbet: 'Flop C-bet',
  foldToCbet: 'Fold to C-bet',
  wtsd: 'WTSD',
  wsd: 'W$SD',
  wwsf: 'WWSF',
};

/** n = times taken, d = opportunities. */
export interface Ratio {
  n: number;
  d: number;
}

/** Facts about one player in one hand. */
export interface PlayerHandFacts {
  playerId: number;
  name: string;
  position?: Position;
  isHero: boolean;
  stats: Record<StatKey, Ratio>;
  /** Postflop action counts, for AF / AFq. */
  postflop: { betsRaises: number; calls: number; folds: number };
  net: number;
  netBB: number;
}

const zero = (): Record<StatKey, Ratio> =>
  Object.fromEntries(STAT_KEYS.map((k) => [k, { n: 0, d: 0 }])) as Record<StatKey, Ratio>;

const isVoluntary = (a: OhhAction) => a.action === 'Call' || a.action === 'Raise' || a.action === 'Bet';
const isDecision = (a: OhhAction) =>
  a.action === 'Fold' || a.action === 'Check' || a.action === 'Call' || a.action === 'Raise' || a.action === 'Bet';
const STEAL_POSITIONS = new Set<Position>(['CO', 'BTN', 'SB']);

/** Extracts per-player HUD facts from one hand. */
export function handFacts(hand: Hand): PlayerHandFacts[] {
  const { ohh } = hand;
  const positions = computePositions(ohh);
  const ledger = computeLedger(ohh);
  const bb = ohh.big_blind_amount || 1;

  const won = new Map<number, number>();
  for (const p of ohh.pots)
    for (const w of p.player_wins) won.set(w.player_id, (won.get(w.player_id) ?? 0) + w.win_amount);

  const facts = new Map<number, PlayerHandFacts>();
  for (const p of dealtPlayers(ohh)) {
    const net = money((won.get(p.id) ?? 0) - (ledger.contributed.get(p.id) ?? 0) + (ledger.returned.get(p.id) ?? 0));
    facts.set(p.id, {
      playerId: p.id,
      name: p.name,
      position: positions.get(p.id),
      isHero: p.id === ohh.hero_player_id,
      stats: zero(),
      postflop: { betsRaises: 0, calls: 0, folds: 0 },
      net,
      netBB: money(net / bb),
    });
  }
  const statsOf = (id: number) => facts.get(id)?.stats;

  // ---- Preflop ----
  const preflop = ohh.rounds.find((r) => r.street === 'Preflop');
  const pfActions = (preflop?.actions ?? []).filter((a) => a.player_id != null && isDecision(a));
  const folded = new Set<number>();
  const acted = new Set<number>();
  const raiserOf: number[] = []; // raiserOf[k] = maker of raise #k+1
  let raises = 0;
  let limps = 0;
  let pfAggressor: number | undefined;

  for (const a of pfActions) {
    const id = a.player_id!;
    const st = statsOf(id);
    if (!st) continue;
    const firstIn = !acted.has(id) && raises === 0 && limps === 0;
    acted.add(id);

    if (firstIn) {
      st.rfi.d = 1;
      if (STEAL_POSITIONS.has(facts.get(id)!.position!)) st.ats.d = 1;
    }
    if (raises === 1 && raiserOf[0] !== id) st.threeBet.d = 1;
    if (raises === 2 && raiserOf[1] !== id) st.fourBet.d = 1;
    if (raises === 2 && raiserOf[0] === id && !st.foldTo3Bet.d) {
      st.foldTo3Bet.d = 1;
      if (a.action === 'Fold') st.foldTo3Bet.n = 1;
    }
    if (raises === 3 && raiserOf[1] === id && !st.foldTo4Bet.d) {
      st.foldTo4Bet.d = 1;
      if (a.action === 'Fold') st.foldTo4Bet.n = 1;
    }

    if (isVoluntary(a)) st.vpip.n = 1;
    if (a.action === 'Raise' || a.action === 'Bet') {
      st.pfr.n = 1;
      if (firstIn) {
        st.rfi.n = 1;
        if (st.ats.d) st.ats.n = 1;
      }
      if (raises === 1) st.threeBet.n = 1;
      if (raises === 2) st.fourBet.n = 1;
      raiserOf.push(id);
      raises++;
      pfAggressor = id;
    } else if (a.action === 'Call' && raises === 0) {
      limps++;
    } else if (a.action === 'Fold') {
      folded.add(id);
    }
  }

  // A walk (everyone folds to the big blind) is not a VPIP/PFR opportunity for the BB.
  for (const f of facts.values()) {
    if (acted.has(f.playerId) || pfActions.length === 0) {
      f.stats.vpip.d = 1;
      f.stats.pfr.d = 1;
    }
  }

  // ---- Flop c-bet ----
  const flop = ohh.rounds.find((r) => r.street === 'Flop');
  const sawFlop = flop ? [...facts.keys()].filter((id) => !folded.has(id)) : [];
  if (flop && pfAggressor !== undefined && sawFlop.includes(pfAggressor)) {
    let betMade = false;
    let cbetMade = false;
    let raisedAfterCbet = false;
    const faced = new Set<number>();
    for (const a of flop.actions) {
      if (a.player_id == null || !isDecision(a)) continue;
      const st = statsOf(a.player_id);
      if (!st) continue;
      if (a.player_id === pfAggressor) {
        if (!betMade && !st.cbet.d) {
          st.cbet.d = 1;
          if (a.action === 'Bet') {
            st.cbet.n = 1;
            cbetMade = true;
          }
        }
      } else if (cbetMade && !raisedAfterCbet && !faced.has(a.player_id)) {
        faced.add(a.player_id);
        st.foldToCbet.d = 1;
        if (a.action === 'Fold') st.foldToCbet.n = 1;
      }
      if (a.action === 'Bet') betMade = true;
      if (a.action === 'Raise' && cbetMade) raisedAfterCbet = true;
    }
  }

  // ---- Postflop aggression & showdown ----
  for (const r of ohh.rounds) {
    if (r.street === 'Preflop' || r.street === 'Showdown') continue;
    for (const a of r.actions) {
      const f = a.player_id != null ? facts.get(a.player_id) : undefined;
      if (!f) continue;
      if (a.action === 'Bet' || a.action === 'Raise') f.postflop.betsRaises++;
      else if (a.action === 'Call') f.postflop.calls++;
      else if (a.action === 'Fold') {
        f.postflop.folds++;
        folded.add(f.playerId);
      }
    }
  }
  const remaining = [...facts.keys()].filter((id) => !folded.has(id)).length;
  for (const id of sawFlop) {
    const st = statsOf(id)!;
    const wonMoney = (won.get(id) ?? 0) > 0;
    st.wtsd.d = 1;
    st.wwsf.d = 1;
    if (wonMoney) st.wwsf.n = 1;
    if (!folded.has(id) && remaining > 1) {
      st.wtsd.n = 1;
      st.wsd.d = 1;
      if (wonMoney) st.wsd.n = 1;
    }
  }
  return [...facts.values()];
}

// ---------------------------------------------------------------------------
// All-in EV adjustment

const evCache = new Map<string, number | null>();

/**
 * Hero's net result with all-in luck removed, for heads-up single-pot all-ins before
 * the river where both hands are known: equity × (pot − rake − jackpot) − hero's contribution.
 * Returns undefined when not applicable (the actual result is then used).
 */
export function heroAllInEvNet(hand: Hand): number | undefined {
  // Keyed by hero too: the same hand can be studied from different players' perspectives.
  const key = `${hand.id}|${hand.ohh.hero_player_id ?? ''}`;
  const cached = evCache.get(key);
  if (cached !== undefined) return cached ?? undefined;
  const value = computeAllInEv(hand);
  evCache.set(key, value ?? null);
  return value;
}

function computeAllInEv(hand: Hand): number | undefined {
  const { ohh, ext } = hand;
  const heroId = ohh.hero_player_id;
  if (heroId == null || ext.runItTwice || ohh.pots.length !== 1) return undefined;
  const folded = new Set<number>();
  let lastBettingRound = -1;
  let anyAllIn = false;
  ohh.rounds.forEach((r, i) => {
    for (const a of r.actions) {
      if (a.action === 'Fold' && a.player_id != null) folded.add(a.player_id);
      if (r.street !== 'Showdown' && (a.action === 'Bet' || a.action === 'Raise' || a.action === 'Call')) lastBettingRound = i;
      if (a.is_allin) anyAllIn = true;
    }
  });
  if (!anyAllIn || lastBettingRound < 0 || ohh.rounds[lastBettingRound]!.street === 'River') return undefined;
  const live = dealtPlayers(ohh).filter((p) => !folded.has(p.id));
  if (live.length !== 2 || !live.some((p) => p.id === heroId)) return undefined;

  const known = new Map<number, string[]>();
  for (const r of ohh.rounds)
    for (const a of r.actions)
      if ((a.action === 'Shows Cards' || a.action === 'Dealt Cards') && a.player_id != null && a.cards?.length === 2)
        known.set(a.player_id, a.cards);
  const villain = live.find((p) => p.id !== heroId)!;
  const heroCards = known.get(heroId);
  const villainCards = known.get(villain.id);
  if (!heroCards || !villainCards) return undefined;

  const board = ohh.rounds.slice(0, lastBettingRound + 1).flatMap((r) => r.cards ?? []);
  try {
    const eq = calcEquity([parseRange(heroCards.join('')).weights, parseRange(villainCards.join('')).weights], {
      board: board.length ? parseCards(board.join('')) : [],
      // Preflop: a fast Monte Carlo estimate is plenty for a results graph.
      ...(board.length === 0 ? { method: 'monte-carlo' as const, maxSamples: 30_000, targetStdErr: 0 } : {}),
    }).players[0]!.equity;
    const pot = ohh.pots[0]!;
    const ledger = computeLedger(ohh);
    const heroIn = (ledger.contributed.get(heroId) ?? 0) - (ledger.returned.get(heroId) ?? 0);
    return money(eq * (pot.amount - (pot.rake ?? 0) - (pot.jackpot ?? 0)) - heroIn);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Aggregation

export interface StatsSummary {
  hands: number;
  stats: Record<StatKey, Ratio>;
  postflop: { betsRaises: number; calls: number; folds: number };
  netBB: number;
  /** All-in EV adjusted net (equals netBB when no adjustment applies). */
  evNetBB: number;
}

export const emptySummary = (): StatsSummary => ({
  hands: 0,
  stats: zero(),
  postflop: { betsRaises: 0, calls: 0, folds: 0 },
  netBB: 0,
  evNetBB: 0,
});

export function addFacts(sum: StatsSummary, f: PlayerHandFacts, evNetBB = f.netBB): void {
  sum.hands++;
  for (const k of STAT_KEYS) {
    sum.stats[k].n += f.stats[k].n;
    sum.stats[k].d += f.stats[k].d;
  }
  sum.postflop.betsRaises += f.postflop.betsRaises;
  sum.postflop.calls += f.postflop.calls;
  sum.postflop.folds += f.postflop.folds;
  sum.netBB = money(sum.netBB + f.netBB);
  sum.evNetBB = money(sum.evNetBB + evNetBB);
}

export const ratio = (r: Ratio): number | undefined => (r.d ? r.n / r.d : undefined);
/** Aggression factor: (bets + raises) / calls, postflop. */
export const aggressionFactor = (s: StatsSummary) =>
  s.postflop.calls ? s.postflop.betsRaises / s.postflop.calls : undefined;
/** Aggression frequency: (bets + raises) / (bets + raises + calls + folds), postflop. */
export const aggressionFrequency = (s: StatsSummary) => {
  const t = s.postflop.betsRaises + s.postflop.calls + s.postflop.folds;
  return t ? s.postflop.betsRaises / t : undefined;
};
export const bb100 = (s: StatsSummary, ev = false) => (s.hands ? ((ev ? s.evNetBB : s.netBB) / s.hands) * 100 : 0);

export interface StatsReport {
  hero: StatsSummary;
  byPosition: Partial<Record<Position, StatsSummary>>;
  /** Cumulative hero results in hand order (for graphs). */
  graph: { netBB: number; evNetBB: number }[];
  /** Opponents keyed by `${site}:${name}`, most hands first. */
  players: { key: string; name: string; site: string; summary: StatsSummary }[];
}

/** Builds the full report. Pass hands in chronological order for a meaningful graph. */
export function buildStatsReport(hands: readonly Hand[], opts: { allInEv?: boolean } = {}): StatsReport {
  const hero = emptySummary();
  const byPosition: Partial<Record<Position, StatsSummary>> = {};
  const graph: StatsReport['graph'] = [];
  const players = new Map<string, { key: string; name: string; site: string; summary: StatsSummary }>();
  let cum = 0;
  let cumEv = 0;

  for (const hand of hands) {
    for (const f of handFacts(hand)) {
      if (f.isHero) {
        let ev = f.netBB;
        if (opts.allInEv) {
          const evNet = heroAllInEvNet(hand);
          if (evNet !== undefined) ev = money(evNet / (hand.ohh.big_blind_amount || 1));
        }
        addFacts(hero, f, ev);
        if (f.position) addFacts((byPosition[f.position] ??= emptySummary()), f, ev);
        cum = money(cum + f.netBB);
        cumEv = money(cumEv + ev);
        graph.push({ netBB: cum, evNetBB: cumEv });
      } else {
        const key = `${hand.ohh.site_name}:${f.name}`;
        let p = players.get(key);
        if (!p) players.set(key, (p = { key, name: f.name, site: hand.ohh.site_name, summary: emptySummary() }));
        addFacts(p.summary, f);
      }
    }
  }
  return {
    hero,
    byPosition,
    graph,
    players: [...players.values()].sort((a, b) => b.summary.hands - a.summary.hands),
  };
}
