import type { RangeChart } from '@nutsight/core';
import { api } from '../api';
import { invalidate, useApi } from './data';

export const useLibraryInfo = () => useApi('info', api.info, ['hands', 'charts', 'batches']);
/** All hands (oldest first, without original text). */
export const useHands = () => useApi('hands', api.hands, ['hands']);
export const useHand = (id: string | undefined) => useApi(id ? `hand:${id}` : null, () => api.hand(id!), ['hands']);
export const useCharts = () => useApi('charts', api.charts, ['charts']);

export async function saveCharts(charts: RangeChart[]) {
  if (!charts.length) return;
  await api.putCharts(charts);
  invalidate('charts');
}

export async function deleteChart(id: string) {
  await api.deleteChart(id);
  invalidate('charts');
}
