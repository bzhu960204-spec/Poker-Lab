import { comboIndex, handClassOfCards } from '../cards/combos';
import { parseCard } from '../cards/card';
import { calcEquity } from '../equity/equity';
import { money } from '../hh/derive';
import type { Hand, OhhHand, Position } from '../hh/types';
import { bubbleFactor, icmRequiredEquity } from '../icm/icm';
import { type PushFoldSolution, solveHeadsUpPushFold } from '../nash/pushFold';
import { emptyRange } from '../range/range';
import { type ReplayStreet, type SeatState, type TableState, buildReplay } from '../replay/replay';

/**
 * Reviews every all-in decision of a hand: shoving all-in, and calling or folding when facing
 * an all-in (or a bet that would put the player all-in). Two separate assessments:
 * - `verdict`: decision quality against a range-based reference (heads-up Nash push/fold);
 * - `hindsight`: whether the call / fold made money against the hands actually held. Public
 *   records often show every hole card, which makes this possible — but it is a result, not a
 *   judgement of the decision, since the opponent's exact hand was unknown at the time.
 */

export type AllInKind = 'shove' | 'call' | 'fold';
export type AllInVerdict = 'good' | 'close' | 'mistake';
/** Whether a call / fold made money against the hands actually held (not a judgement of the decision). */
export type AllInHindsight = 'right' | 'close' | 'wrong';

export interface AllInSpot {
  handId: string;
  actionNumber: number;
  /** Replay step of the action. */
  stepIndex: number;
  player: string;
  position?: Position;
  street: ReplayStreet;
  kind: AllInKind;
  cards?: string[];
  /** Smaller of the player's and the main opponent's chips (behind + in front) at the decision, in BB. */
  effStackBB: number;
  /** Pot before the decision, including current-street bets. */
  pot: number;
  /** Chips the player had to put in to call (facing spots). */
  toCall: number;
  /** Equity needed to break even in chips (facing spots). */
  requiredEquity?: number;
  /** ICM bubble factor vs the main opponent and the resulting equity needed (when payouts are given). */
  bubbleFactor?: number;
  icmRequiredEquity?: number;
  /** Equity against the hands that contested the pot (when all are known). */
  equity?: number;
  opponents: string[];
  /** Chip EV of calling relative to folding (facing spots), in chips. */
  callEv?: number;
  /** Heads-up push/fold Nash reference (folded to the SB, ≤ 25 BB). */
  nash?: { role: 'push' | 'call'; stackBB: number; anteBB: number; frequency: number };
  /** Decision quality against a range-based reference (currently heads-up Nash spots only). */
  verdict?: AllInVerdict;
  /** Call / fold result against the hands actually held, with ICM when available. */
  hindsight?: AllInHindsight;
}

export interface AllInReviewOptions {
  /** Tournament prizes by place, for ICM; only used together with `stacks`. */
  payouts?: readonly number[];
  /** Chip counts of every player still in the tournament at the start of the hand, by name. */
  stacks?: Readonly<Record<string, number>>;
}

const CLOSE = 0.02;
const NASH_MAX_BB = 25;
const nashCache = new Map<string, PushFoldSolution>();

function nashSolution(stackBB: number, anteBB: number): PushFoldSolution {
  const s = Math.round(stackBB * 2) / 2;
  const a = Math.round(anteBB * 100) / 100;
  const key = `${s}|${a}`;
  let sol = nashCache.get(key);
  if (!sol) {
    sol = solveHeadsUpPushFold({ stackBB: s, anteBB: a, iterations: 1500 });
    nashCache.set(key, sol);
  }
  return sol;
}

const live = (s: SeatState) => !s.folded && !s.sittingOut;
const totalChips = (s: SeatState) => s.stack + s.committed;

/** Actor equity against `opponents`, with other known cards dead. Undefined if any hand is unknown. */
function equityVs(actor: SeatState, opponents: SeatState[], all: SeatState[], board: string[]): number | undefined {
  const players = [actor, ...opponents];
  if (!opponents.length || players.some((s) => s.knownCards?.length !== 2)) return undefined;
  const inHand = new Set(players.map((s) => s.playerId));
  const dead = all.filter((s) => !inHand.has(s.playerId) && s.knownCards?.length).flatMap((s) => s.knownCards!);
  const r = calcEquity(
    players.map((s) => single(s.knownCards!)),
    {
      board: board.map(parseCard),
      dead: dead.map(parseCard),
      // Preflop exact enumeration is slow; a seeded Monte Carlo is stable and accurate enough.
      ...(board.length === 0 ? { method: 'monte-carlo' as const, maxSamples: 40_000, targetStdErr: 0.002 } : {}),
    },
  );
  return r.players[0]!.equity;
}

function single(cards: string[]) {
  const w = emptyRange();
  w[comboIndex(parseCard(cards[0]!), parseCard(cards[1]!))] = 1;
  return w;
}

/** Heads-up SB vs BB preflop spot (everyone else folded, no voluntary bet before the SB acts). */
function nashSpot(ohh: OhhHand, before: TableState, actor: SeatState, kind: AllInKind): AllInSpot['nash'] {
  if (before.street !== 'Start' && before.street !== 'Preflop') return undefined;
  const inHand = before.seats.filter(live);
  if (inHand.length !== 2) return undefined;
  const sb = inHand.find((s) => s.position === 'SB');
  const bb = inHand.find((s) => s.position === 'BB');
  if (!sb || !bb || !actor.knownCards || actor.knownCards.length !== 2) return undefined;
  const bbAmount = ohh.big_blind_amount;
  let role: 'push' | 'call';
  if (kind === 'shove' && actor === sb && bb.committed <= bbAmount + 1e-9 && sb.committed <= bbAmount + 1e-9) role = 'push';
  else if (kind !== 'shove' && actor === bb && sb.allIn) role = 'call';
  else return undefined;

  const start = new Map(ohh.players.map((p) => [p.id, p.starting_stack]));
  const stackBB = Math.min(start.get(sb.playerId)!, start.get(bb.playerId)!) / bbAmount;
  if (!(stackBB > 1) || stackBB > NASH_MAX_BB) return undefined;
  // Spread all dead antes over the two players, as the HU model expects a per-player ante.
  const antes = ohh.rounds
    .flatMap((r) => r.actions)
    .filter((a) => a.action === 'Post Ante' || a.action === 'Post Dead')
    .reduce((sum, a) => sum + (a.amount ?? 0), 0);
  const anteBB = antes / bbAmount / 2;
  const sol = nashSolution(stackBB, anteBB);
  const cls = handClassOfCards(parseCard(actor.knownCards[0]!), parseCard(actor.knownCards[1]!)).index;
  return { role, stackBB: Math.round(stackBB * 2) / 2, anteBB: Math.round(anteBB * 100) / 100, frequency: (role === 'push' ? sol.push : sol.call)[cls]! };
}

export function reviewAllIns(hand: Hand, opts: AllInReviewOptions = {}): AllInSpot[] {
  const { ohh } = hand;
  const bb = ohh.big_blind_amount;
  if (!(bb > 0) || !ohh.rounds.some((r) => r.actions.some((a) => a.is_allin))) return [];
  const steps = buildReplay(ohh);
  const end = steps[steps.length - 1]!;
  const contested = new Set(end.seats.filter(live).map((s) => s.playerId));
  const spots: AllInSpot[] = [];

  for (let k = 1; k < steps.length; k++) {
    const step = steps[k]!;
    const before = steps[k - 1]!;
    const decision = before.next;
    if (!decision || step.actorId === undefined || decision.playerId !== step.actorId) continue;
    const actor = before.seats.find((s) => s.playerId === step.actorId)!;
    const after = step.seats.find((s) => s.playerId === step.actorId)!;
    const others = before.seats.filter((s) => live(s) && s.playerId !== actor.playerId);
    if (!others.length) continue;

    let kind: AllInKind;
    const type = step.actionType;
    const facing =
      decision.toCall > 0 && (decision.toCall >= actor.stack - 1e-9 || others.some((s) => s.allIn));
    if ((type === 'Bet' || type === 'Raise') && after.allIn) kind = 'shove';
    else if (facing && type === 'Call') kind = 'call';
    else if (facing && type === 'Fold') kind = 'fold';
    else continue;

    // Main opponent: for a shove the biggest live stack, otherwise the biggest bettor.
    const main =
      kind === 'shove'
        ? others.reduce((a, b) => (totalChips(b) > totalChips(a) ? b : a))
        : others.reduce((a, b) => (b.committed > a.committed ? b : a));
    const effStackBB = Math.min(totalChips(actor), totalChips(main)) / bb;
    // Opponents who actually played the pot out (or, for a fold, who were still in when it ended).
    const opponents = others.filter((s) => contested.has(s.playerId) || (kind === 'fold' && s.allIn));
    const equity = kind === 'shove' && !opponents.length ? undefined : equityVs(actor, opponents, before.seats, before.board);

    const spot: AllInSpot = {
      handId: hand.id,
      actionNumber: step.actionNumber ?? -1,
      stepIndex: k,
      player: actor.name,
      ...(actor.position ? { position: actor.position } : {}),
      street: before.street,
      kind,
      ...(actor.knownCards ? { cards: actor.knownCards } : {}),
      effStackBB: Math.round(effStackBB * 10) / 10,
      pot: decision.pot,
      toCall: decision.toCall,
      opponents: opponents.map((s) => s.name),
      ...(equity !== undefined ? { equity } : {}),
    };

    if (kind !== 'shove') {
      // Chips the caller cannot match go back to the bettor, so they are not part of the pot won.
      const maxCommitted = Math.max(...others.map((s) => s.committed));
      const excess = Math.max(0, maxCommitted - (actor.committed + decision.toCall));
      const pot = money(decision.pot - excess);
      spot.requiredEquity = decision.toCall / (pot + decision.toCall);
      if (equity !== undefined) spot.callEv = money(equity * (pot + decision.toCall) - decision.toCall);
      if (ohh.tournament && opts.payouts?.length && opts.stacks) {
        const names = Object.keys(opts.stacks).filter((n) => opts.stacks![n]! > 0);
        const i = names.indexOf(actor.name);
        const j = names.indexOf(main.name);
        if (i >= 0 && j >= 0) {
          const bf = bubbleFactor(names.map((n) => opts.stacks![n]!), opts.payouts, i, j);
          if (Number.isFinite(bf)) {
            spot.bubbleFactor = bf;
            spot.icmRequiredEquity = icmRequiredEquity(spot.requiredEquity, bf);
          }
        }
      }
      if (equity !== undefined) {
        const diff = equity - (spot.icmRequiredEquity ?? spot.requiredEquity);
        spot.hindsight = Math.abs(diff) < CLOSE ? 'close' : (diff > 0) === (kind === 'call') ? 'right' : 'wrong';
      }
    }

    const nash = nashSpot(ohh, before, actor, kind);
    if (nash) {
      spot.nash = nash;
      // Pushing / calling is right when Nash mostly does it; folding is right when Nash mostly does not.
      const doFreq = kind === 'fold' ? 1 - nash.frequency : nash.frequency;
      spot.verdict = doFreq >= 0.9 ? 'good' : doFreq <= 0.1 ? 'mistake' : 'close';
    }
    spots.push(spot);
  }
  return spots;
}

/**
 * Reads a payout list like "1.2M 800k 500k", "50 30 20" or "1,000,000; 600,000". Values are
 * separated by spaces, semicolons or commas; a comma between digit groups is a thousands separator.
 */
export function parsePayouts(text: string): number[] {
  const out: number[] = [];
  for (const chunk of text.split(/[\s;]+/)) {
    const tokens = /^\$?\d{1,3}(,\d{3})+(\.\d+)?[kKmM%]?$/.test(chunk) ? [chunk.replace(/,/g, '')] : chunk.split(',');
    for (const token of tokens) {
      const m = /^\$?(\d+(?:\.\d+)?)([kKmM%]?)$/.exec(token.trim());
      if (!m) continue;
      const unit = m[2]!.toLowerCase();
      out.push(Number(m[1]) * (unit === 'k' ? 1e3 : unit === 'm' ? 1e6 : 1));
    }
  }
  return out;
}
