import type { Hand, ImportBatch, ImportTarget } from '@nutsight/core';
import { api } from '../api';
import { invalidate } from '../lib/data';
import type { ImportRequest, ImportResponse } from './import.worker';

/**
 * Parses sources in a worker, then stores them on the server (which skips known hands, puts new
 * ones into matches — `target`, or automatic grouping — and logs the batch).
 */
export async function runImport(sources: ImportRequest['sources'], target?: ImportTarget): Promise<ImportBatch> {
  const importedAt = new Date().toISOString();
  const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
  const response = await new Promise<ImportResponse>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<ImportResponse>) => resolve(e.data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage({ sources, importedAt } satisfies ImportRequest);
  }).finally(() => worker.terminate());

  const hands: Hand[] = response.results.flatMap((r) => r.hands);
  const batch = await api.importHands(hands, {
    importedAt,
    sources: response.results.map((r) => ({
      name: r.name,
      format: r.format,
      hands: r.hands.length,
      failures: r.failures.length,
    })),
    failures: response.results.flatMap((r) => r.failures.map((f) => ({ ...f, source: r.name }))),
  }, target);
  invalidate('hands', 'batches', 'matches');
  return batch;
}
