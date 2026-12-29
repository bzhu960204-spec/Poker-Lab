import { useMemo } from 'react';
import { type DrillKind, type DrillResult, type Match, type RangeChart, STARRED_TAG, buildMatches } from '@nutsight/core';
import { api } from '../api';
import { invalidate, useApi } from './data';

export const useLibraryInfo = () => useApi('info', api.info, ['hands', 'charts', 'batches', 'matches']);
/** All hands (oldest first, without original text). */
export const useHands = () => useApi('hands', api.hands, ['hands']);
export const useHand = (id: string | undefined) => useApi(id ? `hand:${id}` : null, () => api.hand(id!), ['hands']);
export const useCharts = () => useApi('charts', api.charts, ['charts']);
/** Stored match records; refetched with the hands too, since imports and deletes change them. */
export const useMatchRecords = () => useApi('matches', api.matches, ['matches', 'hands']);

export interface MatchIndex {
  matches: Match[];
  byId: Map<string, Match>;
  byHand: Map<string, Match>;
}

/** Matches (tournaments, events, sessions) with their statistics, derived from the hands. */
export function useMatches(): MatchIndex | undefined {
  const hands = useHands();
  const records = useMatchRecords();
  return useMemo(() => {
    if (!hands || !records) return undefined;
    const matches = buildMatches(hands, records);
    const byHand = new Map<string, Match>();
    for (const m of matches) for (const h of m.hands) byHand.set(h.id, m);
    return { matches, byId: new Map(matches.map((m) => [m.id, m])), byHand };
  }, [hands, records]);
}

// ---- mutations ----

export async function updateMatch(id: string, patch: { name?: string; notes?: string; payouts?: string }) {
  await api.updateMatch(id, patch);
  invalidate('matches');
}

/** Moves hands to an existing match, or to a new match when `to` is `{ newMatch: name }`. */
export async function moveHands(handIds: string[], to: { matchId: string } | { newMatch: string }) {
  const result = 'matchId' in to ? await api.moveHands(to.matchId, handIds) : await api.createMatch(to.newMatch, handIds);
  invalidate('hands', 'matches');
  return result;
}

export async function mergeMatch(id: string, into: string) {
  await api.mergeMatch(id, into);
  invalidate('hands', 'matches');
}

export async function deleteMatch(id: string) {
  const r = await api.deleteMatch(id);
  invalidate('hands', 'matches', 'batches');
  return r.deletedHands;
}

export async function deleteHands(ids: string[]) {
  const r = await api.deleteHands(ids);
  invalidate('hands', 'matches');
  return r.deleted;
}

export async function updateHand(id: string, patch: { tags?: string[]; notes?: string }) {
  await api.updateHand(id, patch);
  invalidate('hands');
}

export const isStarred = (tags: readonly string[] | undefined) => !!tags?.includes(STARRED_TAG);

export const toggleStar = (id: string, tags: readonly string[] = []) =>
  updateHand(id, { tags: isStarred(tags) ? tags.filter((t) => t !== STARRED_TAG) : [...tags, STARRED_TAG] });

// ---- training ----

/** Training answers of one kind, oldest first. */
export function useDrillResults<K extends DrillKind>(kind: K) {
  return useApi(`drills:${kind}`, () => api.drills(kind), ['drills']) as Extract<DrillResult, { kind: K }>[] | undefined;
}

export async function saveDrillResults(results: DrillResult[]) {
  if (!results.length) return;
  await api.addDrills(results);
  invalidate('drills');
}

export async function clearDrillResults(kind: DrillKind) {
  await api.clearDrills(kind);
  invalidate('drills');
}

/** Random id for a new training answer. */
export const newDrillId = () => crypto.randomUUID();

export async function saveCharts(charts: RangeChart[]) {
  if (!charts.length) return;
  await api.putCharts(charts);
  invalidate('charts');
}

export async function deleteChart(id: string) {
  await api.deleteChart(id);
  invalidate('charts');
}
