import type { KeyHandTag, Match, MatchHand } from '@nutsight/core';

export type MatchFilter = 'all' | 'flop' | 'key';

export const MATCH_FILTERS: { value: MatchFilter; label: string; title: string }[] = [
  { value: 'all', label: 'All hands', title: 'Every hand' },
  { value: 'flop', label: 'Saw a flop', title: 'Skip hands that ended preflop' },
  { value: 'key', label: 'Key hands', title: 'Eliminations, all-in showdowns and big pots' },
];

export const isKeyHand = (h: MatchHand) => h.tags.some((t) => t !== 'showdown');

export function passesFilter(h: MatchHand, filter: MatchFilter): boolean {
  if (filter === 'flop') return h.sawFlop;
  if (filter === 'key') return isKeyHand(h);
  return true;
}

/** Nearest hands before / after `index` that pass the filter. */
export function matchNeighbors(match: Match, index: number, filter: MatchFilter) {
  let prev: MatchHand | undefined;
  let next: MatchHand | undefined;
  for (let i = index - 1; i >= 0 && !prev; i--) if (passesFilter(match.hands[i]!, filter)) prev = match.hands[i];
  for (let i = index + 1; i < match.hands.length && !next; i++) if (passesFilter(match.hands[i]!, filter)) next = match.hands[i];
  return { prev, next };
}

export const matchReplayHref = (matchId: string, handId: string, autoplay = false) =>
  `/replayer/${encodeURIComponent(handId)}?${new URLSearchParams({ m: matchId, ...(autoplay ? { autoplay: '1' } : {}) })}`;

export const matchHref = (matchId: string) => `/matches/${encodeURIComponent(matchId)}`;

/** Value of the "New match…" entry in match pickers. */
export const NEW_MATCH = '__new__';

export const TAG_STYLE: Record<KeyHandTag, { label: string; className: string }> = {
  elimination: { label: 'Elimination', className: 'bg-red-500/20 text-red-300' },
  'all-in': { label: 'All-in', className: 'bg-amber-500/20 text-amber-300' },
  'big-pot': { label: 'Big pot', className: 'bg-sky-500/20 text-sky-300' },
  showdown: { label: 'Showdown', className: 'bg-violet-500/20 text-violet-300' },
};

export const blindsLabel = (h: MatchHand) =>
  `${h.smallBlind.toLocaleString()}/${h.bigBlind.toLocaleString()}${h.ante ? ` (${h.ante.toLocaleString()})` : ''}`;

export const handLabel = (h: MatchHand) => (h.handNumber !== undefined ? `#${h.handNumber}` : `${h.index + 1}`);
