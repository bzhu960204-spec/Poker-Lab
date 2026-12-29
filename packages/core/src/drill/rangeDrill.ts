import { COMBO_TO_CLASS, HAND_CLASSES, comboToString } from '../cards/combos';
import { FOLD_COLOR, chartScenario, comboStrategy, stackLabel } from '../chart/chart';
import type { RangeChart } from '../chart/types';

/**
 * Preflop range trainer: questions drawn from range charts ("CO, 100bb, folded to you, A5s —
 * what do you do?") and grading by how often the chart plays the chosen action.
 */

export interface RangeOption {
  /** Chart action key, or "fold". */
  key: string;
  label: string;
  color: string;
  /** How often the chart plays this action with the combo (0–1). */
  frequency: number;
}

export interface RangeQuestion {
  chart: RangeChart;
  combo: number;
  /** "AhKh" */
  comboText: string;
  /** "AKs" */
  className: string;
  options: RangeOption[];
}

/** best: the chart's most frequent action; ok: played at least 20% of the time; mistake: otherwise. */
export type RangeVerdict = 'best' | 'ok' | 'mistake';

/** An action played at least this often is accepted as a correct answer. */
export const RANGE_OK_FREQUENCY = 0.2;

/** Options for a combo: the chart's actions plus fold, with the chart's frequencies. */
export function rangeOptions(chart: RangeChart, combo: number): RangeOption[] {
  const strategy = comboStrategy(chart, combo);
  const options: RangeOption[] = chart.actions.map((a) => ({ ...a, frequency: strategy[a.key] ?? 0 }));
  const played = options.reduce((t, o) => t + o.frequency, 0);
  options.push({ key: 'fold', label: 'Fold', color: FOLD_COLOR, frequency: Math.max(0, 1 - played) });
  return options;
}

export function gradeRangeAnswer(question: Pick<RangeQuestion, 'options'>, key: string): { verdict: RangeVerdict; frequency: number; best: RangeOption } {
  const best = question.options.reduce((a, b) => (b.frequency > a.frequency ? b : a));
  const frequency = question.options.find((o) => o.key === key)?.frequency ?? 0;
  const verdict: RangeVerdict =
    frequency >= best.frequency - 1e-9 ? 'best' : frequency >= RANGE_OK_FREQUENCY ? 'ok' : 'mistake';
  return { verdict, frequency, best };
}

/**
 * Weight of each of the 169 hand classes as a question: hands that are played, mixed, or at
 * the edge of the range come up far more often than obvious folds; classes missed before
 * (`missed`) come up more often still.
 */
export function classWeights(chart: RangeChart, missed: ReadonlySet<string> = new Set()): number[] {
  const played = HAND_CLASSES.map((h) => {
    const s = comboStrategy(chart, h.combos[0]!);
    return Object.values(s).reduce((t, v) => t + v, 0);
  });
  const grid = (row: number, col: number) => (row < 0 || col < 0 || row > 12 || col > 12 ? 0 : played[row * 13 + col]!);
  return HAND_CLASSES.map((h, i) => {
    const p = played[i]!;
    const strategy = comboStrategy(chart, h.combos[0]!);
    const top = Math.max(1 - p, ...Object.values(strategy));
    let w = 0.1;
    if (p > 0) w += 1;
    if (top < 0.95) w += 1.5;
    const edge = p === 0 && [grid(h.row - 1, h.col), grid(h.row + 1, h.col), grid(h.row, h.col - 1), grid(h.row, h.col + 1)].some((x) => x > 0);
    if (edge) w += 1;
    if (missed.has(h.name)) w += 2;
    return w;
  });
}

function pickWeighted(weights: readonly number[], rng: () => number): number {
  const total = weights.reduce((t, w) => t + w, 0);
  let r = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i]!;
    if (r < 0) return i;
  }
  return weights.length - 1;
}

/**
 * Draws a question from `charts`. Charts with more past mistakes (`missedByChart`) are picked
 * more often, and within a chart so are the missed hand classes.
 */
export function pickRangeQuestion(
  charts: readonly RangeChart[],
  rng: () => number = Math.random,
  missedByChart: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): RangeQuestion | undefined {
  if (!charts.length) return undefined;
  const chart = charts[pickWeighted(charts.map((c) => 1 + (missedByChart.get(c.id)?.size ?? 0)), rng)]!;
  const h = HAND_CLASSES[pickWeighted(classWeights(chart, missedByChart.get(chart.id)), rng)]!;
  const combo = h.combos[Math.floor(rng() * h.combos.length)]!;
  return {
    chart,
    combo,
    comboText: comboToString(combo),
    className: HAND_CLASSES[COMBO_TO_CLASS[combo]!]!.name,
    options: rangeOptions(chart, combo),
  };
}

/** One-line description of a chart's spot: "CO · 100bb · first in" / "BB · 25bb · vs BTN raise". */
export function describeChartSpot(chart: Pick<RangeChart, 'context'>): string {
  const { context } = chart;
  const line = context.preflopLine.map((a) => a.split(':').slice(0, 2).join(' ')).join(', ');
  const spot = chartScenario(context) === 'RFI' ? 'first in' : `vs ${line}`;
  return [context.heroPosition, stackLabel(context), spot, context.tableSize === 2 ? 'heads-up' : `${context.tableSize}-max`].join(' · ');
}
