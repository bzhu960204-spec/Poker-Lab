/// <reference lib="webworker" />
import { type Hand, type StatsReport, buildStatsReport } from '@nutsight/core';
import { db } from '../db';

export interface StatsFilters {
  site: string;
  game: '' | 'cash' | 'tournament';
  from: string;
  to: string;
}

export type StatsWorkerRequest = { id: number; filters: StatsFilters };
export type StatsWorkerResponse = { id: number; report?: StatsReport; error?: string; elapsedMs: number };

self.onmessage = async (e: MessageEvent<StatsWorkerRequest>) => {
  const { id, filters } = e.data;
  const t0 = performance.now();
  try {
    const pred = (h: Hand) => {
      if (filters.site && h.ohh.site_name !== filters.site) return false;
      if (filters.game === 'cash' && h.ohh.tournament) return false;
      if (filters.game === 'tournament' && !h.ohh.tournament) return false;
      const day = h.ohh.start_date_utc.slice(0, 10);
      if (filters.from && day < filters.from) return false;
      if (filters.to && day > filters.to) return false;
      return true;
    };
    const hands = await db.hands.orderBy('ohh.start_date_utc').filter(pred).toArray();
    const report = buildStatsReport(hands, { allInEv: true });
    (self as unknown as Worker).postMessage({ id, report, elapsedMs: performance.now() - t0 } satisfies StatsWorkerResponse);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, error: (err as Error).message, elapsedMs: performance.now() - t0 } satisfies StatsWorkerResponse);
  }
};
