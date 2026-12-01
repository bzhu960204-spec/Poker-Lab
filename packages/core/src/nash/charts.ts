import { HAND_CLASSES } from '../cards/combos';
import { normalizeChart } from '../chart/chart';
import type { CellStrategy, RangeChart } from '../chart/types';
import type { PushFoldSolution } from './pushFold';

const fmt = (x: number) => Number(x.toFixed(3)).toString();

/** Converts a heads-up push/fold solution into two range charts (SB shove, BB call vs shove). */
export function pushFoldCharts(sol: PushFoldSolution, library = 'Nash HU push/fold'): [RangeChart, RangeChart] {
  const ante = sol.anteBB ? ` ante ${fmt(sol.anteBB)}` : '';
  const make = (freqs: Float64Array, key: string): Record<string, CellStrategy> => {
    const cells: Record<string, CellStrategy> = {};
    for (const h of HAND_CLASSES) if (freqs[h.index]! > 0) cells[h.name] = { [key]: freqs[h.index]! };
    return cells;
  };
  const common = {
    source: 'Computed by Nutsight (chip-EV heads-up push/fold equilibrium)',
    tags: ['mtt', 'push-fold', 'nash', 'HU', `${fmt(sol.stackBB)}bb`],
  };
  const context = {
    gameType: 'mtt' as const,
    tableSize: 2,
    effectiveStackBB: sol.stackBB,
    ...(sol.anteBB ? { anteBB: sol.anteBB } : {}),
  };
  const push = normalizeChart(
    {
      ...common,
      id: `sb-push-${fmt(sol.stackBB)}bb${ante ? `-ante-${fmt(sol.anteBB)}` : ''}`,
      name: `HU ${fmt(sol.stackBB)}bb${ante} SB push`,
      notes: `Push ${sol.pushPct.toFixed(1)}% · SB EV ${sol.sbEv.toFixed(3)} BB`,
      context: { ...context, heroPosition: 'SB', villainPosition: 'BB', preflopLine: [] },
      actions: [{ key: 'allin', label: 'Push', color: '#e5484d' }],
      cells: make(sol.push, 'allin'),
    },
    { library },
  ).chart;
  const call = normalizeChart(
    {
      ...common,
      id: `bb-call-${fmt(sol.stackBB)}bb${ante ? `-ante-${fmt(sol.anteBB)}` : ''}`,
      name: `HU ${fmt(sol.stackBB)}bb${ante} BB call vs push`,
      notes: `Call ${sol.callPct.toFixed(1)}%`,
      context: { ...context, heroPosition: 'BB', villainPosition: 'SB', preflopLine: ['SB:allin'] },
      actions: [{ key: 'call', label: 'Call', color: '#30a46c' }],
      cells: make(sol.call, 'call'),
    },
    { library },
  ).chart;
  return [push, call];
}
