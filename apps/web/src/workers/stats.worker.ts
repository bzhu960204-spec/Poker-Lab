/// <reference lib="webworker" />
import {
  type DeviationSummary,
  type Hand,
  type RangeChart,
  type StatsReport,
  analyzeHand,
  asPlayer,
  buildStatsReport,
  createChartMatcher,
  dealtPlayers,
  summarizeDeviations,
} from '@nutsight/core';

/** Hands come back oldest first, which is the order the results graph needs. */
async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

export interface StatsFilters {
  site: string;
  game: '' | 'cash' | 'tournament';
  from: string;
  to: string;
  /** Match id. */
  match: string;
  /** Player whose point of view the report takes; empty = the hero of each hand. */
  player: string;
}

export type StatsWorkerRequest = { id: number; filters: StatsFilters; inaccuracyThreshold: number };
export type StatsWorkerResponse = {
  id: number;
  report?: StatsReport;
  deviations?: DeviationSummary;
  /** Players in the filtered hands (before choosing a point of view), most hands first. */
  players?: { name: string; hands: number }[];
  error?: string;
  elapsedMs: number;
};

self.onmessage = async (e: MessageEvent<StatsWorkerRequest>) => {
  const { id, filters, inaccuracyThreshold } = e.data;
  const t0 = performance.now();
  try {
    const pred = (h: Hand) => {
      if (filters.site && h.ohh.site_name !== filters.site) return false;
      if (filters.game === 'cash' && h.ohh.tournament) return false;
      if (filters.game === 'tournament' && !h.ohh.tournament) return false;
      if (filters.match && h.ext.matchId !== filters.match) return false;
      const day = h.ohh.start_date_utc.slice(0, 10);
      if (filters.from && day < filters.from) return false;
      if (filters.to && day > filters.to) return false;
      return true;
    };
    const [all, charts] = await Promise.all([fetchJson<Hand[]>('/api/hands'), fetchJson<RangeChart[]>('/api/charts')]);
    const filtered = all.filter(pred);
    const counts = new Map<string, number>();
    for (const h of filtered) for (const p of dealtPlayers(h.ohh)) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
    const players = [...counts].map(([name, hands]) => ({ name, hands })).sort((a, b) => b.hands - a.hands || a.name.localeCompare(b.name));
    const hands = filters.player ? filtered.flatMap((h) => asPlayer(h, filters.player) ?? []) : filtered;
    const report = buildStatsReport(hands, { allInEv: true });
    const matcher = createChartMatcher(charts);
    const deviations = summarizeDeviations(hands.map((h) => analyzeHand(h, matcher, { inaccuracyThreshold })));
    (self as unknown as Worker).postMessage({ id, report, deviations, players, elapsedMs: performance.now() - t0 } satisfies StatsWorkerResponse);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: (err as Error).message, elapsedMs: performance.now() - t0 } satisfies StatsWorkerResponse);
  }
};
