import { money } from '../hh/derive';
import type { Street } from '../hh/types';
import type { TableState } from '../replay/replay';

/**
 * "Guess the action": the decision points of one player in a replayed hand, the choices
 * offered, and grading of a guess against what the player really did.
 */

/** Fold, check/call, or bet/raise. */
export type GuessCategory = 'fold' | 'passive' | 'aggressive';

export interface SizeOption {
  label: string;
  /** Total committed on the street after the bet/raise ("raise to"). */
  to: number;
  allIn?: boolean;
}

export interface GuessSpot {
  /** Replay step showing the table just before the decision. */
  stepIndex: number;
  /** OHH action_number of the real action. */
  actionNumber: number;
  street: Street;
  playerId: number;
  toCall: number;
  /** Pot before the decision, including bets on this street. */
  pot: number;
  /** Possible categories: fold only when facing a bet, aggression only with chips left after calling. */
  categories: GuessCategory[];
  /** Bet / raise sizes to choose from (empty when the player could not raise). */
  sizes: SizeOption[];
  /** "bet" when nobody has bet on this street yet, otherwise "raise". */
  aggressiveVerb: 'bet' | 'raise';
  actual: { category: GuessCategory; to?: number; sizeIndex?: number };
}

export interface Guess {
  category: GuessCategory;
  sizeIndex?: number;
}

export interface GuessGrade {
  correct: boolean;
  /** For a correct bet/raise guess: whether the size closest to the real one was chosen. */
  sizing?: boolean;
}

const BETTING = new Set(['Fold', 'Check', 'Call', 'Bet', 'Raise']);
const categoryOf = (action: string): GuessCategory =>
  action === 'Fold' ? 'fold' : action === 'Check' || action === 'Call' ? 'passive' : 'aggressive';

const BET_FRACTIONS = [1 / 3, 1 / 2, 2 / 3, 1, 1.5];
const OPEN_MULTIPLES = [2, 2.5, 3, 4];
const RAISE_MULTIPLES = [2.5, 3, 4];

/** Preset sizes for a bet or raise, plus all-in; presets at or above all-in collapse into it. */
function sizeOptions(street: Street, maxCommitted: number, pot: number, allInTo: number, bigBlind: number): SizeOption[] {
  const open = street === 'Preflop' && maxCommitted <= bigBlind;
  const presets: SizeOption[] =
    maxCommitted === 0
      ? BET_FRACTIONS.map((f) => ({ label: `${Math.round(f * 100)}% pot`, to: money(f * pot) }))
      : (open ? OPEN_MULTIPLES : RAISE_MULTIPLES).map((m) => ({
          label: open ? `${m} BB` : `${m}x`,
          to: money(m * (open ? bigBlind : maxCommitted)),
        }));
  const out = presets.filter((p) => p.to > maxCommitted && p.to < allInTo);
  out.push({ label: 'All-in', to: allInTo, allIn: true });
  return out;
}

/** Index of the option closest to a real bet/raise (all-in when the player went all-in). */
function closestSize(sizes: readonly SizeOption[], to: number, allIn: boolean): number {
  if (allIn) return sizes.length - 1;
  let best = 0;
  let bestDist = Infinity;
  sizes.forEach((s, i) => {
    const d = Math.abs(Math.log(s.to / to));
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  return best;
}

/** Every betting decision of `playerId` in a replay, in order. */
export function guessSpots(steps: readonly TableState[], playerId: number, bigBlind: number): GuessSpot[] {
  const spots: GuessSpot[] = [];
  for (let i = 0; i < steps.length - 1; i++) {
    const before = steps[i]!;
    const after = steps[i + 1]!;
    if (after.actorId !== playerId || !BETTING.has(after.actionType ?? '') || after.actionNumber === undefined) continue;
    const seat = before.seats.find((s) => s.playerId === playerId);
    const seatAfter = after.seats.find((s) => s.playerId === playerId);
    if (!seat || !seatAfter) continue;
    const maxCommitted = Math.max(...before.seats.map((s) => s.committed));
    const toCall = money(Math.min(Math.max(0, maxCommitted - seat.committed), seat.stack));
    const allInTo = money(seat.committed + seat.stack);
    const canRaise = seat.stack > toCall + 1e-9;
    const street = after.street as Street;
    const sizes = canRaise ? sizeOptions(street, maxCommitted, before.totalPot, allInTo, bigBlind) : [];
    const category = categoryOf(after.actionType!);
    const actual: GuessSpot['actual'] = { category };
    if (category === 'aggressive') {
      actual.to = seatAfter.committed;
      if (sizes.length) actual.sizeIndex = closestSize(sizes, seatAfter.committed, seatAfter.stack <= 1e-9);
    }
    const categories: GuessCategory[] = [];
    if (toCall > 0) categories.push('fold');
    categories.push('passive');
    if (canRaise) categories.push('aggressive');
    spots.push({
      stepIndex: i,
      actionNumber: after.actionNumber,
      street,
      playerId,
      toCall,
      pot: before.totalPot,
      categories,
      sizes,
      aggressiveVerb: maxCommitted > 0 ? 'raise' : 'bet',
      actual,
    });
  }
  return spots;
}

export function gradeGuess(spot: GuessSpot, guess: Guess): GuessGrade {
  const correct = guess.category === spot.actual.category;
  if (!correct || spot.actual.sizeIndex === undefined || guess.sizeIndex === undefined) return { correct };
  return { correct, sizing: guess.sizeIndex === spot.actual.sizeIndex };
}

/** Button label of a category in a spot: "Fold", "Check" / "Call", "Bet" / "Raise". */
export function categoryLabel(spot: Pick<GuessSpot, 'toCall' | 'aggressiveVerb'>, category: GuessCategory): string {
  if (category === 'fold') return 'Fold';
  if (category === 'passive') return spot.toCall > 0 ? 'Call' : 'Check';
  return spot.aggressiveVerb === 'bet' ? 'Bet' : 'Raise';
}
