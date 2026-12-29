import { type AllInSpot, type Hand, type Match, parsePayouts, reviewAllIns } from '@nutsight/core';
import { useMemo } from 'react';

/** Prize list of a match (used for ICM), stored with the match. */
export function useMatchPayouts(match: Match | undefined): number[] {
  const text = match?.payouts ?? '';
  return useMemo(() => parsePayouts(text), [text]);
}

export const hasAllIn = (hand: Hand | undefined) => !!hand?.ohh.rounds.some((r) => r.actions.some((a) => a.is_allin));

/** All-in decisions of one hand of a match, with ICM when payouts are known. */
export function reviewMatchHand(match: Match | undefined, hand: Hand, payouts: readonly number[]): AllInSpot[] {
  const index = match ? match.hands.findIndex((h) => h.id === hand.id) : -1;
  const stacks = match?.tournament && index >= 0 ? match.stacks[index] : undefined;
  return reviewAllIns(hand, payouts.length && stacks ? { payouts, stacks } : {});
}

const KIND_LABEL = { shove: 'Shove', call: 'Call', fold: 'Fold' } as const;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export const allInKindLabel = (s: AllInSpot) => KIND_LABEL[s.kind];

/** One-line explanation of how the verdict was reached. */
export function spotSummary(s: AllInSpot, fmtBB: (chips: number) => string): string {
  const parts: string[] = [];
  if (s.requiredEquity !== undefined) {
    parts.push(`needs ${pct(s.requiredEquity)}`);
    if (s.icmRequiredEquity !== undefined) parts.push(`ICM ${pct(s.icmRequiredEquity)} (BF ${s.bubbleFactor!.toFixed(2)})`);
  }
  if (s.equity !== undefined) parts.push(`${s.kind === 'shove' ? 'equity when called' : 'has'} ${pct(s.equity)}`);
  else if (s.kind === 'shove' && !s.opponents.length) parts.push('uncalled');
  if (s.callEv !== undefined) parts.push(`call EV in chips ${s.callEv >= 0 ? '+' : ''}${fmtBB(s.callEv)}`);
  if (s.nash) parts.push(`Nash ${s.nash.stackBB} BB HU: ${s.nash.role} ${Math.round(s.nash.frequency * 100)}%`);
  return parts.join(' · ');
}
