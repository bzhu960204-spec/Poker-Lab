import { computeLedger, computePositions, money } from '../hh/derive';
import type { ActionType, OhhHand, Position, Street } from '../hh/types';

export interface SeatState {
  playerId: number;
  name: string;
  seat: number;
  position?: Position;
  isHero: boolean;
  sittingOut: boolean;
  /** Chips behind (not yet in the pot). */
  stack: number;
  /** Chips put in on the current street (shown in front of the player). */
  committed: number;
  folded: boolean;
  allIn: boolean;
  /** Cards visible at this point from the hero's perspective. */
  cards?: string[];
  /** Cards that become known at some point in the hand (for "reveal all"). */
  knownCards?: string[];
  lastAction?: { verb: string; amount?: number };
  /** Amount collected at the end of the hand. */
  won?: number;
}

export interface Decision {
  playerId: number;
  toCall: number;
  /** Pot including all current-street bets, before the decision. */
  pot: number;
  /** Equity needed to call: toCall / (pot + toCall). 0 when nothing to call. */
  potOdds: number;
  /** Stack-to-pot ratio of the acting player at the decision. */
  spr: number;
}

export type ReplayStreet = Street | 'Start' | 'End';

/** Structured description of a step, so UIs can format amounts in their own units. */
export type ReplayEvent =
  | { kind: 'start' }
  | { kind: 'street'; street: Street; cards: string[] }
  | { kind: 'action'; playerName: string; verb: string; amount?: number; allIn?: boolean }
  | { kind: 'show'; playerName: string; verb: 'shows' | 'mucks'; cards?: string[] }
  | { kind: 'return'; playerName: string; amount: number }
  | { kind: 'end'; winners: { playerName: string; amount: number }[] };

export interface TableState {
  index: number;
  street: ReplayStreet;
  board: string[];
  /** All boards when the hand was run more than once (only on the final step). */
  boards?: string[][];
  /** Chips collected from previous streets. */
  pot: number;
  /** pot + all current-street commitments. */
  totalPot: number;
  seats: SeatState[];
  /** Player who acted in this step. */
  actorId?: number;
  actionType?: ActionType | 'Return';
  /** OHH action_number of the action shown in this step. */
  actionNumber?: number;
  /** Human readable description of the step (raw amounts). */
  description: string;
  event: ReplayEvent;
  /** The betting decision made in the next step (pot odds etc.), if any. */
  next?: Decision;
}

const BETTING = new Set<string>(['Fold', 'Check', 'Call', 'Bet', 'Raise']);
const DEAD = new Set<string>(['Post Ante', 'Post Dead']);
const LABEL: Partial<Record<ActionType, string>> = {
  'Post SB': 'SB',
  'Post BB': 'BB',
  'Post Ante': 'Ante',
  'Post Dead': 'Dead',
  'Post Extra Blind': 'Blind',
  Straddle: 'Straddle',
  Fold: 'Fold',
  Check: 'Check',
  Call: 'Call',
  Bet: 'Bet',
  Raise: 'Raise',
  'Shows Cards': 'Show',
  'Mucks Cards': 'Muck',
};

const clone = (seats: SeatState[]) => seats.map((s) => ({ ...s }));

const VERB_TEXT: Partial<Record<ActionType, string>> = {
  'Post SB': 'posts SB',
  'Post BB': 'posts BB',
  'Post Ante': 'posts ante',
  'Post Dead': 'posts dead',
  'Post Extra Blind': 'posts blind',
  Straddle: 'straddles',
  Fold: 'folds',
  Check: 'checks',
  Call: 'calls',
  Bet: 'bets',
  Raise: 'raises to',
};

/** Renders an event as text, formatting amounts with the given function. */
export function describeEvent(e: ReplayEvent, fmt: (amount: number) => string): string {
  switch (e.kind) {
    case 'start':
      return 'Hand start';
    case 'street':
      return e.cards.length ? `${e.street}: ${e.cards.join(' ')}` : e.street;
    case 'action':
      return `${e.playerName} ${e.verb}${e.amount ? ' ' + fmt(e.amount) : ''}${e.allIn ? ' (all-in)' : ''}`;
    case 'show':
      return `${e.playerName} ${e.verb}${e.cards ? ' ' + e.cards.join(' ') : ''}`;
    case 'return':
      return `Uncalled ${fmt(e.amount)} returned to ${e.playerName}`;
    case 'end':
      return e.winners.length ? e.winners.map((w) => `${w.playerName} wins ${fmt(w.amount)}`).join(', ') : 'Hand over';
  }
}

function knownCardsByPlayer(ohh: OhhHand): Map<number, string[]> {
  const known = new Map<number, string[]>();
  for (const r of ohh.rounds)
    for (const a of r.actions)
      if (
        (a.action === 'Shows Cards' || a.action === 'Dealt Cards' || a.action === 'Mucks Cards') &&
        a.player_id != null &&
        a.cards?.length
      )
        known.set(a.player_id, a.cards);
  return known;
}

/**
 * Builds table snapshots for replaying a hand: hand start, every action, each street
 * transition, uncalled-bet returns and a final payout step.
 */
export function buildReplay(ohh: OhhHand, opts: { boards?: string[][] } = {}): TableState[] {
  const positions = computePositions(ohh);
  const { returnsByRound } = computeLedger(ohh);
  const known = knownCardsByPlayer(ohh);

  const seats: SeatState[] = ohh.players.map((p) => ({
    playerId: p.id,
    name: p.name,
    seat: p.seat,
    position: positions.get(p.id),
    isHero: p.id === ohh.hero_player_id,
    sittingOut: !!p.is_sitting_out,
    stack: p.starting_stack,
    committed: 0,
    folded: false,
    allIn: false,
    knownCards: known.get(p.id),
    ...(p.id === ohh.hero_player_id && known.has(p.id) ? { cards: known.get(p.id) } : {}),
  }));
  const byId = new Map(seats.map((s) => [s.playerId, s]));

  const steps: TableState[] = [];
  let pot = 0;
  let board: string[] = [];
  let street: ReplayStreet = 'Start';

  const totalPot = () => money(pot + seats.reduce((s, x) => s + x.committed, 0));
  const snapshot = (
    event: ReplayEvent,
    actorId?: number,
    actionType?: TableState['actionType'],
    actionNumber?: number,
  ) => {
    steps.push({
      index: steps.length,
      street,
      board: [...board],
      pot,
      totalPot: totalPot(),
      seats: clone(seats),
      description: describeEvent(event, String),
      event,
      ...(actorId !== undefined ? { actorId } : {}),
      ...(actionType ? { actionType } : {}),
      ...(actionNumber !== undefined ? { actionNumber } : {}),
    });
  };
  const collectBets = () => {
    pot = totalPot();
    for (const s of seats) {
      s.committed = 0;
      s.lastAction = undefined;
    }
  };

  snapshot({ kind: 'start' });

  for (const round of ohh.rounds) {
    if (round.street !== 'Preflop') collectBets();
    street = round.street;
    if (round.street === 'Showdown') snapshot({ kind: 'street', street: 'Showdown', cards: [] });
    else if (round.street !== 'Preflop') {
      board = [...board, ...(round.cards ?? [])];
      snapshot({ kind: 'street', street: round.street, cards: round.cards ?? [] });
    }

    for (const a of round.actions) {
      const seat = a.player_id != null ? byId.get(a.player_id) : undefined;
      if (!seat || a.action === 'Dealt Cards') continue;

      if (a.action === 'Shows Cards' || a.action === 'Mucks Cards') {
        if (a.cards?.length) seat.cards = a.cards;
        seat.lastAction = { verb: LABEL[a.action]! };
        const verb = a.action === 'Shows Cards' ? 'shows' : 'mucks';
        snapshot({ kind: 'show', playerName: seat.name, verb, ...(a.cards ? { cards: a.cards } : {}) }, seat.playerId, a.action);
        continue;
      }

      const amount = a.amount ?? 0;
      if (amount) {
        seat.stack = money(seat.stack - amount);
        if (DEAD.has(a.action)) pot = money(pot + amount);
        else seat.committed = money(seat.committed + amount);
      }
      if (a.action === 'Fold') seat.folded = true;
      if (a.is_allin || (amount > 0 && seat.stack <= 1e-9)) seat.allIn = true;

      const shown = a.action === 'Raise' || a.action === 'Bet' ? seat.committed : amount || undefined;
      seat.lastAction = { verb: LABEL[a.action] ?? a.action, ...(shown ? { amount: shown } : {}) };
      const verb = VERB_TEXT[a.action] ?? a.action.toLowerCase();
      const allIn = seat.allIn && (a.action === 'Bet' || a.action === 'Raise' || a.action === 'Call');
      snapshot(
        { kind: 'action', playerName: seat.name, verb, ...(shown ? { amount: shown } : {}), ...(allIn ? { allIn } : {}) },
        seat.playerId,
        a.action,
        a.action_number,
      );
    }

    const ret = returnsByRound.get(round.id);
    if (ret) {
      const s = byId.get(ret.playerId)!;
      s.committed = money(s.committed - ret.amount);
      s.stack = money(s.stack + ret.amount);
      snapshot({ kind: 'return', playerName: s.name, amount: ret.amount }, s.playerId, 'Return');
    }
  }

  collectBets();
  const wins = new Map<number, number>();
  for (const p of ohh.pots)
    for (const w of p.player_wins) wins.set(w.player_id, money((wins.get(w.player_id) ?? 0) + w.win_amount));
  for (const [id, amt] of wins) {
    const s = byId.get(id);
    if (!s) continue;
    s.stack = money(s.stack + amt);
    s.won = amt;
  }
  street = 'End';
  pot = 0;
  snapshot({
    kind: 'end',
    winners: [...wins].map(([id, amount]) => ({ playerName: byId.get(id)?.name ?? `#${id}`, amount })),
  });
  if (opts.boards && opts.boards.length > 1) steps[steps.length - 1]!.boards = opts.boards;

  // Attach the upcoming betting decision (pot odds, SPR) to the step before it.
  for (let i = 0; i < steps.length - 1; i++) {
    const nextStep = steps[i + 1]!;
    if (nextStep.actorId === undefined || !BETTING.has(nextStep.actionType ?? '')) continue;
    const before = steps[i]!;
    const seat = before.seats.find((s) => s.playerId === nextStep.actorId)!;
    const maxCommitted = Math.max(...before.seats.map((s) => s.committed));
    const toCall = money(Math.min(Math.max(0, maxCommitted - seat.committed), seat.stack));
    before.next = {
      playerId: seat.playerId,
      toCall,
      pot: before.totalPot,
      potOdds: toCall > 0 ? toCall / (before.totalPot + toCall) : 0,
      spr: before.totalPot > 0 ? seat.stack / before.totalPot : 0,
    };
  }
  return steps;
}

/** First step index of each street, for quick navigation. */
export function streetStartIndices(steps: TableState[]): Partial<Record<ReplayStreet, number>> {
  const out: Partial<Record<ReplayStreet, number>> = {};
  for (const s of steps) if (out[s.street] === undefined) out[s.street] = s.index;
  return out;
}
