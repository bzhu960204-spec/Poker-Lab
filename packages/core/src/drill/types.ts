import type { Street } from '../hh/types';
import type { GuessCategory } from './actionGuess';
import type { RangeVerdict } from './rangeDrill';

/** One answer in "guess the action" (replayer training mode). */
export interface ActionDrillResult {
  /** Unique id (random), so backups can be merged without duplicates. */
  id: string;
  kind: 'action';
  createdAt: string;
  handId: string;
  matchId?: string;
  /** The player whose decisions were guessed. */
  player: string;
  actionNumber: number;
  street: Street;
  guess: GuessCategory;
  guessSize?: string;
  actual: GuessCategory;
  actualSize?: string;
  correct: boolean;
  /** For correct bet/raise guesses: whether the size was right too. */
  sizing?: boolean;
}

/** One answer in the preflop range trainer. */
export interface RangeDrillResult {
  id: string;
  kind: 'range';
  createdAt: string;
  chartId: string;
  chartName: string;
  /** Hand class ("AKs"). */
  hand: string;
  /** Combo shown ("AhKh"). */
  combo: string;
  /** Action key chosen ("fold" for fold). */
  chosen: string;
  /** How often the chart plays the chosen action (0–1). */
  frequency: number;
  verdict: RangeVerdict;
}

export type DrillResult = ActionDrillResult | RangeDrillResult;
export type DrillKind = DrillResult['kind'];
export const DRILL_KINDS: readonly DrillKind[] = ['action', 'range'];

export function isDrillResult(x: unknown): x is DrillResult {
  const r = x as Partial<DrillResult> | null;
  return (
    !!r &&
    typeof r.id === 'string' &&
    !!r.id &&
    typeof r.createdAt === 'string' &&
    (r.kind === 'action'
      ? typeof r.handId === 'string' && typeof r.player === 'string' && typeof r.correct === 'boolean'
      : r.kind === 'range'
        ? typeof r.chartId === 'string' && typeof r.hand === 'string' && typeof r.verdict === 'string'
        : false)
  );
}

/**
 * Latest answer per question (spot or chart + hand class), since a question can be practised
 * again. Results must be in chronological order.
 */
export function latestDrillAnswers<T extends DrillResult>(results: readonly T[]): T[] {
  const byKey = new Map<string, T>();
  for (const r of results)
    byKey.set(r.kind === 'action' ? `${r.handId}|${r.player}|${r.actionNumber}` : `${r.chartId}|${r.hand}`, r);
  return [...byKey.values()];
}
