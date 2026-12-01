import { computeLedger, money } from './derive';
import type { OhhAction, OhhHand, Street } from './types';

export interface NarratedAction {
  action: OhhAction;
  playerName?: string;
  /** "posts SB", "raises to", "calls", "bets", "shows"... */
  verb: string;
  /** Chips added by this action. */
  amount?: number;
  /** For bets/raises: the player's total commitment on this street after the action. */
  toAmount?: number;
  /** Pot size after this action (includes all current-street bets). */
  potAfter: number;
}

export interface NarratedRound {
  id: number;
  street: Street;
  cards: string[];
  /** Pot at the start of the round. */
  potStart: number;
  actions: NarratedAction[];
  /** Uncalled amount returned at the end of the round. */
  returned?: { playerName?: string; amount: number };
}

const VERBS: Partial<Record<OhhAction['action'], string>> = {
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
  'Shows Cards': 'shows',
  'Mucks Cards': 'mucks',
  'Dealt Cards': 'is dealt',
};

/** Turns OHH rounds into readable, pot-tracked lines (used by detail views and the replayer). */
export function narrateHand(ohh: OhhHand): NarratedRound[] {
  const names = new Map(ohh.players.map((p) => [p.id, p.name]));
  const { returnsByRound } = computeLedger(ohh);
  let pot = 0;
  return ohh.rounds.map((round) => {
    const potStart = pot;
    const committed = new Map<number, number>();
    const actions = round.actions.map((a): NarratedAction => {
      const amount = a.amount ?? undefined;
      let toAmount: number | undefined;
      if (amount && a.player_id != null && a.action !== 'Shows Cards' && a.action !== 'Mucks Cards') {
        pot = money(pot + amount);
        if (a.action !== 'Post Ante' && a.action !== 'Post Dead') {
          const c = money((committed.get(a.player_id) ?? 0) + amount);
          committed.set(a.player_id, c);
          if (a.action === 'Raise' || a.action === 'Bet') toAmount = c;
        }
      }
      return {
        action: a,
        playerName: a.player_id != null ? names.get(a.player_id) : undefined,
        verb: VERBS[a.action] ?? a.action.toLowerCase(),
        amount,
        toAmount,
        potAfter: pot,
      };
    });
    const ret = returnsByRound.get(round.id);
    if (ret) pot = money(pot - ret.amount);
    return {
      id: round.id,
      street: round.street,
      cards: round.cards ?? [],
      potStart,
      actions,
      ...(ret ? { returned: { playerName: names.get(ret.playerId), amount: ret.amount } } : {}),
    };
  });
}
