import { HAND_CLASSES } from '../cards/combos';
import { classStrategy } from './chart';
import { type CellStrategy, type RangeChart, baseActionOf } from './types';

/**
 * Comparing two range charts. Charts can name their actions differently ("raise:2.5bb" vs
 * "raise:3x"), so strategies are compared by action group: fold, call (check / call / limp)
 * and raise (raise / all-in).
 */

export type ActionGroup = 'fold' | 'call' | 'raise';
export const ACTION_GROUPS: readonly ActionGroup[] = ['fold', 'call', 'raise'];
export type GroupStrategy = Record<ActionGroup, number>;

export function groupStrategy(s: CellStrategy): GroupStrategy {
  const g: GroupStrategy = { fold: 0, call: 0, raise: 0 };
  for (const [key, f] of Object.entries(s)) {
    const base = baseActionOf(key);
    if (base === 'raise' || base === 'allin') g.raise += f;
    else if (base === 'call' || base === 'limp' || base === 'check') g.call += f;
  }
  g.fold = Math.max(0, 1 - g.call - g.raise);
  return g;
}

export interface ChartComparison {
  /** Per hand class (169, grid order). */
  classes: { a: GroupStrategy; b: GroupStrategy }[];
  /** Weighted combos per group (of 1326). */
  combos: { a: GroupStrategy; b: GroupStrategy };
  /** Share of all combos played the same way in both charts (0–1). */
  agreement: number;
}

export function compareCharts(a: Pick<RangeChart, 'cells' | 'combos'>, b: Pick<RangeChart, 'cells' | 'combos'>): ChartComparison {
  const combos = { a: { fold: 0, call: 0, raise: 0 }, b: { fold: 0, call: 0, raise: 0 } };
  let same = 0;
  let total = 0;
  const classes = HAND_CLASSES.map((h) => {
    const ga = groupStrategy(classStrategy(a, h.index));
    const gb = groupStrategy(classStrategy(b, h.index));
    const n = h.combos.length;
    for (const k of ACTION_GROUPS) {
      combos.a[k] += ga[k] * n;
      combos.b[k] += gb[k] * n;
      same += Math.min(ga[k], gb[k]) * n;
    }
    total += n;
    return { a: ga, b: gb };
  });
  return { classes, combos, agreement: total ? same / total : 1 };
}
