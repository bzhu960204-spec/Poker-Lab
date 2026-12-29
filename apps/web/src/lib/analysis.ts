import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  type AnalysisOptions,
  type ChartMatcher,
  type DecisionAnalysis,
  type HeroAction,
  type Severity,
  DEFAULT_INACCURACY_THRESHOLD,
  createChartMatcher,
} from '@nutsight/core';
import { useCharts } from './queries';

const KEY = 'nutsight.inaccuracyThreshold';
const listeners = new Set<() => void>();

/** Inaccuracy threshold (0..1) used for deviation grading, persisted in localStorage. */
export function useInaccuracyThreshold(): [number, (v: number) => void] {
  const raw = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => localStorage.getItem(KEY),
  );
  const value = raw !== null && Number.isFinite(Number(raw)) ? Number(raw) : DEFAULT_INACCURACY_THRESHOLD;
  const set = useCallback((v: number) => {
    localStorage.setItem(KEY, String(Math.max(0, Math.min(1, v))));
    listeners.forEach((l) => l());
  }, []);
  return [value, set];
}

/** Chart matcher over the whole chart library (undefined while loading) and the grading options. */
export function useDeviationAnalysis(): { matcher?: ChartMatcher; options: AnalysisOptions } {
  const charts = useCharts();
  const [threshold] = useInaccuracyThreshold();
  const matcher = useMemo(() => (charts ? createChartMatcher(charts) : undefined), [charts]);
  const options = useMemo(() => ({ inaccuracyThreshold: threshold }), [threshold]);
  return { matcher, options };
}

export const SEVERITY_STYLE: Record<Severity, { label: string; className: string }> = {
  error: { label: 'Error', className: 'bg-red-900/70 text-red-200' },
  inaccuracy: { label: 'Inaccuracy', className: 'bg-amber-900/70 text-amber-200' },
  sizing: { label: 'Sizing', className: 'bg-sky-900/70 text-sky-200' },
  ok: { label: 'OK', className: 'bg-emerald-900/60 text-emerald-200' },
};

export function heroActionLabel(a: HeroAction): string {
  switch (a.base) {
    case 'raise':
      return `Raise to ${a.raiseToBB}bb`;
    case 'allin':
      return `All-in ${a.raiseToBB}bb`;
    default:
      return a.base[0]!.toUpperCase() + a.base.slice(1);
  }
}

export const pct = (v: number) => `${Number((v * 100).toFixed(1))}%`;

export function decisionTitle(d: DecisionAnalysis): string {
  if (!d.severity) return d.chart ? 'Hero cards unknown' : 'No matching chart';
  return `${heroActionLabel(d.spot.action)}: ${pct(d.frequency ?? 0)} in "${d.chart!.name}"`;
}
