import type {
  Hand,
  HandExt,
  OhhAction,
  OhhHand,
  Position,
  PotType,
  PreflopScenario,
} from './types';

/** Rounds monetary values to avoid float drift (1e-6 precision is plenty for chips/cents). */
export const money = (x: number): number => Math.round(x * 1e6) / 1e6;

const DEAD_ACTIONS = new Set(['Post Ante', 'Post Dead']);
const BETTING_STREETS = new Set(['Preflop', 'Flop', 'Turn', 'River']);

export interface Ledger {
  /** Gross chips put in by each player (including antes/dead blinds). */
  contributed: Map<number, number>;
  /** Uncalled chips returned to each player. */
  returned: Map<number, number>;
  /** Uncalled returns by round id, for replaying. */
  returnsByRound: Map<number, { playerId: number; amount: number }>;
  /** contributed - returned, summed over players. */
  totalPot: number;
}

const add = (m: Map<number, number>, k: number, v: number) => m.set(k, money((m.get(k) ?? 0) + v));

/**
 * Computes contributions and uncalled-bet returns from the action list alone.
 * At the end of every betting round, any amount the top committer put in above the
 * second-highest committer was never called and is returned.
 */
export function computeLedger(ohh: OhhHand): Ledger {
  const contributed = new Map<number, number>();
  const returned = new Map<number, number>();
  const returnsByRound = new Map<number, { playerId: number; amount: number }>();

  for (const round of ohh.rounds) {
    const street = new Map<number, number>();
    for (const a of round.actions) {
      if (a.player_id == null || !a.amount) continue;
      if (a.action === 'Shows Cards' || a.action === 'Mucks Cards' || a.action === 'Dealt Cards') continue;
      if (a.action === 'Added Chips' || a.action === 'Player Adjustment') continue;
      add(contributed, a.player_id, a.amount);
      if (!DEAD_ACTIONS.has(a.action)) add(street, a.player_id, a.amount);
    }
    if (!BETTING_STREETS.has(round.street) || street.size === 0) continue;
    let topId = -1;
    let top = -Infinity;
    let second = 0;
    for (const [id, v] of street) {
      if (v > top) {
        second = Math.max(second, top);
        top = v;
        topId = id;
      } else second = Math.max(second, v);
    }
    const excess = money(top - Math.max(second, 0));
    if (excess > 0 && street.size > 0) {
      add(returned, topId, excess);
      returnsByRound.set(round.id, { playerId: topId, amount: excess });
    }
  }

  let totalPot = 0;
  for (const [id, v] of contributed) totalPot += v - (returned.get(id) ?? 0);
  return { contributed, returned, returnsByRound, totalPot: money(totalPot) };
}

/** Sum of pot sizes and of the winnings + rake + jackpot, for consistency checks. */
export function potTotals(ohh: OhhHand) {
  let pots = 0;
  let distributed = 0;
  for (const p of ohh.pots) {
    pots += p.amount;
    distributed += (p.rake ?? 0) + (p.jackpot ?? 0);
    for (const w of p.player_wins) distributed += w.win_amount;
  }
  return { pots: money(pots), distributed: money(distributed) };
}

/** Returns human-readable problems; empty when the hand's money adds up. */
export function validateHand(ohh: OhhHand): string[] {
  const problems: string[] = [];
  const ledger = computeLedger(ohh);
  const { pots, distributed } = potTotals(ohh);
  const eps = 1e-4;
  if (Math.abs(ledger.totalPot - pots) > eps) {
    problems.push(`Contributions (${ledger.totalPot}) != pot total (${pots})`);
  }
  if (Math.abs(pots - distributed) > eps) {
    problems.push(`Pot total (${pots}) != wins + rake + jackpot (${distributed})`);
  }
  for (const pl of ohh.players) {
    const c = (ledger.contributed.get(pl.id) ?? 0) - (ledger.returned.get(pl.id) ?? 0);
    if (c - pl.starting_stack > eps) problems.push(`${pl.name} put in ${c} > stack ${pl.starting_stack}`);
  }
  return problems;
}

const MIDDLE_POSITIONS: Position[][] = [
  [],
  ['CO'],
  ['HJ', 'CO'],
  ['UTG', 'HJ', 'CO'],
  ['UTG', 'LJ', 'HJ', 'CO'],
  ['UTG', 'UTG1', 'LJ', 'HJ', 'CO'],
  ['UTG', 'UTG1', 'UTG2', 'LJ', 'HJ', 'CO'],
  ['UTG', 'UTG1', 'UTG2', 'UTG3', 'LJ', 'HJ', 'CO'],
];

/** Players dealt into the hand (not sitting out). */
export const dealtPlayers = (ohh: OhhHand) => ohh.players.filter((p) => !p.is_sitting_out);

/** Maps player id -> position name, derived from seat order relative to the button. */
export function computePositions(ohh: OhhHand): Map<number, Position> {
  const players = dealtPlayers(ohh);
  const key = (seat: number) => (seat > ohh.dealer_seat ? seat - ohh.dealer_seat : seat - ohh.dealer_seat + 1000);
  const ordered = [...players].sort((a, b) => key(a.seat) - key(b.seat)); // SB first, button last
  const n = ordered.length;
  const result = new Map<number, Position>();
  if (n < 2) return result;
  const labels: Position[] =
    n === 2 ? ['BB', 'BTN'] : ['SB', 'BB', ...(MIDDLE_POSITIONS[n - 3] ?? MIDDLE_POSITIONS[7]!), 'BTN'];
  ordered.forEach((p, i) => result.set(p.id, labels[i]!));
  return result;
}

const isPost = (a: OhhAction) =>
  a.action.startsWith('Post') || a.action === 'Straddle' || a.action === 'Dealt Cards';

function preflopInfo(ohh: OhhHand, heroId: number | null | undefined) {
  const preflop = ohh.rounds.find((r) => r.street === 'Preflop');
  const actions = (preflop?.actions ?? []).filter((a) => !isPost(a) && a.action !== 'Shows Cards' && a.action !== 'Mucks Cards');
  let raises = 0;
  let limps = 0;
  let scenario: PreflopScenario | undefined;
  for (const a of actions) {
    if (heroId != null && a.player_id === heroId && scenario === undefined) {
      scenario =
        raises === 0 ? (limps > 0 ? 'vs-limp' : 'RFI') : raises === 1 ? 'vs-RFI' : raises === 2 ? 'vs-3bet' : 'vs-4bet+';
    }
    if (a.action === 'Raise' || a.action === 'Bet') raises++;
    else if (a.action === 'Call' && raises === 0) limps++;
  }
  if (heroId != null && scenario === undefined) scenario = 'walk';
  const potType: PotType =
    actions.length > 0 && actions.every((a) => a.action === 'Fold')
      ? 'walk'
      : raises === 0
        ? 'limped'
        : raises === 1
          ? 'SRP'
          : raises === 2
            ? '3bet'
            : '4bet+';
  return { scenario, potType };
}

/** Computes derived/cached fields stored in `HandExt`. */
export function deriveExt(ohh: OhhHand): Partial<HandExt> {
  const heroId = ohh.hero_player_id;
  const dealt = dealtPlayers(ohh);
  const positions = computePositions(ohh);
  const { scenario, potType } = preflopInfo(ohh, heroId);
  const out: Partial<HandExt> = { potType, playersDealt: dealt.length };

  const folded = new Set<number>();
  for (const r of ohh.rounds) for (const a of r.actions) if (a.action === 'Fold' && a.player_id != null) folded.add(a.player_id);
  const hasStreet = (s: string) => ohh.rounds.some((r) => r.street === s);

  if (heroId == null) return out;
  const hero = ohh.players.find((p) => p.id === heroId);
  if (!hero) return out;

  const ledger = computeLedger(ohh);
  let won = 0;
  for (const p of ohh.pots) for (const w of p.player_wins) if (w.player_id === heroId) won += w.win_amount;
  const net = money(won - (ledger.contributed.get(heroId) ?? 0) + (ledger.returned.get(heroId) ?? 0));
  const bb = ohh.big_blind_amount || 1;

  const heroDealt = ohh.rounds
    .flatMap((r) => r.actions)
    .find(
      (a) => (a.action === 'Dealt Cards' || a.action === 'Shows Cards') && a.player_id === heroId && a.cards?.length === 2,
    );
  const others = dealt.filter((p) => p.id !== heroId).map((p) => p.starting_stack);

  const heroFoldedPreflop = ohh.rounds
    .find((r) => r.street === 'Preflop')
    ?.actions.some((a) => a.action === 'Fold' && a.player_id === heroId);
  const remaining = dealt.filter((p) => !folded.has(p.id)).length;

  return {
    ...out,
    heroPosition: positions.get(heroId),
    heroCards: heroDealt?.cards as [string, string] | undefined,
    heroNet: net,
    heroNetBB: money(net / bb),
    effectiveStackBB: others.length
      ? money(Math.min(hero.starting_stack, Math.max(...others)) / bb)
      : money(hero.starting_stack / bb),
    preflopScenario: scenario,
    sawFlop: !heroFoldedPreflop && hasStreet('Flop'),
    wentToShowdown: !folded.has(heroId) && remaining > 1,
  };
}

export type BaseExt = Pick<HandExt, 'sourceFormat' | 'importedAt' | 'tags'> & Partial<HandExt>;

export function buildHand(ohh: OhhHand, ext: BaseExt): Hand {
  return {
    id: `${ohh.site_name}:${ohh.game_number}`,
    ohh,
    ext: { ...ext, ...deriveExt(ohh) },
  };
}

const HERO_FIELDS = [
  'heroPosition',
  'heroCards',
  'heroNet',
  'heroNetBB',
  'effectiveStackBB',
  'preflopScenario',
  'sawFlop',
  'wentToShowdown',
] as const satisfies readonly (keyof HandExt)[];

/**
 * The hand from another player's point of view: that player becomes the hero, so everything
 * computed for the hero (stats, preflop analysis, all-in EV) describes them. Undefined when
 * the player was not dealt in. Their cards are known from the deal or from a showdown.
 */
export function asPlayer(hand: Hand, name: string): Hand | undefined {
  const player = dealtPlayers(hand.ohh).find((p) => p.name === name);
  if (!player) return undefined;
  if (player.id === hand.ohh.hero_player_id) return hand;
  const ohh = { ...hand.ohh, hero_player_id: player.id };
  const ext: HandExt = { ...hand.ext };
  for (const k of HERO_FIELDS) delete ext[k];
  return { ...hand, ohh, ext: { ...ext, ...deriveExt(ohh) } };
}
